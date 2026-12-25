window.VimscopePicker = (function () {
  const CHORD_TIMEOUT_MS = 600;
  const FLASH_MS = 350;
  // Tabs mode's live external-refresh scheduling (setUpLiveTabsRefresh()) —
  // LIVE_REFRESH_DEBOUNCE_MS coalesces a burst of "vimscope:tabs_changed"
  // signals into one refresh(); LIVE_REFRESH_RETRY_MS is how often it
  // rechecks while deferred because the user is actively typing in the
  // search/insert bar.
  // How often tabs mode refreshes while tabs keep changing (a folder
  // opening): Options, vimscopeLiveRefreshMs. Each refresh waits this long
  // after the first change, not after the last (it used to be the last,
  // so a folder opening showed nothing new for seconds).
  const LIVE_REFRESH_KEY = "vimscopeLiveRefreshMs";
  const LIVE_REFRESH_DEBOUNCE_MS = 500;
  let liveRefreshMs = LIVE_REFRESH_DEBOUNCE_MS;
  try {
    chrome.storage.local.get(LIVE_REFRESH_KEY).then((r) => {
      const n = r[LIVE_REFRESH_KEY];
      if (Number.isFinite(n) && n >= 100) liveRefreshMs = n;
    }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[LIVE_REFRESH_KEY]) return;
      const n = changes[LIVE_REFRESH_KEY].newValue;
      liveRefreshMs = Number.isFinite(n) && n >= 100 ? n : LIVE_REFRESH_DEBOUNCE_MS;
    });
  } catch (err) {}
  const LIVE_REFRESH_RETRY_MS = 1000;
  const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";
  const RELATIVE_NUMBERS_KEY = "vimscopeRelativeNumbers";
  const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor";
  const DEFAULT_RELATIVE_NUMBER_COLOR = "#f38ba8";
  const SELECTION_COLOR_KEY = "vimscopeSelectionColor";
  const DEFAULT_SELECTION_COLOR = "#cba6f7";
  // Overlay .card size (see overlay.js's --vimscope-picker-width/height
  // custom properties), as a percentage of the viewport rather than a fixed
  // pixel box — a fixed px size visibly grows relative to the page the more
  // you zoom in, since zooming shrinks the viewport in CSS px while the
  // fixed box stays put; a vw/vh-based size stays proportional regardless.
  // Only meaningful for the in-page overlay — popup.html (the fallback
  // window on pages that block content scripts) is a separate real OS
  // window sized in background.js instead, unaffected by page zoom.
  const WIDTH_PERCENT_KEY = "vimscopeWidthPercent";
  const DEFAULT_WIDTH_PERCENT = 50;
  const HEIGHT_PERCENT_KEY = "vimscopeHeightPercent";
  const DEFAULT_HEIGHT_PERCENT = 55;
  // Text size, same reasoning as the width/height percentages above — by
  // default it scales with the viewport (a fixed-vw "preferred" size fed
  // through CSS clamp()) so it stays proportionate as the picker itself
  // grows/shrinks, bounded by these two options-page settings so it never
  // gets unreadably small or comically large. FONT_PREFERRED_VW is a fixed
  // internal coefficient (not user-configurable — min/max are the actual
  // knobs). "Keep font size constant" (FONT_CONSTANT_KEY) turns the scaling
  // off entirely and pins the font at DEFAULT_FONT_SIZE instead — itself
  // still clamped to [min, max], so raising min (say) still has a visible
  // effect even with scaling off. "Use the old, fixed font size"
  // (FONT_LEGACY_KEY) goes a step further and bypasses all of the above,
  // including zoom correction — see computeFontSizeValue()'s own comment,
  // alongside measureOffsetTop(), for the full behavior of all four knobs
  // together and why zoom correction is needed here at all (it isn't for
  // width/height — see overlay.js's .card).
  //
  // 9–26px / 0.75vw are themselves already a correction: the first-shipped
  // defaults (10/20px, 1.1vw) clamped against the max on essentially any
  // normal-width maximized browser window even at 100% zoom, so "scaling"
  // was actually pinned at a fixed 20px for most people from the start.
  // Widened so the unclamped middle zone spans roughly a 1000px–3600px CSS
  // viewport width, comfortably covering ordinary zoom levels (~65%–160%)
  // on ordinary screens — min/max are still a real, deliberately-narrower-
  // than-infinite safety net, just one that shouldn't engage under normal
  // use anymore.
  const FONT_MIN_KEY = "vimscopeFontMinSize";
  const DEFAULT_FONT_MIN = 9;
  const FONT_MAX_KEY = "vimscopeFontMaxSize";
  const DEFAULT_FONT_MAX = 26;
  const FONT_CONSTANT_KEY = "vimscopeFontSizeConstant";
  const FONT_LEGACY_KEY = "vimscopeFontSizeLegacy";
  const DEFAULT_FONT_SIZE = 14;
  const FONT_PREFERRED_VW = 0.75;
  const CURSOR_START_KEY = "vimscopeCursorStartOnActiveTab";
  // Right-hand preview pane (see renderFolderPreview()) — not an
  // options-page setting, just a fixed sanity cap so hovering a folder with
  // hundreds of children doesn't rebuild that many favicon <img>s on every
  // single cursor move.
  const FOLDER_PREVIEW_MAX_ITEMS = 60;
  const BULK_OPEN_CONFIRM_THRESHOLD_KEY = "vimscopeBulkOpenConfirmThreshold";
  const DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD = 20;
  const BULK_DELETE_CONFIRM_THRESHOLD_KEY = "vimscopeBulkDeleteConfirmThreshold";
  const DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD = 20;
  const BULK_CLOSE_CONFIRM_THRESHOLD_KEY = "vimscopeBulkCloseConfirmThreshold";
  const DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD = 10;
  // §8's four bulk-folder-open strategies — "normal" | "memory-saving" |
  // "full-load-discard" | "cached". background.js's vimscope:create_tab
  // handler does the actual per-mode work; this is just which one the
  // options page currently has selected.
  const OPEN_MODE_KEY = "vimscopeOpenMode";
  const DEFAULT_OPEN_MODE = "normal";
  // Above OPEN_MODE_FALLBACK_THRESHOLD bookmarks (counted recursively, same
  // convention as the bulk-open/bulk-delete confirm thresholds), a bulk
  // open uses OPEN_MODE_FALLBACK instead of the OPEN_MODE_KEY default —
  // e.g. "normally load everything fully, but switch to cached placeholders
  // once it's 7+ tabs" — regardless of the confirm threshold's own warning.
  const OPEN_MODE_FALLBACK_KEY = "vimscopeOpenModeFallback";
  const DEFAULT_OPEN_MODE_FALLBACK = "cached";
  const OPEN_MODE_FALLBACK_THRESHOLD_KEY = "vimscopeOpenModeFallbackThreshold";
  const DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD = 7;
  // Options-page setting (options.js populates it from a live
  // chrome.bookmarks.getTree() walk) — empty string/absent means "the
  // bookmarks root," same as it's always been. load() below reads it
  // directly, no relay needed (chrome.storage is available to content
  // scripts, unlike chrome.bookmarks itself).
  const START_FOLDER_KEY = "vimscopeStartFolderId";
  // Bookmarks mode: q/Esc/:q with unsaved changes opens a Save / Discard /
  // Keep editing dialog instead of the vim-style behavior (auto-save on
  // quit, or a second q/Esc to discard pending deletions). For people who
  // don't think in :w. Default off.
  const CONFIRM_UNSAVED_KEY = "vimscopeBookmarksConfirmUnsaved";
  // Bookmarks mode: after Enter / l opens one tab (ONE) or several (MANY —
  // a folder or a selection), "close" leaves bookmarks mode (the default)
  // and "stay" keeps it open to go on opening and editing; a single one
  // then opens in the background, so you stay where you are.
  const ENTER_ONE_KEY = "vimscopeBookmarksEnterOne";
  const ENTER_MANY_KEY = "vimscopeBookmarksEnterMany";
  // Bookmarks mode's / and ? search — how far the search reaches from the
  // current folder (never parent folders either way). Default "recursive"
  // (current folder + all subfolders); "folder" limits it to the current
  // folder's own direct children, the same scope tabs mode's own search has
  // always had.
  const BOOKMARKS_SEARCH_SCOPE_KEY = "vimscopeBookmarksSearchScope";
  const DEFAULT_BOOKMARKS_SEARCH_SCOPE = "recursive";
  const BOOKMARKS_REGEX_NARROW_KEY = "vimscopeBookmarksRegexNarrow";
  const TABS_REGEX_NARROW_KEY = "vimscopeTabsRegexNarrow";
  // :q / :wq (and :q!, :x) in tabs mode's : line close it, as in bookmarks
  // mode. Nothing's saved: tabs mode has nothing to save.
  const TABS_QUIT_KEY = "vimscopeTabsQuitCommands";
  // Whether the right-hand preview pane shows a nested search match's
  // folder path (flatPathOf breadcrumb) above its url/children preview —
  // default on. Off just skips prepending pathHtml in
  // renderFolderPreview(); the same breadcrumb inline on each matching row
  // itself is untouched either way, this only gates the preview pane copy.
  const SHOW_PREVIEW_PATH_KEY = "vimscopeBookmarksPreviewPath";
  // Options-page setting, also flipped by bookmarks mode's F — whether the
  // preview pane keeps listing a folder's bookmarks while the list itself
  // is folders-only (f). Default on; off makes the preview folders-only
  // too.
  const FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY = "vimscopeFoldersOnlyPreviewBookmarks";
  // Per-insert-family-key toggle (tabs mode) — whether submitting that key's
  // text field jumps straight to the resulting tab (activate + close the
  // picker, like Enter/l on an existing row) or just stays in the list with
  // it updated (the original behavior). Independently configurable per key
  // rather than one shared toggle, since "A" and "$" doing the literal same
  // thing doesn't mean someone always wants them to behave the same way
  // here. All six default on.
  const INSERT_JUMP_KEY = "vimscopeInsertJumpAfter";
  const DEFAULT_INSERT_JUMP_AFTER = { i: true, I: true, a: true, A: true, "0": true, $: true };
  // Whether the Insert-family field opens with its history/bookmark
  // suggestion panel already showing. Ctrl-p toggles it either way; this
  // only picks the starting state. Default off (Ctrl-p to show).
  const INSERT_SUGGESTIONS_OPEN_KEY = "vimscopeInsertSuggestionsOpen";
  // Written by background.js's chrome.tabs.onActivated listener (see there
  // for why); read directly here via chrome.storage.session, since content
  // scripts can access chrome.storage without a message-passing relay,
  // unlike chrome.tabs itself.
  const TAB_HISTORY_KEY = "vimscopeTabHistory";
  // Vim-style `scrolloff` — minimum number of rows kept visible above/below
  // the cursor while scrolling, shared by tabs mode and bookmarks mode's
  // main list. Default 0 (off), matching vim's own default and leaving the
  // original scroll-just-enough-to-reveal-the-row behavior unchanged for
  // anyone who never touches this setting. A large value (e.g. 999) isn't
  // a special case — see computeScrolloffScrollTop() below for why it
  // naturally degrades into "always centered" on its own.
  const SCROLLOFF_KEY = "vimscopeScrolloff";
  // Tabs mode's B — "bookmarksBar" (default): folder-name prompt (or, with
  // no selection, an immediate bookmark) appended to the end of the
  // Bookmarks bar, without leaving tabs mode. "folderPicker": hands the
  // tabs to bookmarks mode's Ctrl+D folder picker instead, to choose where
  // they go. See startBookmarkTabs().
  const BOOKMARK_TABS_MODE_KEY = "vimscopeBookmarkTabsMode";
  // Options-page setting: whether tabs mode's b / Ctrl+B / ZZ ask for the
  // new folder's name (prefilled with the timestamp) before saving.
  // Default off — straight to a timestamp-named folder.
  const SESSION_BOOKMARK_ASK_NAME_KEY = "vimscopeSessionBookmarkAskName";
  const DEFAULT_SCROLLOFF = 0;

  // Some sites (LeetCode, ChatGPT, etc.) enforce a Trusted Types CSP
  // (`require-trusted-types-for 'script'`), which blocks *any* script's
  // `.innerHTML =` assignment on that page's DOM — including a content
  // script's, even when writing into its own Shadow DOM, since the shadow
  // root is still structurally part of that document. Without this, the
  // overlay's build() throws partway through on such pages, before it ever
  // reaches chrome.runtime.onMessage.addListener — leaving no listener for
  // the follow-up toggle message to reach, which is what silently forced
  // the popup-window fallback there. Registering our own named policy (an
  // extension is free to create one under the default Trusted Types CSP)
  // and always writing HTML through it fixes this on any Trusted-Types
  // page, and is a harmless no-op everywhere else.
  let trustedTypesPolicy = null;
  try {
    if (window.trustedTypes && window.trustedTypes.createPolicy) {
      trustedTypesPolicy = window.trustedTypes.createPolicy("vimscope-picker", {
        createHTML: (s) => s
      });
    }
  } catch (err) {
    trustedTypesPolicy = null;
  }

  function setHTML(el, html) {
    el.innerHTML = trustedTypesPolicy ? trustedTypesPolicy.createHTML(html) : html;
  }

  const HTML_ESCAPE_CHARS = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  // Pure string replace — no document.createElement. The previous
  // implementation created a throwaway <div> on every single call (title,
  // url, favicon src...), which is several DOM-element creations per row;
  // multiplied across a 747-row render, that was real, previously
  // unaccounted-for cost on every full render() (i.e. every folder
  // entry/exit), independent of anything favicon- or relative-number-
  // related. This produces identical output — same character set escaped,
  // same &quot; handling for the double-quoted attributes this codebase
  // always uses — just without the DOM round-trip.
  function escapeHtml(value) {
    if (value == null) return "";
    return String(value).replace(/[&<>"]/g, (ch) => HTML_ESCAPE_CHARS[ch]);
  }

  // Chrome's internal favicon database, keyed by page URL rather than by
  // tab — works for chrome://, chrome-extension://, and any other scheme,
  // not just http(s), which is exactly the gap `tab.favIconUrl` leaves:
  // Chrome doesn't populate favIconUrl for privileged pages even though its
  // own tab strip clearly has an icon for them from somewhere. Requires
  // "_favicon/*" under web_accessible_resources (see manifest.json) since
  // this is requested from the content-script overlay, not an extension
  // page — a foreign-origin request otherwise gets silently blocked.
  // Computed once, not on every faviconUrlFor() call — chrome.runtime.getURL
  // is a real extension-API call, and calling it once per row (747 times
  // for a large bookmarks folder, every single render()) was needless
  // repeated work for a value that never changes for the lifetime of the
  // page.
  const FAVICON_URL_PREFIX = chrome.runtime.getURL("/_favicon/");
  // Which of the browser's saved sizes to ask for (options page: "Saved
  // icon size"): 32 by default, sharp at the icons' drawn size (16px at
  // the default font, more on a high-DPI screen or a bigger font); 16 is
  // the old, lighter one. Fixed at two sizes rather than the drawn one,
  // so a site's huge icon is never asked for. Read when this script loads,
  // well before a picker opens, and followed after.
  const FAVICON_SIZE_KEY = "vimscopeFaviconSize";
  let faviconSize = 32;
  try {
    const useSize = (v) => (faviconSize = String(v) === "16" ? 16 : 32);
    chrome.storage.local.get(FAVICON_SIZE_KEY).then((r) => useSize(r[FAVICON_SIZE_KEY]));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[FAVICON_SIZE_KEY]) useSize(changes[FAVICON_SIZE_KEY].newValue);
    });
  } catch {}
  // Tabs mode, for a tab that isn't loaded (cached or asleep) — each its
  // own setting, all off by default: a "cached" / "asleep" tag before the
  // title, a dimmer title, a greyed-out icon. (The bottom strip always
  // says which it is.)
  const UNLOADED_LOOK = { vimscopeUnloadedTag: false, vimscopeDimUnloadedTitles: false, vimscopeDimUnloadedIcons: false };
  const unloadedLook = { ...UNLOADED_LOOK };
  try {
    chrome.storage.local.get(Object.keys(UNLOADED_LOOK)).then((r) => {
      for (const k of Object.keys(UNLOADED_LOOK)) unloadedLook[k] = r[k] === true;
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const k of Object.keys(UNLOADED_LOOK)) if (changes[k]) unloadedLook[k] = changes[k].newValue === true;
    });
  } catch {}
  // The Vimscope Tutor's marks for the step you're on (the course tells the
  // background, which keeps them here): rows to act on, in tabs mode
  // (loaded or not) and bookmarks mode. Kinds, each its own colour and tag:
  // goal (go there, green), close (x, red), redo (Ctrl+R brings the close
  // back, orange), select (yellow, for anything you have to select; once
  // selected it shows what comes next: delete for x, red, or cut for dd,
  // purple). A mark can skip the first few rows with its address (the
  // Needle to keep), or be on every row (all: Ctrl+A).
  let tutorGoal = null;
  const tutorGoalListeners = new Set();
  try {
    chrome.storage.local.get("vimscopeTutorGoal").then((r) => (tutorGoal = r.vimscopeTutorGoal || null));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.vimscopeTutorGoal) return;
      tutorGoal = changes.vimscopeTutorGoal.newValue || null;
      for (const fn of tutorGoalListeners) fn();
    });
  } catch {}
  const TUTOR_ICONS = { goal: "🎯", find: "🔍", read: "👀", close: "✖", redo: "↻", select: "☐", delete: "✖", cut: "✂", hover: "👆" };
  // A step can also disguise tabs (the haystack: every tab the same name
  // and icon but the needle's, so only / finds it): name, icon and the
  // address shown, in tabs mode, searched as shown.
  // The address a tab is searched by, and shown: a cached tab's real page
  // (target), not its lazy.html placeholder, whose long address (with the
  // extension's id in it) used to match stray letters ("needle" in
  // lbmlnahkgolamlehohm…); a disguised one's shown address.
  const searchUrlOf = (t) => t.shownUrl || t.target || t.url || "";
  function tutorDisguise(tab) {
    const d = tutorGoal && tutorGoal.disguise && tutorGoal.disguise[tab.target || tab.url];
    return d ? { ...tab, title: d.title, favIconUrl: d.icon || tab.favIconUrl, shownUrl: d.url } : tab;
  }
  // goalAfter: the goal only shows once the cursor has been on that row
  // (The Door, once you've read the secret word on the hall's last row).
  // Kept per page, for as long as that's the goal.
  const tutorSeen = new Set();
  let tutorSeenFor = "";
  // top: the row is the first tab of its list (or window, in all windows):
  // with goalAfterTop, that counts as the goal-after row too.
  let tutorToldSeen = { goal: null, at: 0 };
  function tutorCursorOn(url, top = false) {
    if (tutorGoal && tutorGoal.goalAfter && top && tutorGoal.goalAfterTop) url = tutorGoal.goalAfter;
    if (!tutorGoal || !tutorGoal.goalAfter || url !== tutorGoal.goalAfter) return false;
    // The course hears it too (global-hotkeys.js passes it to its pages):
    // its "bottom" step wants the cursor on the top tab before G. Every
    // time, not just the first on this page: a step done again, or begun
    // with the cursor already there, used to never hear it.
    // (At most once a second for the same goal: lists redraw often.)
    const now = Date.now();
    if (tutorToldSeen.goal !== tutorGoal || now - tutorToldSeen.at > 1000) {
      tutorToldSeen = { goal: tutorGoal, at: now };
      chrome.storage.local.set({ vimscopeTutorSeen: { url, at: now } }).catch(() => {});
    }
    if (tutorSeenFor !== tutorGoal.goalAfter) {
      tutorSeen.clear();
      tutorSeenFor = tutorGoal.goalAfter;
    }
    if (tutorSeen.has(url)) return false;
    tutorSeen.add(url);
    return true; // newly: draw again, the goal shows now
  }
  // → { kind, label } for the nth row (from 0) with this address, or null.
  function tutorMarkFor(url, nth, selected, top = false) {
    if (!tutorGoal || !url) return null;
    const labels = tutorGoal.labels || {};
    const afterSeen = !!tutorGoal.goalAfter && tutorSeenFor === tutorGoal.goalAfter && tutorSeen.has(tutorGoal.goalAfter);
    if (url === tutorGoal.url && (!tutorGoal.goalAfter || afterSeen))
      return { kind: "goal", label: tutorGoal.label || labels.goal || "GOAL" };
    // hover: where the cursor should go first; gone once it's been there.
    const m = (tutorGoal.marks || []).find((x) => (x.all || x.url === url || (x.top && top)) && nth >= (x.skip || 0) && !(x.kind === "hover" && afterSeen));
    if (!m) return null;
    // Selected: what comes next (x deletes, dd cuts).
    const kind = m.kind === "select" && selected ? m.then || "delete" : m.kind;
    return { kind, label: (kind === m.kind && m.label) || labels[kind] || kind.toUpperCase() };
  }
  const tutorMarkTag = (mark) => `<span class="tutor-goal-tag tutor-tag-${mark.kind}">${TUTOR_ICONS[mark.kind] || ""} ${escapeHtml(mark.label)}</span>`;
  function savedFaviconFor(url) {
    return FAVICON_URL_PREFIX + "?pageUrl=" + encodeURIComponent(url) + "&size=" + faviconSize;
  }
  // The Vimscope Tutor's course pages, run on this computer: their icons
  // straight from its icons/ folder, so tabs and bookmarks that have never
  // loaded (the browser has no saved icon for them yet) show theirs too.
  const TUTOR_ICON = /^(start|one|two|three|four|filler|nine|ten|t1[1-8]|needle|w[1-6]|door|key|rust|hall|junk|lock)$/;
  function tutorIconFor(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return "";
    }
    const local = ["localhost", "127.0.0.1", "[::1]"];
    // Only while you're on a page of this computer's too: from a website,
    // an image from localhost is something Brave asks you to allow.
    if (u.protocol !== "http:" || !local.includes(u.hostname) || !local.includes(pageHost())) return "";
    const dir = u.pathname.replace(/[^/]*$/, "");
    if (u.pathname.endsWith("/vimscope-watch.html")) return u.origin + dir + "icons/watch.svg";
    if (!u.pathname.endsWith("/t.html")) return "";
    const p = u.searchParams.get("p") || "";
    const name = /^junk\d$/.test(p) ? "junk" : /^lock[AB]$/.test(p) ? "lock" : p;
    return TUTOR_ICON.test(name) ? u.origin + dir + "icons/" + name + ".svg" : "";
  }
  // The page the picker's over: in frame.html (on a website) that's the
  // page's host, not the frame's own (frame.js sets it).
  function pageHost() {
    return globalThis.__vimscopePageHost ?? location.hostname;
  }
  function faviconUrlFor(url) {
    return tutorIconFor(url) || savedFaviconFor(url);
  }

  // A tab's icon in tabs mode: the site's own (tab.favIconUrl), which is
  // often sharper than the browser's saved copy (faviconUrlFor()). Some
  // sites (YouTube, claude.ai) serve theirs with Cross-Origin-Resource-
  // Policy: same-origin, so it only loads when the picker's on one of their
  // own pages; elsewhere it fails, and the tabs picker's error listener
  // (watchTabFavicons()) swaps in the saved copy and remembers the URL here,
  // so later renders go straight to the copy. No favIconUrl (chrome://
  // pages): the saved copy.
  const blockedFavicons = new Set();
  function tabFaviconSrc(tab) {
    let own = tab.favIconUrl || "";
    // An icon served from this computer (a localhost page's, the tutor's)
    // isn't asked for from a website: Brave would ask you to allow it.
    if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(own) && !["localhost", "127.0.0.1", "[::1]"].includes(pageHost())) own = "";
    return own && !blockedFavicons.has(own) ? own : faviconUrlFor(tab.url);
  }

  // Listens on the tabs list (capture: error doesn't bubble) for a
  // favicon that didn't load, and points it at the browser's saved copy.
  function watchTabFavicons(listEl) {
    listEl.addEventListener(
      "error",
      (event) => {
        const img = event.target;
        if (!(img instanceof HTMLImageElement) || !img.classList.contains("favicon") || !img.dataset.pageUrl) return;
        const fallback = savedFaviconFor(img.dataset.pageUrl);
        const failed = img.getAttribute("src");
        if (failed === fallback) return;
        blockedFavicons.add(failed);
        img.src = fallback;
      },
      true
    );
  }

  // 1x1 transparent GIF — the placeholder src for a favicon <img> whose
  // real load has been deferred (see the bookmarks-mode favicon loader
  // below). Using this instead of leaving src unset avoids the browser's
  // "broken image" glyph showing before the real icon has been requested.
  const FAVICON_BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

  // All-windows view (§4/§13) represents a window-header pseudo-row as a
  // plain object with this one marker field and no tab-shaped fields
  // (.id/.url/.title/.active etc.) — deliberately, so most of tabs mode's
  // existing generic tab-field logic (Set membership by .id, .findIndex by
  // .active, fuzzyScore against .title/.url) already skips header rows
  // for free via plain duck-typing, without an explicit check at every
  // call site. Only the places that need to actively DO something
  // different for a header (dd, rendering, Enter-to-drill-in, and a
  // handful of others that would otherwise misinterpret one as a real tab)
  // check this explicitly.
  function isHeaderRow(row) {
    return !!(row && row.__header);
  }

  // Vim-style scrolloff: the minimum number of rows to keep visible above
  // and below the cursor. Returns the scrollTop that satisfies it, or null
  // if scrolloff is 0 (or there's no row-height measurement yet) — callers
  // treat null as "fall back to a plain scrollIntoView({block:'nearest'})",
  // the original, unadjusted behavior.
  //
  // cursorOffsetTop/cursorHeight are the cursor row's REAL, measured
  // position and height within the scrollable content (see callers — both
  // derived from the actual DOM element, via getBoundingClientRect, not
  // computed as cursorIndex * rowH). This matters specifically for
  // bookmarks mode's large-folder virtualization: an estimated rowH
  // multiplied out across hundreds of rows compounds any sub-pixel
  // measurement error into something large enough to visibly cut off the
  // last row or two once scrolled "all the way down" (confirmed live,
  // 747-item folder) — measuring the cursor row directly has no such
  // compounding, regardless of folder size. Likewise, scrollHeight is the
  // real, browser-measured total scrollable height (accurate even under
  // virtualization, since the spacer <div>s' real rendered heights sum
  // with the real rows' real heights to produce it) rather than our own
  // totalCount * rowH guess — used for the boundary clamp so "scrolled all
  // the way down" is always the browser's own real max, never short of it.
  // rowH is still needed, but only to convert "scrolloff rows of margin"
  // into a pixel distance — a much smaller, non-compounding source of
  // imprecision than using it for the cursor's own absolute position.
  //
  // A large scrolloff (e.g. 999, "always centered") isn't handled as a
  // separate special case — it falls out of the same formula. Once
  // `scrolloff * 2 + 1` can't fit inside the viewport's row count at all
  // (true for any realistic viewport once scrolloff is large enough), the
  // two "keep N rows visible above" / "keep N rows visible below"
  // constraints become simultaneously unsatisfiable, and chasing either
  // one literally would just pin scrollTop to one extreme instead. Vim's
  // own scrolloff=999 convention resolves this by centering the cursor
  // row instead of chasing an impossible margin, so that's the branch
  // taken here too — both branches still go through the same final clamp
  // to [0, maxScrollTop], which is what correctly stops the cursor from
  // "centering" past the actual start/end of the list.
  function computeScrolloffScrollTop(
    cursorOffsetTop,
    cursorHeight,
    scrollHeight,
    viewportHeight,
    scrolloff,
    currentScrollTop,
    rowH
  ) {
    if (!rowH || scrolloff <= 0) return null;
    const viewportRows = Math.max(1, Math.round(viewportHeight / rowH));
    const cursorTop = cursorOffsetTop;
    const cursorBottom = cursorOffsetTop + cursorHeight;
    const maxScrollTop = Math.max(0, scrollHeight - viewportHeight);

    let desired;
    if (scrolloff * 2 + 1 >= viewportRows) {
      desired = cursorTop - Math.floor((viewportHeight - cursorHeight) / 2);
    } else {
      desired = currentScrollTop;
      const minTopMargin = cursorTop - scrolloff * rowH;
      if (desired > minTopMargin) desired = minTopMargin;
      const minBottomMargin = cursorBottom + scrolloff * rowH - viewportHeight;
      if (desired < minBottomMargin) desired = minBottomMargin;
    }
    return Math.max(0, Math.min(maxScrollTop, desired));
  }

  // Real pixel offset of el's top edge within listEl's scrollable content
  // — works regardless of CSS positioning context (unlike el.offsetTop,
  // which is relative to the nearest positioned ancestor, not necessarily
  // listEl itself).
  function measureOffsetTop(el, listEl) {
    return el.getBoundingClientRect().top - listEl.getBoundingClientRect().top + listEl.scrollTop;
  }

  // Turns the font-size options-page settings, plus the tab's current zoom
  // factor, into the CSS value for --vimscope-font-size (see overlay.js's
  // .card / popup.html's #root). Four possible shapes:
  //  - "Use the old, fixed font size" (FONT_LEGACY_KEY) on: the literal
  //    pre-2026-09 behavior — a flat DEFAULT_FONT_SIZE px, no clamp, no
  //    zoom correction at all, so it scales with the page's own zoom
  //    exactly like ordinary fixed-size text always has. Overrides
  //    everything else below.
  //  - Otherwise, "keep font size constant" (FONT_CONSTANT_KEY) on: pinned
  //    at DEFAULT_FONT_SIZE clamped to [min, max], zoom-corrected.
  //  - Otherwise (default): a live clamp() that scales with the viewport,
  //    zoom-corrected.
  // Zoom-corrected here means multiplied by 1/zoomFactor — see
  // setUpFontSizing()'s own comment for why font specifically needs this
  // (width/height don't). Shared by both pickers' setup so the min>max
  // swap-guard and the constant-mode clamp only live in one place.
  function computeFontSizeValue(result, zoomFactor) {
    if (result[FONT_LEGACY_KEY]) {
      return `${DEFAULT_FONT_SIZE}px`;
    }
    let min = Number.isFinite(result[FONT_MIN_KEY]) && result[FONT_MIN_KEY] > 0 ? result[FONT_MIN_KEY] : DEFAULT_FONT_MIN;
    let max = Number.isFinite(result[FONT_MAX_KEY]) && result[FONT_MAX_KEY] > 0 ? result[FONT_MAX_KEY] : DEFAULT_FONT_MAX;
    if (min > max) {
      const swap = min;
      min = max;
      max = swap;
    }
    const z = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
    const correction = 1 / z;
    if (result[FONT_CONSTANT_KEY]) {
      const px = Math.min(Math.max(DEFAULT_FONT_SIZE, min), max);
      return `calc(${px}px * ${correction})`;
    }
    return `calc(clamp(${min}px, ${FONT_PREFERRED_VW}vw, ${max}px) * ${correction})`;
  }

  // Reads the font-size settings AND the tab's actual zoom factor
  // (chrome.tabs.getZoom(), relayed through background.js since a content
  // script can't call chrome.tabs.* directly — see the
  // "vimscope:get_zoom"/onZoomChange pair there), recomputing and applying
  // --vimscope-font-size (computeFontSizeValue() above) whenever either one
  // changes — including live, while the picker stays open, if the user
  // zooms mid-session.
  //
  // The zoom correction is needed for font specifically, and reported live
  // (2026-09-02) as needed *only* for font: width/height use plain,
  // unclamped vw/vh and turned out to already be zoom-invariant on their
  // own (a second live report showed them breaking once given the exact
  // same correction, so it was removed there — see the width/height
  // comment in overlay.js). Font's clamp() has fixed-px min/max bounds,
  // which aren't viewport-relative, so once the clamp saturates against
  // either one, the result inherits px's normal zoom-dependence — a
  // failure mode a bare vw/vh value can't have, since it has nothing to
  // saturate against. At zoom factor z a CSS length L always renders at
  // physical size L*z; multiplying by 1/z first cancels that back out to a
  // constant physical size regardless of z.
  //
  // Returns a cleanup function the caller must invoke from its own
  // destroy().
  // Everything a picker reads while it's being built — its settings
  // (relative numbers, colours, width / height, font size and the page's
  // zoom), the Ko-fi corner — is waited for before its first draw, so the
  // rows don't draw once without them and then jump. Capped at 400 ms, so
  // one slow read can't hold the picker up.
  //
  // vimscopePickerFirstDraw (options page): "together" does that, and keeps the picker see-through (opacity, so it still has focus
  // and takes keys) until then, so its "loading…" status never flashes up;
  // "fast" (default) draws the rows the moment they're there and lets the
  // rest arrive after — sooner, though the rows can move.
  let firstDraw = "fast";
  try {
    chrome.storage.local.get("vimscopePickerFirstDraw").then((r) => (firstDraw = r.vimscopePickerFirstDraw === "together" ? "together" : "fast"));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.vimscopePickerFirstDraw) firstDraw = changes.vimscopePickerFirstDraw.newValue === "together" ? "together" : "fast";
    });
  } catch {}
  // The list's height changes after the first draw — the bottom strip
  // grows once the Ko-fi corner and the title / URL lines are in, and the
  // window can be resized — and a cursor row scrolled to the bottom edge
  // before that ended up half under the strip, whatever the scrolloff.
  // So whenever the list's height changes, the cursor is put back in view
  // (scroll(): the picker's scrollActiveIntoView). → stop()
  function keepCursorInViewOnResize(listEl, scroll) {
    if (typeof ResizeObserver !== "function") return () => {};
    let lastHeight = -1;
    const observer = new ResizeObserver(() => {
      const h = listEl.clientHeight;
      if (h === lastHeight) return;
      const first = lastHeight < 0;
      lastHeight = h;
      if (!first) scroll();
    });
    observer.observe(listEl);
    return () => observer.disconnect();
  }

  function createStartGate(container) {
    const waits = [];
    const together = firstDraw === "together";
    let revealTimer = null;
    // The overlay's whole shadow host (its dimmed backdrop too), else just
    // the container (popup, blank page).
    const root = container.getRootNode && container.getRootNode();
    const shown = root && root.host ? root.host : container;
    const reveal = () => {
      clearTimeout(revealTimer);
      shown.style.opacity = "";
    };
    // Set either way: one closed before it showed mustn't leave the next
    // one see-through.
    shown.style.opacity = together ? "0" : "";
    if (together) {
      // Never longer than this, even if its list is slow to come.
      revealTimer = setTimeout(reveal, 400);
    }
    return {
      // After the first draw.
      reveal,
      add(promise) {
        waits.push(Promise.resolve(promise).catch(() => {}));
        return promise;
      },
      // chrome.storage.local.get, waited for.
      read(keys) {
        return this.add(chrome.storage.local.get(keys));
      },
      // Everything read while it was built has arrived (no cap): what
      // changes its layout — the Ko-fi corner, width, font — is in.
      settled() {
        return Promise.all(waits);
      },
      ready() {
        if (!together) return Promise.resolve();
        return Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, 400))]);
      }
    };
  }

  function setUpFontSizing(container, gate, initialZoom) {
    let stopped = false;
    let settings = {};
    let zoomFactor = 1;
    function reapply() {
      container.style.setProperty("--vimscope-font-size", computeFontSizeValue(settings, zoomFactor));
    }
    const read = (keys) => (gate ? gate.read(keys) : chrome.storage.local.get(keys));
    read([FONT_MIN_KEY, FONT_MAX_KEY, FONT_CONSTANT_KEY, FONT_LEGACY_KEY]).then((result) => {
      if (stopped) return;
      settings = result;
      reapply();
    });
    // The zoom came with the open (background.js's pickerInitial()):
    // no round trip to wait for.
    if (Number.isFinite(initialZoom) && initialZoom > 0) {
      zoomFactor = initialZoom;
    } else {
      const zoomAnswer = new Promise((resolve) =>
        chrome.runtime.sendMessage({ type: "vimscope:get_zoom" }, (response) => {
          if (!stopped) {
            const z = response && response.zoomFactor;
            zoomFactor = Number.isFinite(z) && z > 0 ? z : 1;
            reapply();
          }
          resolve();
        })
      );
      if (gate) gate.add(zoomAnswer);
    }
    function onMessage(message) {
      // Sent to Vimscope's own pages too, tagged with the tab: only the
      // picker in that tab's frame (frame.js's __vimscopeTabId) takes it.
      if (message && message.vimscopeTabId != null && message.vimscopeTabId !== globalThis.__vimscopeTabId) return;
      if (message && message.type === "vimscope:zoom_changed") {
        const z = message.zoomFactor;
        zoomFactor = Number.isFinite(z) && z > 0 ? z : 1;
        reapply();
      }
    }
    chrome.runtime.onMessage.addListener(onMessage);
    // Changed while the picker is open (the ? panel's settings, or the
    // options page): the font, size and colours follow at once.
    const pct = (value, def) => (Number.isFinite(value) && value > 0 ? value : def);
    function onStorage(changes, area) {
      if (area !== "local" || stopped) return;
      const now = (key) => changes[key].newValue;
      if ([FONT_MIN_KEY, FONT_MAX_KEY, FONT_CONSTANT_KEY, FONT_LEGACY_KEY].some((key) => key in changes)) {
        for (const key of [FONT_MIN_KEY, FONT_MAX_KEY, FONT_CONSTANT_KEY, FONT_LEGACY_KEY]) {
          if (key in changes) settings = { ...settings, [key]: now(key) };
        }
        reapply();
      }
      if (WIDTH_PERCENT_KEY in changes) container.style.setProperty("--vimscope-picker-width", `${pct(now(WIDTH_PERCENT_KEY), DEFAULT_WIDTH_PERCENT)}vw`);
      if (HEIGHT_PERCENT_KEY in changes) container.style.setProperty("--vimscope-picker-height", `${pct(now(HEIGHT_PERCENT_KEY), DEFAULT_HEIGHT_PERCENT)}vh`);
      if (RELATIVE_NUMBER_COLOR_KEY in changes) {
        container.style.setProperty("--vimscope-relative-number-color", now(RELATIVE_NUMBER_COLOR_KEY) || DEFAULT_RELATIVE_NUMBER_COLOR);
      }
      if (SELECTION_COLOR_KEY in changes) container.style.setProperty("--vimscope-selection-color", now(SELECTION_COLOR_KEY) || DEFAULT_SELECTION_COLOR);
    }
    chrome.storage.onChanged.addListener(onStorage);
    return function cleanup() {
      stopped = true;
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorage);
    };
  }

  // Tabs mode only (bookmarks mode has its own staged-editing model — a
  // live external refresh there risks clobbering not-yet-saved edits, so
  // this is deliberately not shared with it). Two triggers, both just
  // calling back into onLiveChangeSignal() — the caller (createPicker)
  // owns the actual debounce/defer-while-typing logic, since that needs
  // direct closure access to searchMode/insertMode/refresh():
  //  - "vimscope:tabs_changed", relayed from background.js's own
  //    chrome.tabs.onCreated/onRemoved/onUpdated/onMoved/onAttached/
  //    onDetached/onActivated listeners (already debounced once there
  //    too — a single page load fires onUpdated many times in a row) —
  //    arrives whether or not this tab is the visible one. Delivered over
  //    a long-lived port opened just for the life of this picker:
  //    background.js only listens to tab events at all while at least one
  //    such port is connected, and only messages those ports, rather than
  //    waking every tab's renderer on every tab event in the browser (the
  //    original broadcast-to-all design).
  //  - the Page Visibility API firing when this tab regains focus — a
  //    redundant local safety net for the same "switched back to this
  //    tab" case, independent of whether the relay message made it
  //    through (e.g. a momentarily-asleep service worker).
  function setUpLiveTabsRefresh(onLiveChangeSignal) {
    let port = null;
    try {
      port = chrome.runtime.connect({ name: "vimscope:live-tabs" });
      port.onMessage.addListener((message) => {
        if (message && message.type === "vimscope:tabs_changed") onLiveChangeSignal();
      });
    } catch (err) {
      // Extension reloaded under this tab — the visibility fallback still works.
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") onLiveChangeSignal();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return function cleanup() {
      if (port) port.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }

  // fzf-style scorer. The query splits on spaces into terms; every term
  // must match (so "reddit hammer" finds the hammer thread) and the scores
  // add up. Each term lands in one of three tiers, so a better kind of
  // match always outranks a worse one no matter how long the text is:
  //   3000+  the term is inside a site's hostname ("reddit" → reddit.com),
  //          including a suspended tab's real site (lazy.html?target=…)
  //   2000+  the term appears as-is anywhere else (title, path)
  //   <1000  the term's letters appear in order but scattered
  // The scattered tier tries every place the first letter occurs and keeps
  // the best run of letters, not just the leftmost one, so a stray "r" early
  // in a title can't hide "reddit" later in the URL.
  function fuzzyScore(query, haystack) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return 0;
    const h = haystack.toLowerCase();
    const hosts = hostsIn(h);
    let total = 0;
    for (const term of terms) {
      const score = termScore(term, h, hosts);
      if (score === null) return null;
      total += score;
    }
    return total;
  }

  // Hostnames in the text (minus www.), plus the site a URL points on to
  // through a target=/url= parameter — how tab suspenders park a tab.
  function hostsIn(h) {
    const hosts = [];
    const add = (url) => {
      const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s:]+)/.exec(url);
      if (m) hosts.push(m[1].replace(/^www\./, ""));
    };
    for (const m of h.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s]+/g)) {
      add(m[0]);
      for (const p of m[0].matchAll(/[?&](?:target|url|uri|u)=([^&#\s]+)/g)) {
        try { add(decodeURIComponent(p[1])); } catch (err) {}
      }
    }
    return hosts;
  }

  function termScore(q, h, hosts) {
    for (const host of hosts) {
      const at = host.indexOf(q);
      if (at === -1) continue;
      // The start of a name part (reddit.com, old.reddit.com) beats the middle.
      const atStart = at === 0 || host[at - 1] === ".";
      return 3000 + (atStart ? 100 : 0) - at;
    }
    const at = h.indexOf(q);
    if (at !== -1) {
      const atWord = at === 0 || /[^a-z0-9]/.test(h[at - 1]);
      return 2000 + (atWord ? 100 : 0) - Math.min(at, 999) * 0.1;
    }
    let best = null;
    let tries = 0;
    for (let s = h.indexOf(q[0]); s !== -1 && tries < 50; s = h.indexOf(q[0], s + 1), tries++) {
      let qi = 0;
      let run = 0;
      let score = 0;
      for (let hi = s; hi < h.length && qi < q.length; hi++) {
        if (h[hi] === q[qi]) {
          run += 1;
          score += 1 + run;
          qi += 1;
        } else {
          run = 0;
        }
      }
      if (qi < q.length) break; // later starts can't match either
      score -= s * 0.01;
      if (best === null || score > best) best = score;
    }
    return best === null ? null : Math.min(best, 999);
  }

  // Tabs mode's super search (S): like fuzzyScore, but a term can also be
  // found in the page's own text. page is { key, body, keyL, bodyL } from
  // background's readPageText (L = lowercased once, when it arrives). Ranks:
  //   title/URL host and exact matches (2000+, as in fuzzyScore)
  //   1500+  exact in the page's key text — heading, author/channel, description
  //   1000+  exact in the page's body text (more mentions rank higher)
  //   <1000  title/URL letters in order but scattered
  // Page text is only matched exactly; scattered letters across a whole
  // page would match nearly anything. Returns { score, hit } or null; hit
  // is where the first page-text match is, for the row's snippet.
  function superScore(query, haystack, page) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return { score: 0, hit: null };
    const h = haystack.toLowerCase();
    const hosts = hostsIn(h);
    let total = 0;
    let hit = null;
    for (const term of terms) {
      let best = termScore(term, h, hosts);
      let from = null;
      if (page && (best === null || best < 1500)) {
        const k = page.keyL.indexOf(term);
        if (k !== -1) {
          best = 1500;
          from = { text: page.key, at: k, length: term.length };
        } else if (best === null || best < 1000) {
          const b = page.bodyL.indexOf(term);
          if (b !== -1) {
            let count = 0;
            for (let i = b; i !== -1 && count < 99; i = page.bodyL.indexOf(term, i + term.length)) count++;
            best = 1000 + count;
            from = { text: page.body, at: b, length: term.length };
          }
        }
      }
      if (best === null) return null;
      total += best;
      if (from && !hit) hit = from;
    }
    return { score: total, hit };
  }

  // A short stretch of page text around a super-search hit.
  function snippetHtml(hit) {
    const start = Math.max(0, hit.at - 30);
    const end = Math.min(hit.text.length, hit.at + hit.length + 60);
    return (
      (start > 0 ? "…" : "") +
      escapeHtml(hit.text.slice(start, hit.at)) +
      `<span class="snip-hit">${escapeHtml(hit.text.slice(hit.at, hit.at + hit.length))}</span>` +
      escapeHtml(hit.text.slice(hit.at + hit.length, end)) +
      (end < hit.text.length ? "…" : "")
    );
  }

  // §4's input-parsing rule: a space anywhere means "treat this as a
  // search query," full stop, checked first since it's the most reliable
  // signal — a real hostname/URL never contains one. Otherwise, an
  // explicit scheme (http://, etc.) is used as-is; a bare hostname-shaped
  // string (word.word..., optionally with a path) gets https:// prepended;
  // anything else (a single word with no dot, e.g. "reddit" typed without
  // its TLD) falls through to a search, same as a typo-shaped multi-word
  // query would. Also used by vomnibar.js and page-nav.js's p/P (exported
  // below).
  function parseInsertInput(text) {
    if (/\s/.test(text)) return "https://search.brave.com/search?q=" + encodeURIComponent(text);
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text)) return "https://" + text;
    return "https://search.brave.com/search?q=" + encodeURIComponent(text);
  }

  function compileRegex(pattern, flags) {
    try {
      return new RegExp(pattern, flags);
    } catch (err) {
      return null;
    }
  }

  // Finds every non-overlapping match of a global regex within text,
  // returning [start, end) character ranges — used to highlight just the
  // matched substrings rather than the whole field.
  function findMatchRanges(re, text) {
    const ranges = [];
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
  }

  // Renders text with each matched range wrapped in a highlight span,
  // properly HTML-escaped throughout (including the untouched portions).
  function highlightRanges(text, ranges) {
    if (!ranges || !ranges.length) return escapeHtml(text);
    let html = "";
    let last = 0;
    for (const [start, end] of ranges) {
      html += escapeHtml(text.slice(last, start));
      html += `<span class="match-chars">${escapeHtml(text.slice(start, end))}</span>`;
      last = end;
    }
    html += escapeHtml(text.slice(last));
    return html;
  }

  // Ranger-style read-only bookmark tree browser (build step 6). Kept
  // entirely separate from the tabs-mode picker below rather than sharing
  // its state machine — the data model (a tree of folders/bookmarks you
  // descend into) and the actions that make sense on it (none of dd/x/yy/
  // undo/search apply yet) are different enough that interleaving them into
  // one handleKey would mostly be a pile of mode-checks. Staged editing
  // (:w/:wq/:q/:q!) is step 7 — this is deliberately view-only for now.
  // w — jump hints, both modes: a label on the right end of every row
  // currently on screen; typing one acts on that row (tabs mode: open the
  // tab; bookmarks mode: enter the folder / open the bookmark). Same
  // prefix-free labels, hint characters setting and look as page-nav.js's
  // f hints, so a label is complete the moment it's typed. Styled inline
  // rather than in overlay.js/popup.html's stylesheets, since both embed
  // the picker and would otherwise need the same rules twice.
  const HINT_CHARS_KEY = "vimscopePageNavHintChars";
  const DEFAULT_HINT_CHARS = "sadfjklewcmpgh";
  // Where in the row the label sits: "right" (default, the row's right
  // end), "middle", "favicon" (just right of the row's icon), or "custom"
  // — HINT_PERCENT_KEY across the row, 0 = flush left, 100 = flush right.
  const HINT_POSITION_KEY = "vimscopeJumpHintPosition";
  const HINT_PERCENT_KEY = "vimscopeJumpHintPercent";
  const DEFAULT_HINT_SETTINGS = { chars: DEFAULT_HINT_CHARS, position: "right", percent: 50 };

  function normalizeHintChars(raw) {
    const chars = [...new Set(String(raw || "").toLowerCase().replace(/\s/g, ""))].join("");
    return chars.length >= 2 ? chars : DEFAULT_HINT_CHARS;
  }

  // Vimium's scheme — see page-nav.js's hintLabels().
  function hintLabels(count, chars) {
    let labels = [""];
    let offset = 0;
    while (labels.length - offset < count || labels.length === 1) {
      const label = labels[offset++];
      for (const ch of chars) labels.push(ch + label);
    }
    labels = labels.slice(offset, offset + count);
    return labels.sort().map((s) => s.split("").reverse().join(""));
  }

  // Labels every .row[data-index] visible inside listEl, plus each of
  // extras ({ el, onPick }: the Ko-fi button, setUpDonate()'s
  // hintTarget()), which get the last labels. Returns null (and
  // labels nothing) when there's nothing on screen; otherwise
  // { handleKey(event) } — the caller routes every keydown there until
  // onEnd() fires. onPick(index) runs after the labels are gone. Any key
  // that can't continue a label cancels, same as page-nav's hints.
  // Expects row to already be position: relative (offsetLeft is measured
  // against it).
  function placeHintBadge(badge, row, { position, percent }) {
    badge.style.top = "50%";
    if (position === "favicon") {
      const icon = row.querySelector(".favicon, .bm-icon");
      badge.style.left = `${icon ? icon.offsetLeft + icon.offsetWidth + 4 : 6}px`;
      badge.style.transform = "translateY(-50%)";
    } else if (position === "middle" || position === "custom") {
      const p = position === "middle" ? 50 : percent;
      // Shifting the badge back by the same percentage of its own width
      // keeps it inside the row at both ends: 0% flush left, 100% flush right.
      badge.style.left = `${p}%`;
      badge.style.transform = `translate(-${p}%, -50%)`;
    } else {
      badge.style.right = "6px";
      badge.style.transform = "translateY(-50%)";
    }
  }

  function startJumpHints({ listEl, settings, onPick, onEnd, extras = [] }) {
    const { chars } = settings;
    const listRect = listEl.getBoundingClientRect();
    const rows = [...listEl.querySelectorAll(".row[data-index]")].filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > listRect.top + 1 && rect.top < listRect.bottom - 1;
    });
    extras = extras.filter(Boolean);
    if (!rows.length && !extras.length) return null;
    const labels = hintLabels(rows.length + extras.length, chars);
    const makeBadge = () => {
      const badge = document.createElement("span");
      Object.assign(badge.style, {
        position: "absolute",
        zIndex: "2",
        font: 'bold 0.8em/1.2 ui-monospace, "SF Mono", Menlo, Consolas, monospace',
        textTransform: "uppercase",
        color: "#1e1e2e",
        background: "#f9e2af",
        border: "1px solid #df8e1d",
        borderRadius: "3px",
        padding: "0 4px",
        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.4)",
        pointerEvents: "none"
      });
      return badge;
    };
    const hints = rows.map((row, i) => {
      const badge = makeBadge();
      const index = Number(row.dataset.index);
      const hint = { row, badge, label: labels[i], pick: () => onPick(index), position: row.style.position };
      row.style.position = "relative";
      row.append(badge);
      placeHintBadge(badge, row, settings);
      return hint;
    });
    // On the extra's top right corner, poking out to the right, so it
    // covers neither its text nor the Linktree line above.
    extras.forEach(({ el, onPick: pick }, i) => {
      const badge = makeBadge();
      badge.dataset.hintExtra = "";
      hints.push({ row: el, badge, label: labels[rows.length + i], pick, position: el.style.position });
      el.style.position = "relative";
      Object.assign(badge.style, { top: "0", right: "0", transform: "translate(30%, -20%)" });
      el.append(badge);
    });
    let typed = "";

    function paint() {
      for (const { badge, label } of hints) {
        const visible = label.startsWith(typed);
        badge.style.display = visible ? "" : "none";
        if (!visible) continue;
        const done = document.createElement("span");
        done.style.opacity = "0.4";
        done.textContent = typed;
        badge.replaceChildren(done, label.slice(typed.length));
      }
    }

    function end() {
      for (const { row, badge, position } of hints) {
        badge.remove();
        row.style.position = position;
      }
      onEnd();
    }

    paint();
    return {
      handleKey(event) {
        event.preventDefault();
        event.stopPropagation();
        // The list re-rendered underneath (tabs mode's live refresh, say)
        // and took the labels with it — indices may be stale now too.
        if (!hints[0].badge.isConnected) {
          end();
          return;
        }
        if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
        if (event.key === "Backspace") {
          typed = typed.slice(0, -1);
          paint();
          return;
        }
        const ch = event.key.toLowerCase();
        const next = typed + ch;
        const exact = !event.ctrlKey && !event.altKey && !event.metaKey && hints.find((h) => h.label === next);
        if (exact) {
          end();
          exact.pick();
          return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey || !hints.some((h) => h.label.startsWith(next))) {
          end();
          return;
        }
        typed = next;
        paint();
      }
    };
  }

  function loadHintSettings(then) {
    chrome.storage.local.get([HINT_CHARS_KEY, HINT_POSITION_KEY, HINT_PERCENT_KEY]).then((result) => {
      const percent = Number(result[HINT_PERCENT_KEY]);
      then({
        chars: normalizeHintChars(result[HINT_CHARS_KEY]),
        position: ["right", "middle", "favicon", "custom"].includes(result[HINT_POSITION_KEY])
          ? result[HINT_POSITION_KEY]
          : DEFAULT_HINT_SETTINGS.position,
        percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : DEFAULT_HINT_SETTINGS.percent
      });
    });
  }

  // ? — keys-panel.js's panel, opened over the picker on this mode's keys
  // (h inside it switches to any other set). Moving through it uses the
  // picker's own, possibly remapped, j/k/gg/G/Ctrl-d/Ctrl-u, so this hands
  // it a resolveMove() that runs each keydown through the translator; ?
  // (the panel key) or the quit key closes it.
  function openKeysPanelOver(container, mode, keyTranslator, onClose) {
    const panels = globalThis.VimscopeKeysPanel;
    if (!panels) return null;
    let pendingG = false;
    return panels.open({
      parent: container,
      mode,
      onClose,
      resolveMove(event) {
        const t = keyTranslator.translate(event);
        if (pendingG) {
          pendingG = false;
          return t.key === "g" ? { to: "top" } : null;
        }
        if (t.ctrlKey && t.key === "d") return { delta: 10 };
        if (t.ctrlKey && t.key === "u") return { delta: -10 };
        if (t.ctrlKey) return null;
        if (t.key === "j") return { delta: 1 };
        if (t.key === "k") return { delta: -1 };
        if (t.key === "G") return { to: "bottom" };
        if (t.key === "g") {
          pendingG = true;
          return { pending: true };
        }
        if (t.key === "?" || t.key === "q") return { close: true };
        return null;
      }
    });
  }

  // The "R shows only matches" hint on a regex search shows for about a
  // second each time the search starts or R flips it, then goes. state is
  // the regex search's narrowing (or null when no regex search is on);
  // rerender redraws the status line once the second is up.
  const REGEX_HINT_MS = 1000;
  function regexHintTimer(rerender) {
    let last = null;
    let until = 0;
    let timer = null;
    return (state) => {
      if (state === null) {
        last = null;
        return false;
      }
      if (state !== last) {
        last = state;
        until = Date.now() + REGEX_HINT_MS;
        clearTimeout(timer);
        timer = setTimeout(rerender, REGEX_HINT_MS + 20);
      }
      return Date.now() < until;
    };
  }

  // Mode tags at the front of the status line, shared by both modes —
  // Shift-V's "-- VISUAL LINE --" (purple) and bookmarks mode's "FOLDERS
  // ONLY" (yellow; f, or Ctrl+D placement's . filter) — each with a
  // matching outline while it's on. outlineEl is what the outline wraps:
  // tabs mode's list, or bookmarks mode's list + preview pane together
  // (.bm-layout). A real outline rather than an inset box-shadow, so it
  // draws over the panes' own content instead of under it. Called after
  // every status-line write, since those replace the line's whole content.
  function statusTag(text, background) {
    const tag = document.createElement("span");
    tag.textContent = text;
    tag.style.cssText =
      "display: inline-block; margin-right: 8px; padding: 0 6px; border-radius: 3px; " +
      `background: ${background}; color: #1e1e2e; font-weight: bold;`;
    return tag;
  }

  function paintVisualIndicator(statusEl, outlineEl, active, { foldersOnly = false, superSearch = false, dupesHidden = null, dupesKey = "." } = {}) {
    const tags = [];
    if (active) tags.push(statusTag("-- VISUAL LINE --", "#cba6f7"));
    if (foldersOnly) tags.push(statusTag("▸ FOLDERS ONLY", "#f5ff00"));
    if (superSearch) tags.push(statusTag("SUPER SEARCH", "#89dceb"));
    if (dupesHidden != null) tags.push(statusTag(`${dupesHidden} DUPLICATE${dupesHidden === 1 ? "" : "S"} HIDDEN · ${dupesKey} shows them`, "#fab387"));
    statusEl.prepend(...tags);
    // Outline matches whichever tag is showing (visual line and folders-only
    // never coincide — Shift-V is blocked while bookmarks are hidden).
    const color = active
      ? "#cba6f7"
      : foldersOnly
      ? "#f5ff00"
      : superSearch
      ? "#89dceb"
      : dupesHidden != null
      ? "#fab387"
      : "";
    outlineEl.style.outline = color ? `2px solid ${color}` : "";
    outlineEl.style.outlineOffset = color ? "-2px" : "";
  }

  // Remappable keys (DESIGN.md step 15) — see picker-keymap.js. Both
  // handleKey()s pass every keydown through translate() first, which hands
  // back the default key of whatever action it's bound to, so their own
  // dispatch never has to know about the keymap. Starts on the defaults
  // and swaps in the stored keymap once it loads; falls back to no
  // translation at all on a page that didn't load picker-keymap.js.
  //
  // The holder also keeps the keymap itself, for the ? panel to start
  // from, and update() for that panel to apply an edit immediately.
  // The search bar's prefix and the status line's "filter /foo" show the
  // key that opens that kind of search — whatever it's bound to now, if
  // it's a single character, else its default (/ fuzzy, > regex).
  function searchKeyLabel(keyTranslator, kind) {
    const name = kind === "regex" ? "searchRegex" : "searchFuzzy";
    const binding = keyTranslator.keymap && keyTranslator.keymap[name];
    if (binding && binding.length === 1) return binding;
    return kind === "regex" ? ">" : "/";
  }

  // The key an action is bound to right now, for hints and messages —
  // so they follow a rebind. "(unbound)" if it has none.
  function boundKey(keyTranslator, name) {
    const keymap = keyTranslator && keyTranslator.keymap;
    const b = keymap && name in keymap ? keymap[name] : null;
    return b || (keymap && name in keymap ? "(unbound)" : "?");
  }

  // ---------------------------------------------------------------------
  // Folder links and tasks (bookmarks mode).
  //
  // A link is an ordinary bookmark whose URL is vimscope's own page with
  // ?vimscope-link=<folder id>&path=<the folder's titles from the top, as
  // JSON>. Bookmarks mode shows it as the folder it points at: l goes in,
  // h comes back out to the link. Clicked anywhere else (Brave's bookmarks
  // bar), blank.html opens bookmarks mode at that folder. Folder ids differ
  // between devices under sync, so the path is the fallback.
  //
  // A task is a folder whose title starts with "☐ " (or "☑ ", ticked by
  // hand). Everything in it is a step with a checkbox: a step is done when
  // its title starts with "☑ ", or — for a subtask, or a link to a task —
  // when that task is done. A task is done when it's ticked by hand or
  // every step is. A link step to another task is a dependency: until that
  // task is done, the step (and so the task) stays open. Titles carry the
  // state, so it syncs and reads the same in Brave's own bookmarks bar.
  const TASK_OPEN = "☐ ";
  const TASK_DONE = "☑ ";
  const LINK_PARAM = "vimscope-link";

  function isLinkUrl(url) {
    return typeof url === "string" && /^chrome-extension:\/\/[^/]+\/blank\.html\?/.test(url) && url.includes(LINK_PARAM + "=");
  }

  function parseLinkUrl(url) {
    if (!isLinkUrl(url)) return null;
    try {
      const params = new URL(url).searchParams;
      let path = [];
      try {
        path = JSON.parse(params.get("path") || "[]");
      } catch {}
      return { id: params.get(LINK_PARAM) || "", path: Array.isArray(path) ? path.map(String) : [] };
    } catch {
      return null;
    }
  }

  // folderPath: root -> … -> the folder (nodes). The root itself isn't
  // named in the path.
  function makeLinkUrl(folderPath) {
    const target = folderPath[folderPath.length - 1];
    const titles = folderPath.slice(1).map((n) => n.title || "");
    const base = chrome.runtime.getURL("blank.html");
    return `${base}?mode=bookmarks&insert=0&${LINK_PARAM}=${encodeURIComponent(target.id || "")}&path=${encodeURIComponent(
      JSON.stringify(titles)
    )}`;
  }

  // The folder a link points at, as its path from root (nodes), or null.
  // By id first; then by the titles, comparing them without a checkbox so
  // ticking a task off doesn't break links to it.
  function resolveLinkPath(root, link) {
    if (!root || !link) return null;
    if (link.id) {
      const byId = findPathById(root, link.id);
      if (byId && byId[byId.length - 1].children) return byId;
    }
    if (!link.path.length) return null;
    let path = [root];
    for (const title of link.path) {
      const want = stripCheckbox(title);
      const next = (path[path.length - 1].children || []).find((c) => c.children && stripCheckbox(c.title || "") === want);
      if (!next) return null;
      path.push(next);
    }
    return path;
  }

  function findPathById(node, id) {
    if (node.id === id) return [node];
    for (const child of node.children || []) {
      if (!child.children) continue;
      const rest = findPathById(child, id);
      if (rest) return [node, ...rest];
    }
    return null;
  }

  function stripCheckbox(title) {
    return title.startsWith(TASK_OPEN) || title.startsWith(TASK_DONE) ? title.slice(TASK_OPEN.length) : title;
  }

  // Tabs bookmarked from several windows are kept in a subfolder per window,
  // "Window 2" or "Window 2 — its name" (B, Ctrl+B; background.js's
  // bookmark_session writes the same), and W opens each as a window again.
  const WINDOW_FOLDER = /^Window \d+(?: — (.*))?$/;
  function windowFolderTitle(number, name) {
    return `Window ${number}${name ? ` — ${name}` : ""}`;
  }
  function isWindowFolder(node) {
    return !!(node && node.children && WINDOW_FOLDER.test(node.title || ""));
  }
  function windowFolderName(node) {
    return (WINDOW_FOLDER.exec(node.title || "") || [])[1] || "";
  }

  function isTask(node) {
    return !!(node && node.children && node.title && (node.title.startsWith(TASK_OPEN) || node.title.startsWith(TASK_DONE)));
  }

  function tickedByHand(node) {
    return !!(node && node.title && node.title.startsWith(TASK_DONE));
  }

  // Done-ness for steps and tasks (see above). resolve(linkNode) gives a
  // link's target folder node. seen guards against links that loop.
  function isDone(node, resolve, seen = new Set()) {
    if (tickedByHand(node)) return true;
    // seen is the chain being followed right now, not everything visited:
    // two steps linking to the same task both count it.
    if (seen.has(node)) return false;
    seen.add(node);
    try {
      if (isTask(node)) return node.children.length > 0 && node.children.every((c) => isDone(c, resolve, seen));
      if (node.url && isLinkUrl(node.url)) {
        const target = resolve(node);
        return !!(target && isTask(target) && isDone(target, resolve, seen));
      }
      return false;
    } finally {
      seen.delete(node);
    }
  }

  function setUpKeyTranslator(mode, gate) {
    const keymaps = globalThis.VimscopePickerKeymap;
    if (!keymaps) return { translate: (event) => event, keymap: null, dispose() {} };
    const holder = {
      keymap: keymaps.defaultKeymap(mode),
      order: [],
      translate: keymaps.createTranslator(mode, keymaps.defaultKeymap(mode)),
      update(keymap, order) {
        holder.keymap = keymap;
        holder.order = order;
        holder.translate = keymaps.createTranslator(mode, keymap, order);
      }
    };
    const reload = () => keymaps.loadKeymap(mode).then(({ keymap, order }) => holder.update(keymap, order));
    // Its keys show in the status line and hints: loaded before the first draw.
    if (gate) gate.add(reload());
    else reload();
    // The ? panel (any picker, any tab) and keybindings.html save through
    // storage; follow them so a rebind applies to this open picker at once.
    const onChanged = (changes, area) => {
      if (area === "local" && (changes[keymaps.KEYMAP_KEY] || changes[keymaps.LEGACY_ALL_WINDOWS_KEY])) reload();
    };
    chrome.storage.onChanged.addListener(onChanged);
    holder.dispose = () => chrome.storage.onChanged.removeListener(onChanged);
    return holder;
  }

  // Feedback for anything deleted (bookmarks removed, tabs closed or cut),
  // each switchable per mode on the options page:
  //   flash   a red tint over the list, fading in about half a second
  //           (default: bookmarks mode on, tabs mode off)
  //   notice  how many, in red under the bottom strip's title and URL,
  //           for 4 s — never over the rows (default: on in both)
  // The flash goes on the picker's container (positioned: the keys panel
  // covers it the same way), over the visible part of the list, ignoring
  // the mouse. The notice is the strip's .vimscope-delete-notice line.
  const DELETE_NOTICE_MS = 4000;
  const DELETE_FEEDBACK_DEFAULTS = {
    vimscopeDeleteFlashTabs: false,
    vimscopeDeleteNoticeTabs: true,
    vimscopeDeleteFlashBookmarks: true,
    vimscopeDeleteNoticeBookmarks: true,
    // "outline" (default): just a red ring, the rows untouched; "full":
    // a red tint over the rows inside the ring. Both modes.
    vimscopeDeleteFlashStyle: "outline"
  };
  const deleteFeedbackPrefs = { ...DELETE_FEEDBACK_DEFAULTS };
  try {
    const keys = Object.keys(DELETE_FEEDBACK_DEFAULTS);
    const use = (k, v) => (deleteFeedbackPrefs[k] = typeof v === typeof DELETE_FEEDBACK_DEFAULTS[k] ? v : DELETE_FEEDBACK_DEFAULTS[k]);
    chrome.storage.local.get(keys).then((r) => keys.forEach((k) => use(k, r[k])));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local") keys.forEach((k) => k in changes && use(k, changes[k].newValue));
    });
  } catch {}

  // mode: "tabs" | "bookmarks"
  // flash: false for a notice that isn't a delete (tabs mode's uncut).
  function showDeleteFeedback(container, listEl, text, mode, { flash = true } = {}) {
    const which = mode === "tabs" ? "Tabs" : "Bookmarks";
    if (flash && deleteFeedbackPrefs["vimscopeDeleteFlash" + which]) flashList(container, listEl);
    const notice = container.querySelector(".bm-detail .vimscope-delete-notice");
    if (!notice || !deleteFeedbackPrefs["vimscopeDeleteNotice" + which]) return;
    notice.textContent = text;
    notice.title = text;
    notice.hidden = false;
    clearTimeout(notice._vimscopeTimer);
    notice._vimscopeTimer = setTimeout(() => (notice.hidden = true), DELETE_NOTICE_MS);
  }

  function flashList(container, listEl) {
    const box = container.getBoundingClientRect();
    const r = listEl.getBoundingClientRect();
    // The part of the list that's on screen.
    const visTop = Math.max(r.top, box.top, 0);
    const visBottom = Math.min(r.bottom, box.bottom, window.innerHeight);
    // Absolute children sit in the container's scrolled content box.
    const left = r.left - box.left - container.clientLeft + container.scrollLeft;
    const top = visTop - box.top - container.clientTop + container.scrollTop;
    const flash = document.createElement("div");
    flash.className = "vimscope-delete-flash";
    flash.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${r.width}px;height:${Math.max(0, visBottom - visTop)}px;` +
      (deleteFeedbackPrefs.vimscopeDeleteFlashStyle === "full" ? "background:rgba(243,139,168,0.3);" : "") +
      "box-shadow:inset 0 0 0 2px #f38ba8;border-radius:4px;pointer-events:none;z-index:15";
    container.append(flash);
    // Removed by timer, not the animation's end: the fade is only looks.
    flash.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 550, easing: "ease-out", fill: "forwards" });
    setTimeout(() => flash.remove(), 600);
  }

  // A key held through a modifier change: hold Ctrl+D, let go of Ctrl
  // first, and Chrome keeps auto-repeating — as a plain d. In bookmarks
  // mode that's the d operator, so the next j / gg became dj / dgg and
  // deleted rows. → (event) => true when it's such a repeat, to drop: a
  // repeat whose key + modifiers differ from the press that started it.
  // Also drops repeats of the operator keys (holding d isn't dd dd dd).
  const MODIFIER_ONLY = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "OS", "Hyper", "Super"]);

  function makeRepeatGuard(keymaps) {
    let held = null;
    const token = (event) => (keymaps ? keymaps.tokenFromEvent(event) : `${event.ctrlKey}${event.altKey}${event.metaKey}${event.key}`);
    return (event, operatorKeys = []) => {
      if (!event.repeat) {
        held = token(event);
        return false;
      }
      const t = token(event);
      if (held !== null && t !== held) return true;
      return operatorKeys.includes(t);
    };
  }

  // The Ko-fi button (supporter.js), in the layout's normal flow, never
  // over the rows: at the right end of both modes' bottom strip (the
  // cursor row's title, and its URL or "504 items"). Around it:
  //   above   the Gmail icon (email Kotu, at the button's top-left
  //           corner), the CodeTo YouTube icon, then "linktr.ee/KotuQQ" (small,
  //           grey, a link), right-aligned so they sit over the button
  //   left    the Discord and X icons, one over the other
  //   under   "Want to hide/remove this?", to the Supporter key section
  // (Taken out for now, to come back later, at request 2026-11-27: a
  // "Please give me referrals: CodeTo333@gmail.com" line between the
  // button and the hide link, same small grey text, selectable, hidden
  // with the button. It's on the options page's Supporter key section
  // meanwhile.)
  // A supporter key hides them (supporter.js's pickerHides(): $5 the
  // button and its two lines of text, $50 and $100 the icons too), unless its
  // holder turned "Always hide" off on the options page. Two keys, both
  // unbound by default: "donate" opens the Ko-fi page, "toggleSupporter"
  // hides / shows them for as long as this picker's open — locked
  // without a key, when it opens the Supporter key section instead.
  // Neither has a default key for translate() to turn a press into, so
  // the raw press is checked against their bindings before translating.
  function setUpDonate(keyTranslator, parent, hideEl, gate) {
    const support = globalThis.VimscopeSupport;
    if (!support) {
      if (hideEl) hideEl.style.display = "none";
      return { handleKey: () => false, hintTarget: () => null, dispose() {} };
    }
    // The corner's pieces: Kotu's, or a $500 key's own (brand: supporter.js's
    // brandOf()) — its button, and its links as the icons, the first two
    // over the button and the rest beside it. Built again when that changes.
    let button, treeLink, hideLink, topIcons, top, side, middle;
    const corner = document.createElement("span");
    corner.className = "vimscope-kofi-stack";
    corner.style.cssText = "display:inline-flex;flex-direction:column;align-items:flex-end;gap:2px;flex:none";
    const build = (brand) => {
    button = support.makeButton({ brand });
    button.classList.add("vimscope-kofi-corner");
    // Muted for the picker (the settings pages keep Ko-fi's bright blue):
    // a step lighter than the picker's own purple-navy (#1e1e2e), same hue
    // and saturation (a plain white wash greys it), so it's visibly a
    // button when you look at it but doesn't draw the eye.
    const BG = "#29293f";
    const BG_HOVER = "#30304a";
    button.style.background = BG;
    // Text and cup a greyed-out blue-grey, so they read like the rest of
    // the picker's dim text rather than a call to action.
    const FG = "#8a90a8";
    const CUP = "#959cb5";
    button.style.color = FG;
    button.style.border = "1px solid #45475a";
    button.style.boxShadow = "none";
    for (const path of button.querySelectorAll("svg path")) {
      // The cup 8% brighter than the text.
      if (path.getAttribute("fill") === "#ffffff") path.setAttribute("fill", CUP);
      if (path.getAttribute("stroke") === "#ffffff") path.setAttribute("stroke", CUP);
      if (path.getAttribute("fill") === "#ff5e5b") path.setAttribute("fill", "#b58f99");
    }
    // The picture: 80% of its saturation, then washed toward the picker's
    // own purple-navy background (#1e1e2e) by a translucent layer on top.
    // A $500 key's picture: its own effects (Options → Your branding) on
    // top of that.
    const pfp = button.querySelector("img, canvas");
    if (pfp) {
      pfp.style.filter = brand ? support.fxFilter(brand.fx, 0.8) : "saturate(0.8)";
      const wash = brand ? brand.fx.wash / 100 : 0.23;
      const frame = document.createElement("span");
      frame.style.cssText = "position:relative;flex:none;display:block;border-radius:50%;overflow:hidden";
      const tint = document.createElement("span");
      tint.style.cssText = `position:absolute;inset:0;border-radius:50%;background:rgba(30,30,46,${wash});pointer-events:none`;
      pfp.replaceWith(frame);
      frame.append(pfp, tint);
    }
    button.addEventListener("mouseenter", () => (button.style.background = BG_HOVER));
    button.addEventListener("mouseleave", () => (button.style.background = BG));
    // Clicking it mustn't take focus from the picker's own keys.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    const smallLink = (text, title, onClick) => {
      const a = document.createElement("a");
      a.href = "#";
      a.textContent = text;
      a.title = title;
      a.style.cssText =
        "color:#6c7086;font-size:9px;line-height:1.1;text-decoration:none;white-space:nowrap;cursor:pointer;font-family:inherit";
      a.addEventListener("mouseenter", () => (a.style.textDecoration = "underline"));
      a.addEventListener("mouseleave", () => (a.style.textDecoration = "none"));
      a.addEventListener("mousedown", (event) => event.preventDefault());
      a.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        // Real clicks only (a made-up click never works the picker).
        if (event.isTrusted) onClick();
      });
      return a;
    };
    const linktree = support.SOCIALS.find((s) => s.id === "linktree");
    treeLink = smallLink(linktree.handle, "Kotu's Linktree (every link in one place)", () => support.openSocial(linktree.url));
    treeLink.className = "vimscope-kofi-linktree";
    hideLink = smallLink("Want to hide/remove this?", "A $5 donation gets a supporter key that hides this (settings page → Supporter key)", () =>
      support.openSupporterSettings()
    );
    hideLink.className = "vimscope-kofi-hide";
    // Top, over the button, right-aligned: CodeTo's YouTube icon, the
    // Linktree text. Middle: two icons stacked, then the button.
    // Bottom: the hide link, right-aligned (centred, it runs past the
    // strip's right edge).
    topIcons = document.createElement("span");
    topIcons.style.cssText = "display:flex;align-items:center;gap:6px;flex:none";
    side = document.createElement("span");
    side.className = "vimscope-socials";
    side.style.cssText = "display:flex;flex-direction:column;gap:5px;flex:none";
    if (brand) {
      // Your Linktree-style link as the text line (if you've filled one
      // in); the links as icons.
      treeLink = brand.tree.url
        ? smallLink(brand.tree.text || brand.tree.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), brand.tree.url, () => support.openBrandLink(brand.tree.url))
        : document.createElement("span");
      if (brand.tree.url) treeLink.className = "vimscope-kofi-linktree";
      const icons = brand.socials.map((link) => support.makeBrandIcon(link));
      topIcons.append(...icons.slice(0, 2));
      side.append(...icons.slice(2));
    } else {
      // Gmail first: at the button's top-left corner, then CodeTo's YouTube.
      topIcons.append(support.makeSocialIcon("email"), support.makeSocialIcon("youtube-codeto"));
      side.append(support.makeSocialIcon("discord"), support.makeSocialIcon("x"));
    }
    top = document.createElement("span");
    top.style.cssText = "display:flex;align-items:center;justify-content:flex-end;gap:6px";
    top.append(topIcons, treeLink);
    middle = document.createElement("span");
    middle.style.cssText = "display:inline-flex;align-items:center;gap:8px;flex:none";
    middle.append(side, button);
    corner.replaceChildren(top, middle, hideLink);
    };
    // style.display, not .hidden: they all carry an inline display, which
    // would beat [hidden]'s display: none.
    const show = (el, on, display) => (el.style.display = on ? display : "none");
    let saved = null;
    let prefs = {};
    let brand = null;
    let built = "";
    let loaded = false;
    let override = { kofi: null, socials: null }; // the hide keys' choices, this picker only
    const paint = () => {
      if (!loaded) return show(corner, false);
      const key = JSON.stringify(brand);
      if (key !== built) {
        built = key;
        build(brand);
      }
      const h = support.pickerHides(saved, prefs, override, brand);
      // The Linktree line is one of the links: it goes with the icons ($50),
      // not with the button ($5).
      show(treeLink, !h.socials, "inline");
      // A $500 key's button only with a link to open.
      show(button, !h.kofi && !(brand && !brand.url), "inline-flex");
      show(hideLink, !h.unlocked, "inline");
      show(side, !h.socials, "flex");
      show(topIcons, !h.socials, "flex");
      // With the button hidden (a $5 key, or the hide key) and the icons
      // still there: the two over it move down under the Linktree line, a
      // stack of their own left of the other two — a 2×2 block. Back over
      // the button when it shows again.
      const tucked = h.kofi && !h.socials;
      if (tucked && topIcons.parentElement !== middle) {
        topIcons.style.flexDirection = "column";
        topIcons.style.gap = "5px";
        middle.insertBefore(topIcons, side);
      } else if (!tucked && topIcons.parentElement !== top) {
        topIcons.style.flexDirection = "";
        topIcons.style.gap = "6px";
        top.insertBefore(topIcons, treeLink);
      }
      show(top, !(h.kofi && h.socials), "flex");
      show(corner, !(h.kofi && h.socials), "inline-flex");
    };
    paint();
    parent.append(corner);
    let firstAnswer;
    if (gate) gate.add(new Promise((resolve) => (firstAnswer = resolve)));
    const stop = support.watchAll((s, p, b) => {
      if (firstAnswer) firstAnswer();
      saved = s;
      prefs = p;
      brand = b;
      loaded = true;
      if (!support.unlocked(saved)) override = { kofi: null, socials: null };
      paint();
    });
    const keymaps = globalThis.VimscopePickerKeymap;
    const pressed = (event, name) => {
      const binding = keyTranslator.keymap && keyTranslator.keymap[name];
      return !!binding && keymaps.tokenFromEvent(event) === binding;
    };
    return {
      button,
      corner,
      // w's jump hints: the button as one more target (when it's showing),
      // which opens the Ko-fi page like clicking it.
      hintTarget() {
        if (!button || button.style.display === "none" || !button.isConnected || !button.getClientRects().length) return null;
        return { el: button, onPick: () => button.open() };
      },
      handleKey(event) {
        if (!keymaps || event.repeat) return false;
        // The hide keys, for as long as this picker's open. Each opens
        // the Supporter key section without a key of its tier (the
        // both-at-once one needs any key: $5 hides just the button).
        const h = support.pickerHides(saved, prefs, override, brand);
        const needs = { toggleSupporter: "picker", toggleSupporterKofi: "picker", toggleSupporterSocials: "socials", toggleSupporterCard: "all" };
        const short = Object.keys(needs).find((name) => pressed(event, name) && !(support.tierAtLeast(saved, needs[name]) || (brand && name !== "toggleSupporterCard")));
        if (short) {
          support.openSupporterSettings();
        } else if (pressed(event, "donate")) {
          button ? button.open() : support.openDonatePage();
        } else if (pressed(event, "toggleSupporter")) {
          // Both: a $5 key only has the button to hide; $50 and up, both
          // go together (either showing → both hide; else both show).
          if (h.unlocked) {
            if (!h.canSocials) override = { ...override, kofi: !h.kofi };
            else {
              const hide = !(h.kofi && h.socials);
              override = { kofi: hide, socials: hide };
            }
            paint();
          }
        } else if (pressed(event, "toggleSupporterKofi")) {
          if (h.unlocked) {
            override = { ...override, kofi: !h.kofi };
            paint();
          }
        } else if (pressed(event, "toggleSupporterSocials")) {
          if (h.canSocials) {
            override = { ...override, socials: !h.socials };
            paint();
          }
        } else if (pressed(event, "toggleSupporterCard")) {
          // The settings pages' card ($100 and up): kept, not just for
          // this picker.
          if (support.tierAtLeast(saved, "all")) support.setShowCard(!support.cardVisible(saved, prefs, brand));
        } else {
          return false;
        }
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
      dispose() {
        stop();
        corner.remove();
      }
    };
  }

  function createBookmarksPicker({ container, windowId, onRequestClose, bookmarkPage, initial }) {
    const gate = createStartGate(container);
    // Folders at or below this size are rendered in full, exactly as
    // before — no windowing overhead at all for the common case. Above it,
    // render() only builds DOM for a WINDOW_MARGIN-sized window around the
    // cursor instead of every row. This is the actual fix for the
    // persistent large-folder entry lag: every previous round of fixes
    // (escapeHtml, getURL caching, deferred relative-number text, dropping
    // the IntersectionObserver...) still built real DOM for all ~700 rows
    // on every render() — cheaper per row each time, but still O(folder
    // size) in total. Only *not building DOM you don't need* actually
    // bounds that cost by viewport size instead.
    const VIRTUALIZE_THRESHOLD = 150;
    // Rows kept rendered above and below the cursor when virtualizing —
    // generous headroom so ordinary j/k/Ctrl-d/Ctrl-u bursts stay on the
    // fast (non-rebuilding) path; only a jump larger than this, or holding
    // a direction long enough to walk off the edge, triggers a rebuild.
    const WINDOW_MARGIN = 50;
    // Spacer-height estimate used only before any real row has ever been
    // measured in this picker session (i.e. the very first render, before
    // getRowHeight() has anything to measure from) — self-corrects to the
    // real measured height immediately after.
    const FALLBACK_ROW_HEIGHT = 28;
    // Once the list has sat idle (no keypress) this long, start filling in
    // every remaining not-yet-loaded favicon in the background — there's no
    // reason not to, since anything still in this folder will likely be
    // seen eventually, and doing it now means it's already warm by the time
    // navigation resumes instead of loading in visibly as you scroll.
    const FAVICON_IDLE_DELAY_MS = 900;
    // Rows loaded per idle-fill pass, re-scheduled a short beat apart
    // rather than all at once, so a resumed keypress can still cut in and
    // cancel the fill promptly instead of it blocking the main thread.
    const FAVICON_IDLE_BATCH = 40;

    let folderStack = []; // root -> ... -> current folder, each a bookmarks.BookmarkTreeNode
    const keyTranslator = setUpKeyTranslator("bookmarks", gate);
    const K = (name) => boundKey(keyTranslator, name);
    const repeatGuard = makeRepeatGuard(globalThis.VimscopePickerKeymap);
    // " · u undoes" — or nothing, when that action's unbound.
    const keyHint = (name, what) => {
      const k = K(name);
      return k && k !== "(unbound)" && k !== "?" ? ` · ${k} ${what}` : "";
    };
    let donate = null; // setUpDonate(), once the container's filled
    let jumpHints = null;
    let keymapPanel = null;
    let hintSettings = DEFAULT_HINT_SETTINGS;
    loadHintSettings((settings) => {
      hintSettings = settings;
    });
    let cursor = 0;
    let pendingG = false;
    let pendingGTimer = null;
    let pendingCount = "";
    let relativeNumbersEnabled = false;
    let scrolloff = DEFAULT_SCROLLOFF;
    let bulkOpenConfirmThreshold = DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD;
    let bulkDeleteConfirmThreshold = DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD;
    let openMode = DEFAULT_OPEN_MODE;
    let openModeFallback = DEFAULT_OPEN_MODE_FALLBACK;
    let openModeFallbackThreshold = DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD;
    let destroyed = false;
    // The currently-rendered window, inclusive — only rows in
    // [windowStart, windowEnd] actually exist as DOM. Recomputed, centered
    // on the cursor, on every render(). For folders at or below
    // VIRTUALIZE_THRESHOLD this always just covers the whole folder.
    let windowStart = 0;
    let windowEnd = -1;
    let cachedRowHeight = null;
    // rowEls/relativeSpanEls/faviconImgEls are sized to the FULL folder
    // (currentChildren().length) but sparse — only indices inside the
    // current window are ever populated; everything else stays `undefined`
    // (not yet resolved) until a window that includes them is rendered.
    // Every lookup already goes through a lazy getter (getRelativeSpan/
    // getFaviconImg) or direct array access guarded with `?.`, both of
    // which treat a missing entry as "not currently on screen" rather than
    // an error — exactly the right behavior for a virtualized row.
    let rowEls = [];
    let relativeSpanEls = [];
    let faviconImgEls = [];
    // Detached Image() objects created purely to warm the browser's HTTP
    // cache for off-window rows (see runIdleFillBatch()) — kept referenced
    // here for the picker's lifetime so nothing gets garbage-collected
    // mid-request before its fetch completes.
    let warmingImages = [];
    // Favicon loading state for the current folder's rows — see
    // runIdleFillBatch()/loadFavicon()/scheduleIdleFill() below.
    let idleFillTimer = null;
    let idleFillIndex = 0;
    // Which folder idleFillIndex's progress belongs to — lets render()
    // distinguish "the folder actually changed, restart the fill from the
    // top" from "just a same-folder window rebuild, keep going from where
    // the fill already got to."
    let idleFillFolderId = null;
    // How many children the folder had the last time idleFillIndex was
    // (re)based — a dd/x/paste/undo/redo changes the folder's own child
    // count without changing idleFillFolderId, and idleFillIndex is a
    // plain array position, not a node identity — after a splice it no
    // longer points at the same node it did before, so progress has to
    // restart rather than silently walking mismatched rows (or, worse,
    // stopping early forever if the new count is shorter than however far
    // the walk had already gotten).
    let idleFillChildrenLength = -1;

    // --- Staged editing (dd/yy/p/P, :w/:wq/:q/:q!) ---
    //
    // Edits mutate the live in-memory tree directly (folderStack[0] and its
    // descendants — the same object graph fetched once by load()), so the
    // UI reflects staged changes immediately with no separate "shadow"
    // representation to keep in sync. A pasted (yanked) node is a plain
    // object with __pendingCreate: true and no real `id` — everything that
    // reads `.id`/`.children` elsewhere in this file already treats those
    // the same as a real node, since a pending node's shape otherwise
    // matches (title, url, children for a folder).
    //
    // originalParentOf/originalIds are a one-time snapshot of the tree as
    // fetched, taken in load() — computeSaveOps() below diffs the CURRENT
    // live tree against this snapshot (by id) to figure out exactly what
    // changed, rather than trying to maintain a hand-written operation log
    // that would need updating for every composed dd+paste/undo case.
    let originalParentOf = new Map(); // real bookmark id -> real parent id
    let originalIndexOf = new Map(); // real bookmark id -> index within its original parent
    let originalIds = new Set();
    let originalTitleOf = new Map(); // real bookmark id -> its title when loaded or last saved (T, c rename)
    let pendingTempCounter = 0;

    // Ctrl+D's "bookmark this page, pick a folder" flow (added 2026-09-08,
    // at request) — bookmarkPage ({title, url} | undefined) is only set
    // when the picker was opened that way, not for a normal Ctrl+Shift+B
    // open. pendingPlacementNode is the staged bookmark itself — same
    // __pendingCreate/__tempId shape createFolder()/cloneForYank() already
    // use, so computeSaveOps() needs no changes at all to pick it up once
    // it's actually inserted somewhere — but, deliberately, it starts out
    // NOT inserted into any folder's children at all. It only exists in
    // this one variable until Enter (confirmPlacement(), below) pushes it
    // into whichever folder is hovered; if the picker closes before that
    // (Escape/q, or the whole overlay dismissed), computeSaveOps() never
    // even sees it, so nothing gets bookmarked at all — a plain, correct
    // cancel, for free, with no special-casing needed anywhere else.
    //
    // Tabs mode's B, in its "folderPicker" setting, reuses this same flow
    // for its selected tabs: bookmarkPage then carries { pages: [{title,
    // url}, ...], folderTitle } instead of a single {title, url}, and with
    // more than one page the staged node is a new folder holding all of
    // them (the same nested __pendingCreate shape cloneForYank() gives a
    // yanked folder, so computeSaveOps() creates the folder and then its
    // bookmarks inside it with no changes). The rename prompt then names
    // the folder rather than a single bookmark.
    const placementPages = bookmarkPage ? bookmarkPage.pages || [bookmarkPage] : [];
    const placingFolder = placementPages.length > 1;
    function newPlacementBookmark(page) {
      return {
        title: page.title || page.url,
        url: page.url,
        __pendingCreate: true,
        __tempId: "pending:" + ++pendingTempCounter
      };
    }
    const pendingPlacementNode = !bookmarkPage
      ? null
      : placingFolder
        ? {
            title: bookmarkPage.folderTitle || "New folder",
            children: bookmarkPage.windows
              ? bookmarkPage.windows.map((w) => ({
                  title: w.title,
                  children: w.pages.map(newPlacementBookmark),
                  __pendingCreate: true,
                  __tempId: "pending:" + ++pendingTempCounter
                }))
              : placementPages.map(newPlacementBookmark),
            __pendingCreate: true,
            __tempId: "pending:" + ++pendingTempCounter
          }
        : newPlacementBookmark(placementPages[0]);
    // "." toggle (below) — whether currentChildren() hides non-folder rows
    // while picking a destination. Default on: the whole point of this
    // mode is choosing a folder, so decluttering to just folders first is
    // the more useful default; off has no meaning outside placement mode
    // and is simply never toggled there (no key binds it).
    let hidePlacementBookmarks = true;
    // f — folders only, in any bookmarks-mode open. Unlike the "." filter
    // above it also applies to search results (a search then only finds
    // folders), so it's checked last in currentChildren(), on top of
    // whatever a search left. Lasts until f is pressed again (or the
    // picker closes), across folder changes. foldersOnlyMemo keeps the
    // filtered array stable between calls, so code comparing
    // currentChildren() results by reference keeps working.
    let foldersOnly = false;
    let foldersOnlyMemo = { source: null, length: -1, result: null };
    // Captured by confirmPlacement() (first Enter, on a hovered folder
    // row) and consumed by insertPlacement() (second Enter, in the rename
    // prompt) — the folder chosen in between the two presses, since the
    // cmd bar's own Enter has no direct access to whichever row was
    // hovered when the first one fired.
    let pendingPlacementFolder = null;

    // { kind: "yank" | "cut", node, parent, index }. parent/index track
    // where a CUT node currently sits once it's been pasted at least once
    // (null beforehand) — needed so a repeat paste moves it again instead
    // of trying to insert an already-placed node a second time. A yank
    // buffer ignores parent/index entirely; every paste of a yank clones a
    // fresh node (matches vim's own register semantics — cutting and
    // re-pasting relocates the same thing, yanking and re-pasting
    // duplicates it each time).
    let buffer = null;

    // Space-toggled bulk selection, mirroring tabs-mode's own (see
    // createPicker) — but keyed by node object reference instead of an id,
    // since a pasted-but-not-yet-saved node has no real id yet
    // (__pendingCreate) and this codebase already treats object identity as
    // the source of truth everywhere else (buffer, undo/redo snapshots).
    // Scoped naturally to whichever folder a node actually belongs to: a
    // selection made in one folder stays selected if you navigate back to
    // it, but getActionTargets() only ever returns whichever of these are
    // among the CURRENT folder's children, so acting (dd/x/yy) elsewhere
    // never reaches back into a different folder's selection.
    let selectedNodes = new Set();

    // Shift-V — vim-style linewise visual select, same design as tabs
    // mode's own (see its copy of these four for the full rationale).
    // visualModeActive is true only for the "live extending" span; once
    // false, whatever got selected just sits in selectedNodes like an
    // ordinary Space-built selection. Cleared (stop-extending only,
    // selectedNodes itself untouched) by h/l folder navigation too, not
    // just Escape — a block's [visualAnchor, cursor] range is indices into
    // *this* folder's currentChildren(), which stops meaning anything the
    // moment h/l changes which folder that even is.
    let visualModeActive = false;
    let visualAnchor = -1;
    let visualRangeLo = -1;
    let visualRangeHi = -1;

    // Yank feedback (the same yellow .row.flash CSS tabs mode's own
    // yankTargets() uses — already generic/shared between both modes'
    // rows, so no new CSS was needed). Keyed by node object reference, same
    // reasoning as selectedNodes.
    let flashingNodes = new Set();

    // Snapshot-based, not hand-written inverse operations — before each
    // mutation, capture the pre-mutation children array of every folder
    // it's about to touch (almost always just the current folder; both the
    // source and destination folder when a cross-folder paste is involved)
    // plus cursor/buffer state, and push that whole snapshot. Undo restores
    // it wholesale; redo re-applies whatever undo popped. Simpler and far
    // less error-prone than hand-deriving a precise inverse for every
    // composed dd/paste/repeat-paste case, at the cost of a shallow array
    // copy per mutation — cheap even for a large folder, since only the
    // touched folder(s)' own children arrays are copied, not the whole tree.
    let undoStack = [];
    let redoStack = [];

    // Non-null while the status bar is showing a transient message (save
    // result, quit-confirmation prompt, etc.) instead of the normal
    // path/item-count line — see setStatusOverride()/updateStatus().
    let statusOverride = null;
    let pendingQuitConfirm = false;
    let pendingQuitConfirmTimer = null;
    let confirmUnsaved = false;
    gate.read(CONFIRM_UNSAVED_KEY).then((result) => {
      confirmUnsaved = !!result[CONFIRM_UNSAVED_KEY];
    });
    // Enter / l: close bookmarks mode or stay (ENTER_ONE_KEY's comment).
    // Followed live, so changing it in ? takes effect straight away.
    let stayAfterOne = false;
    let stayAfterMany = false;
    const readEnterStay = (r) => {
      if (ENTER_ONE_KEY in r) stayAfterOne = r[ENTER_ONE_KEY] === "stay";
      if (ENTER_MANY_KEY in r) stayAfterMany = r[ENTER_MANY_KEY] === "stay";
    };
    gate.read([ENTER_ONE_KEY, ENTER_MANY_KEY]).then(readEnterStay);
    const onEnterStayChanged = (changes, area) => {
      if (destroyed) return chrome.storage.onChanged.removeListener(onEnterStayChanged);
      if (area !== "local") return;
      const r = {};
      for (const k of [ENTER_ONE_KEY, ENTER_MANY_KEY]) if (changes[k]) r[k] = changes[k].newValue;
      readEnterStay(r);
    };
    chrome.storage.onChanged.addListener(onEnterStayChanged);
    // { el, buttons: [{ el, action }], index } while the unsaved-changes
    // dialog is open (see openSaveDialog()), else null.
    let saveDialog = null;

    // Which kind of input the shared cmd-bar text field is currently
    // collecting — "command" for the original `:w`/`:wq`/`:q`/`:q!` flow,
    // "newFolder" for `i` (create a new bookmark folder at the cursor).
    // Both reuse the exact same DOM (cmdBarEl/cmdInputEl) and Enter/Escape
    // handling; only the prefix label and what Enter does with the typed
    // text differ. See enterCommandMode()/enterNewFolderMode()/
    // handleCommandInputKey().
    let cmdMode = "command";
    // Set to the in-progress save's Promise while a :w/:wq is awaiting its
    // chrome.runtime.sendMessage round-trip; null once it resolves. Lets
    // requestClose() (q/Esc/:q) avoid computing a stale dirty-check against
    // pre-save state if it's called in the brief window before that
    // round-trip completes — see requestClose()'s comment.
    let saveInFlight = null;
    // The folder node awaiting a second Enter to confirm opening all its
    // (recursively counted) bookmarks as tabs — null when nothing's
    // pending. Also doubles for the bulk-selection case (Enter with a
    // non-empty selection): set to BULK_OPEN_SELECTION, a sentinel that can
    // never match a real node by identity, instead of any specific node,
    // since the confirmation there isn't tied to one row. See
    // activateOrOpenAll().
    let pendingBulkOpenConfirm = null;
    let pendingBulkOpenConfirmTimer = null;
    const BULK_OPEN_SELECTION = Symbol("bulk-open-selection");
    // True while a D awaits a second D to confirm deleting more than
    // bulkDeleteConfirmThreshold (recursively counted) bookmarks — a simple
    // boolean rather than an object-identity check like
    // pendingBulkOpenConfirm, since D always targets "cursor to the end of
    // whatever folder is currently open," not a specific row that could be
    // ambiguous between two presses. See stageDeleteToEnd().
    let pendingBulkDeleteConfirm = false;
    let pendingBulkDeleteConfirmTimer = null;

    // Unified operator+motion state for d/y — dd/yy (whole cursor row),
    // d{n}j/y{n}j and d{n}k/y{n}k (n rows down/up inclusive of cursor),
    // {n}dd/{n}yy (n rows starting at cursor — a count typed before the
    // operator is seeded straight into pendingOperatorCount), and dgg/ygg
    // (cursor to top inclusive) all share this one pending state instead of
    // parallel per-key mechanisms — mirrors tabs mode's own operator+motion
    // grammar (see createPicker), adapted to act on the live tree instead
    // of real tabs.
    let pendingOperator = null; // "d" | "y" | null
    let pendingOperatorCount = "";
    let pendingOperatorG = false;
    let pendingOperatorTimer = null;

    // / (fuzzy) and ? (vim-regex) search — ported from tabs mode, adapted
    // to the tree data model. Reuses the shared cmd-bar DOM (cmdBarEl/
    // cmdPrefixEl/cmdInputEl) as a third cmdMode value, "search" — same
    // sharing convention "command"/"newFolder" already established there.
    let searchKind = "fuzzy"; // "fuzzy" | "regex" — kind currently being typed
    let committedQuery = "";
    let committedKind = "fuzzy";
    // null when no search is committed — currentChildren() falls back to
    // currentFolder().children, completely unchanged from before this
    // feature existed. Otherwise, the exact node list currentChildren()
    // should show instead: for regex (non-narrowing, matching tabs mode's
    // own philosophy) this is the *entire* search scope, matches just
    // marked via matchNodes; for fuzzy it's that same scope narrowed down
    // to matches, sorted best-first. Node object references, not copies —
    // matches how selectedNodes/flashingNodes already key off identity
    // rather than id (a pasted-but-unsaved node has no real id yet).
    let visibleNodes = null;
    let matchNodes = null; // Set<node>
    let matchRanges = null; // Map<node, {title:[[s,e],...], url:[[s,e],...]}> — regex only
    let regexError = false;
    // Options-page setting — "recursive" (current folder + all subfolders)
    // or "folder" (current folder's direct children only, matching tabs
    // mode's own search scope exactly). Never reaches parent folders
    // either way.
    let searchScope = DEFAULT_BOOKMARKS_SEARCH_SCOPE;
    // Options-page setting — whether renderFolderPreview() prepends a
    // nested match's folder path. Default on.
    let showPreviewPath = true;
    let foldersOnlyPreviewBookmarks = true;
    // Recursive-scope search needs every descendant of the current folder
    // flattened into one array, built once per folder-entry and reused
    // across keystrokes (matching tabs mode's own bookmarksFlatCache for
    // its insert-family suggestion feature) rather than re-walking the
    // subtree on every keystroke. flatCacheFolder tracks which folder (by
    // object reference) the cache belongs to, so navigating to a different
    // folder invalidates it automatically. flatPathOf records each
    // flattened node's ancestor chain *relative to the current folder*
    // (i.e. the folders between the current folder, exclusive, and the
    // node's own real parent, inclusive) — used both for the breadcrumb
    // shown on a nested match and for correctly extending folderStack when
    // Enter/l descends into a matched folder several levels deep.
    let flatCache = null;
    let flatCacheFolder = null;
    let flatPathOf = new Map();

    // Where the cursor really was, right before / or ? was first pressed
    // (not overwritten by re-opening / to edit an already-committed query
    // — only captured on a genuinely fresh entry from real browsing, see
    // enterSearchMode()) — {folderStack: node[], node: node|null}.
    // Consumed by Escape/q's own jump-to-match logic below, which uses it
    // to record a bmNavHistory entry so o/O can step back to it (and
    // forward again) — see recordBmJump()/navigateBmHistory().
    let searchOriginPosition = null;
    // o/O history — an ordered list of real (non-search) positions the
    // Escape/q jump-to-match below has visited, with bmNavIndex pointing
    // at "where we currently are" in it. Unlike tabs mode's own o/O (a
    // flat log of tab activations, jumping the cursor within a fixed
    // list), each entry here has to carry its own folderStack too, since
    // stepping through this history can mean switching folders entirely,
    // not just moving the cursor.
    let bmNavHistory = [];
    let bmNavIndex = -1;

    gate.read(RELATIVE_NUMBERS_KEY).then((result) => {
      relativeNumbersEnabled = !!result[RELATIVE_NUMBERS_KEY];
      render();
    });
    gate.read(RELATIVE_NUMBER_COLOR_KEY).then((result) => {
      const color = result[RELATIVE_NUMBER_COLOR_KEY] || DEFAULT_RELATIVE_NUMBER_COLOR;
      container.style.setProperty("--vimscope-relative-number-color", color);
    });
    gate.read(SELECTION_COLOR_KEY).then((result) => {
      const color = result[SELECTION_COLOR_KEY] || DEFAULT_SELECTION_COLOR;
      container.style.setProperty("--vimscope-selection-color", color);
    });
    gate.read(WIDTH_PERCENT_KEY).then((result) => {
      const pct =
        Number.isFinite(result[WIDTH_PERCENT_KEY]) && result[WIDTH_PERCENT_KEY] > 0
          ? result[WIDTH_PERCENT_KEY]
          : DEFAULT_WIDTH_PERCENT;
      container.style.setProperty("--vimscope-picker-width", `${pct}vw`);
    });
    gate.read(HEIGHT_PERCENT_KEY).then((result) => {
      const pct =
        Number.isFinite(result[HEIGHT_PERCENT_KEY]) && result[HEIGHT_PERCENT_KEY] > 0
          ? result[HEIGHT_PERCENT_KEY]
          : DEFAULT_HEIGHT_PERCENT;
      container.style.setProperty("--vimscope-picker-height", `${pct}vh`);
    });
    const cleanupFontSizing = setUpFontSizing(container, gate, initial?.zoom);
    gate.read(SCROLLOFF_KEY).then((result) => {
      scrolloff =
        Number.isFinite(result[SCROLLOFF_KEY]) && result[SCROLLOFF_KEY] >= 0
          ? result[SCROLLOFF_KEY]
          : DEFAULT_SCROLLOFF;
      // Drawn already (Rows first): scrolled with the default, so again
      // with yours.
      if (!destroyed) scrollActiveIntoView();
    });
    gate.read(BOOKMARKS_SEARCH_SCOPE_KEY).then((result) => {
      searchScope = result[BOOKMARKS_SEARCH_SCOPE_KEY] || DEFAULT_BOOKMARKS_SEARCH_SCOPE;
    });
    gate.read(BOOKMARKS_REGEX_NARROW_KEY).then((result) => {
      regexNarrow = result[BOOKMARKS_REGEX_NARROW_KEY] === true;
    });
    gate.read(SHOW_PREVIEW_PATH_KEY).then((result) => {
      showPreviewPath = SHOW_PREVIEW_PATH_KEY in result ? !!result[SHOW_PREVIEW_PATH_KEY] : true;
    });
    gate.read(FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY).then((result) => {
      if (FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY in result) {
        foldersOnlyPreviewBookmarks = result[FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY] !== false;
        if (!destroyed) renderFolderPreview();
      }
    });
    gate.read(BULK_OPEN_CONFIRM_THRESHOLD_KEY).then((result) => {
      bulkOpenConfirmThreshold =
        Number.isFinite(result[BULK_OPEN_CONFIRM_THRESHOLD_KEY]) && result[BULK_OPEN_CONFIRM_THRESHOLD_KEY] > 0
          ? result[BULK_OPEN_CONFIRM_THRESHOLD_KEY]
          : DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD;
    });
    gate.read(BULK_DELETE_CONFIRM_THRESHOLD_KEY).then((result) => {
      bulkDeleteConfirmThreshold =
        Number.isFinite(result[BULK_DELETE_CONFIRM_THRESHOLD_KEY]) && result[BULK_DELETE_CONFIRM_THRESHOLD_KEY] > 0
          ? result[BULK_DELETE_CONFIRM_THRESHOLD_KEY]
          : DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD;
    });
    gate.read(OPEN_MODE_KEY).then((result) => {
      openMode = result[OPEN_MODE_KEY] || DEFAULT_OPEN_MODE;
    });
    gate.read(OPEN_MODE_FALLBACK_KEY).then((result) => {
      openModeFallback = result[OPEN_MODE_FALLBACK_KEY] || DEFAULT_OPEN_MODE_FALLBACK;
    });
    gate.read(OPEN_MODE_FALLBACK_THRESHOLD_KEY).then((result) => {
      openModeFallbackThreshold =
        Number.isFinite(result[OPEN_MODE_FALLBACK_THRESHOLD_KEY]) && result[OPEN_MODE_FALLBACK_THRESHOLD_KEY] > 0
          ? result[OPEN_MODE_FALLBACK_THRESHOLD_KEY]
          : DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD;
    });

    setHTML(
      container,
      `
      <div class="status">Vimscope — bookmarks — loading…</div>
      <div class="search-bar cmd-bar" style="display:none">
        <span class="search-prefix">:</span>
        <input class="search-input" type="text" autocomplete="off" spellcheck="false" />
      </div>
      <div class="bm-layout">
        <div class="bm-list"></div>
        <div class="bm-preview"></div>
      </div>
      <div class="bm-detail" style="display:flex;align-items:center;gap:10px"><div style="flex:1 1 auto;min-width:0"><div class="bm-detail-text"></div><div class="vimscope-delete-notice" role="status" hidden></div></div></div>
    `
    );
    donate = setUpDonate(keyTranslator, container.querySelector(".bm-detail"), undefined, gate);
    const statusEl = container.querySelector(".status");
    // Placement mode's banner (Ctrl+D, its bare page-key alternative, or
    // tabs mode's B in its "folderPicker" setting):
    // without it this mode looked exactly like a plain bookmarks open —
    // the only tell was the end of the one-line status, which gets
    // ellipsized at normal picker widths. Inline-styled rather than in overlay.js's/popup.html's own
    // stylesheets so both embedders get it from this one place. Text is
    // filled in by updateStatus(), since "." changes its hint.
    const placementBannerEl = bookmarkPage ? document.createElement("div") : null;
    if (placementBannerEl) {
      placementBannerEl.style.cssText =
        "flex: none; margin: 0 0 8px; padding: 6px 10px; border-radius: 4px; " +
        "background: #f9e2af; color: #1e1e2e; font-weight: bold; " +
        "overflow: hidden; text-overflow: ellipsis; white-space: nowrap;";
      statusEl.after(placementBannerEl);
    }
    const cmdBarEl = container.querySelector(".cmd-bar");
    const cmdPrefixEl = container.querySelector(".cmd-bar .search-prefix");
    const cmdInputEl = container.querySelector(".search-input");
    const listEl = container.querySelector(".bm-list");
    const stopKeepingCursorInView = keepCursorInViewOnResize(listEl, () => !destroyed && scrollActiveIntoView());
    const layoutEl = container.querySelector(".bm-layout");
    const previewEl = container.querySelector(".bm-preview");
    const detailEl = container.querySelector(".bm-detail-text");

    function currentFolder() {
      return folderStack[folderStack.length - 1];
    }

    // Every existing reader in this file already goes through
    // currentChildren() rather than currentFolder().children directly, so
    // substituting a search's own node list here is enough to make
    // rendering, virtualization, cursor movement, and favicon
    // loading all respect it for free, with zero changes to any of
    // them — see applySearch()/isViewFiltered() for the mutation-safety
    // implications of that substitution.
    //
    // The "." folder-only filter (bookmarkPage/hidePlacementBookmarks —
    // see their own declaration) is a second, independent substitution of
    // the exact same kind, deliberately skipped whenever a search is
    // active — searching is a deliberate act of looking for something
    // specific, so it shows whatever actually matches (bookmark or
    // folder) rather than also hiding non-folder results. Returns the
    // real array reference unchanged whenever filtering wouldn't actually
    // remove anything, same reasoning applySearch()'s own folder-scope-
    // regex case already relies on for isViewFiltered().
    // Whether the list is in a folders-only view right now — f, or the
    // placement-mode . filter (which steps aside during a search).
    function hidingBookmarks() {
      return foldersOnly || (bookmarkPage && hidePlacementBookmarks && !visibleNodes);
    }

    function currentChildren() {
      const base = visibleNodes || currentFolder()?.children || [];
      if (!hidingBookmarks()) return base;
      const memo = foldersOnlyMemo;
      if (memo.source !== base || memo.length !== base.length) {
        const folders = base.filter((n) => n.children);
        foldersOnlyMemo = { source: base, length: base.length, result: folders.length !== base.length ? folders : base };
      }
      return foldersOnlyMemo.result;
    }

    // F: whether the preview pane lists bookmarks while the list is
    // folders-only. Saved, so it's the options-page setting too.
    function toggleFoldersOnlyPreview() {
      foldersOnlyPreviewBookmarks = !foldersOnlyPreviewBookmarks;
      chrome.storage.local.set({ [FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY]: foldersOnlyPreviewBookmarks });
      render();
      setStatusOverride(
        foldersOnlyPreviewBookmarks
          ? `Folders-only preview now shows bookmarks too (${K("foldersOnlyPreview")} to show only folders)`
          : `Folders-only preview now shows only folders (${K("foldersOnlyPreview")} to show bookmarks too)`
      );
    }

    // f, or Ctrl+F while typing a search: flips foldersOnly, keeping the
    // cursor on the same row when it's still showing.
    function toggleFoldersOnly() {
      const prevNode = currentChildren()[cursor] ?? null;
      foldersOnly = !foldersOnly;
      const list = currentChildren();
      const idx = prevNode ? list.indexOf(prevNode) : -1;
      cursor = idx >= 0 ? idx : Math.min(cursor, Math.max(0, list.length - 1));
      render();
    }

    // True whenever an *active search* is narrowing/covering the list —
    // deliberately NOT true just because the "." folder-only filter is
    // hiding some rows (see isViewFiltered() below for the version that
    // also covers that). ascend()/h and o/O use this narrower check
    // specifically: "go up a level" (or step through bmNavHistory) is
    // perfectly coherent while bookmarks are merely hidden — you're still
    // looking at one well-defined real folder, same as always — it's only
    // an actual search (a flattened, possibly cross-folder result set)
    // that leaves "go up from *here*" without one obvious meaning. This
    // was itself a real bug, reported live: generalizing this function to
    // also cover the folder-only filter (for blockedBySearch()'s sake,
    // below) accidentally blocked plain h/o/O the moment a folder simply
    // *contained* any bookmarks at all — true of nearly every real folder,
    // so h stopped working almost everywhere in Ctrl+D's placement mode
    // specifically, its default-hidden filter being exactly what triggered
    // it.
    function isSearchNarrowing() {
      return visibleNodes !== null && visibleNodes !== currentFolder().children;
    }

    // True whenever currentChildren() is NOT the real, live children array
    // of currentFolder() for *any* reason — search narrowing (see
    // isSearchNarrowing() above) OR the "." folder-only filter actually
    // hiding something — i.e. splicing it (as deleteRange()/cutTargets()/
    // pasteBuffer()/enterNewFolderMode() do) wouldn't actually mutate the
    // real tree, or would mutate the wrong thing. Broader than
    // isSearchNarrowing() on purpose: this is only ever used to gate
    // actual edits, where both causes are equally unsafe, never
    // navigation, where only a real search is.
    function isViewFiltered() {
      return currentChildren() !== currentFolder().children;
    }

    // Folder links and tasks (see isLinkUrl()/isTask() at the top).
    // linkReturns: folders entered through a link — h out of one lands back
    // on the link rather than in the folder's real parent.
    let linkReturns = []; // { depth: its index in folderStack, link }
    // done() per node, cleared by render() and every title change.
    let doneCache = new Map();
    // The first open step of the task being shown (the "next" one).
    let taskNextNode = null;

    function isLink(node) {
      return !!(node && node.url && isLinkUrl(node.url));
    }

    function linkPathOf(node) {
      return isLink(node) ? resolveLinkPath(folderStack[0], parseLinkUrl(node.url)) : null;
    }

    function linkTargetOf(node) {
      const path = linkPathOf(node);
      return path ? path[path.length - 1] : null;
    }

    function done(node) {
      if (!doneCache.has(node)) doneCache.set(node, isDone(node, linkTargetOf));
      return doneCache.get(node);
    }

    function pathLabelOf(path) {
      return path
        .slice(1)
        .map((n) => n.title || "Bookmarks")
        .join(" / ");
    }

    function titleWithoutBox(node) {
      return stripCheckbox(node.title || "") || node.url || "(untitled)";
    }

    // A task row's own summary: "task 2/5 · next: …", or what it's waiting
    // on when its next step is another task.
    function taskSummary(task) {
      const steps = task.children;
      const n = steps.filter(done).length;
      if (done(task)) return `task · done${steps.length ? ` ${n}/${steps.length}` : ""}`;
      if (!steps.length) return "task · no steps yet";
      let text = `task ${n}/${steps.length}`;
      const next = steps.find((step) => !done(step));
      if (next) {
        const target = isLink(next) ? linkTargetOf(next) : null;
        text += target && isTask(target) ? ` · waiting on ${titleWithoutBox(target)}` : ` · next: ${titleWithoutBox(next)}`;
      }
      return text;
    }

    // Title edits (T, c): staged like every other edit (:w saves them),
    // undoable. changes: [{ node, title }].
    function stageTitles(changes) {
      if (!changes.length) return;
      pushUndoSnapshot([], changes.map((c) => c.node));
      for (const { node, title } of changes) node.title = title;
      doneCache = new Map();
      render();
    }

    // T: a folder becomes a task (its title gets "☐ "), or stops being one.
    function toggleTask() {
      if (atRootLevel()) {
        setStatusOverride("The top-level folders can't be renamed, so they can't be tasks");
        return;
      }
      const folders = getActionTargets().filter((n) => n.children);
      if (!folders.length) {
        setStatusOverride(`${K("toggleTask")} makes a folder a task — this isn't a folder`);
        return;
      }
      const makeTasks = folders.some((n) => !isTask(n));
      stageTitles(
        folders.map((node) => ({
          node,
          title: makeTasks ? (isTask(node) ? node.title : TASK_OPEN + (node.title || "")) : stripCheckbox(node.title || "")
        }))
      );
      setStatusOverride(
        makeTasks
          ? `${folders.length === 1 ? "Now a task" : `${folders.length} tasks`} — ${K("toggleDone")} ticks steps off inside it (:w saves)`
          : `${folders.length === 1 ? "No longer a task" : `${folders.length} folders are no longer tasks`} (:w saves)`
      );
    }

    // c: ticks the step (or a task) off, or back on. A task done because
    // every step is stays done until a step is unticked.
    function toggleDone() {
      const inTask = !visibleNodes && isTask(currentFolder());
      const targets = getActionTargets().filter((n) => inTask || isTask(n));
      if (!targets.length) {
        setStatusOverride(`${K("toggleDone")} ticks things off inside a task — ${K("toggleTask")} makes a folder one`);
        return;
      }
      if (atRootLevel()) return;
      const tick = targets.some((n) => !done(n));
      const changes = [];
      for (const node of targets) {
        const bare = stripCheckbox(node.title || "");
        if (tick) {
          if (!done(node)) changes.push({ node, title: TASK_DONE + bare });
        } else if (tickedByHand(node)) {
          changes.push({ node, title: isTask(node) ? TASK_OPEN + bare : bare });
        }
      }
      if (!changes.length) {
        setStatusOverride("Done because everything in it is — untick a step inside to reopen it");
        return;
      }
      stageTitles(changes);
      const stillDone = !tick && targets.some((n) => done(n));
      setStatusOverride(
        `${tick ? "Ticked off" : "Unticked"} ${changes.length === 1 ? titleWithoutBox(changes[0].node) : `${changes.length} items`}${
          stillDone ? " — still done: everything in it is" : ""
        } (:w saves)`
      );
    }

    // L: links to the yanked (or cut) folders, pasted after the cursor.
    function pasteLinks() {
      const root = folderStack[0];
      const folders = buffer ? buffer.nodes.filter((n) => n.children) : [];
      if (!folders.length) {
        setStatusOverride(`${K("pasteLink")} pastes a link to a folder: yank the folder first (${K("yank")}${K("yank")}), then ${K("pasteLink")} here`);
        return;
      }
      const paths = folders.map((f) => (f.id ? findPathById(root, f.id) : null));
      if (paths.some((p) => !p)) {
        setStatusOverride("Save (:w) first — a folder that isn't saved yet can't be linked to");
        return;
      }
      if (blockedBySearch()) return;
      if (atRootLevel()) {
        setStatusOverride("Can't add items at the top level — only Bookmarks Bar/Other Bookmarks/Mobile Bookmarks can live here");
        return;
      }
      visualModeActive = false;
      pushUndoSnapshot([currentFolder()]);
      const links = paths.map((path) => ({
        title: stripCheckbox(path[path.length - 1].title || ""),
        url: makeLinkUrl(path),
        __pendingCreate: true,
        __tempId: "pending:" + ++pendingTempCounter
      }));
      const children = currentChildren();
      const insertIndex = children.length ? Math.min(cursor + 1, children.length) : 0;
      children.splice(insertIndex, 0, ...links);
      cursor = insertIndex;
      render();
      setStatusOverride(
        `${links.length === 1 ? `Link to ${pathLabelOf(paths[0])}` : `${links.length} links`} pasted — ${K("descend")} goes in, ${K("ascend")} comes back here (:w saves)`
      );
    }

    // l on a link: into the folder it points at, remembering the link.
    // Returns false when it isn't one.
    function descendLink(node) {
      if (!isLink(node)) return false;
      const path = linkPathOf(node);
      if (!path) {
        const link = parseLinkUrl(node.url);
        setStatusOverride(`That link's folder isn't there any more (${link && link.path.length ? link.path.join(" / ") : "unknown"})`);
        return true;
      }
      visualModeActive = false;
      const before = visibleNodes ? flatPathOf.get(node) || [] : [];
      if (visibleNodes) clearSearch();
      folderStack.push(...before, path[path.length - 1]);
      linkReturns = linkReturns.filter((r) => r.depth < folderStack.length - 1);
      linkReturns.push({ depth: folderStack.length - 1, link: node });
      cursor = 0;
      render();
      return true;
    }

    // Shared guard for every mutation entry point below — returns true (and
    // explains why via the status line) if the action was blocked.
    // Selecting (Space, V, Ctrl-a) doesn't change the tree, so a search
    // doesn't block it — select matches, yy them, then paste them anywhere.
    // Only a filter that hides rows outside a search still blocks it.
    function blockedForSelecting() {
      if (visibleNodes !== null) return false;
      return blockedBySearch();
    }

    function blockedBySearch() {
      if (!isViewFiltered()) return false;
      setStatusOverride(
        foldersOnly
          ? `Can't edit while bookmarks are hidden — press ${K("foldersOnly")} to show them first`
          : bookmarkPage && hidePlacementBookmarks && !visibleNodes
          ? `Can't edit while non-folder items are hidden — press ${K("togglePlacementBookmarks")} to show them first`
          : "Can't edit while a search is narrowing/covering the list — clear it first (Escape)"
      );
      return true;
    }

    // Flattens every descendant of the current folder (both bookmarks and
    // folders, at any depth) into one array, for "recursive" scope search —
    // built once per folder-entry and reused across keystrokes (same "fetch
    // once, filter locally" reasoning as tabs-mode's own bookmarksFlatCache
    // for its insert-family suggestion feature), invalidated automatically
    // whenever the current folder changes (compared by object reference,
    // not id — a folder reached via a staged/pending path has no real id
    // yet either). flatPathOf is populated alongside it — see its own
    // declaration above for exactly what it records.
    function ensureFlatCache() {
      const folder = currentFolder();
      if (flatCacheFolder === folder && flatCache) return flatCache;
      flatCacheFolder = folder;
      flatCache = [];
      flatPathOf = new Map();
      function walk(node, path) {
        for (const child of node.children || []) {
          flatCache.push(child);
          flatPathOf.set(child, path);
          if (child.children) walk(child, [...path, child]);
        }
      }
      walk(folder, []);
      return flatCache;
    }

    // Ported from tabs mode's own applySearch(), adapted to the tree: the
    // "base scope" is either the current folder's direct children (scope
    // "folder") or the whole flattened subtree (scope "recursive",
    // options-page setting) — regex search shows that whole scope
    // unnarrowed (matches just marked, exactly like tabs mode's own ? never
    // narrows the tab list), fuzzy narrows it down to matches sorted
    // best-first. The scope "folder" + kind "regex" combination is the one
    // case where visibleNodes ends up being the *exact same array
    // reference* as currentFolder().children (baseNodes here, unmodified)
    // rather than a newly-built one — see isSearchNarrowing(), which is
    // what keeps editing fully functional in that specific combination.
    // . after a committed search: keep only the first row for each URL.
    // dupesHidden is how many rows that hid, or null while it's off.
    let hideDuplicates = false;
    // > regex search: mark matches in the full list (false, the default) or
    // show only the matches (true). Default from the options page; R flips
    // it for this picker.
    let regexNarrow = false;
    const showRegexHint = regexHintTimer(() => {
      if (!destroyed) updateStatus();
    });
    let dupesHidden = null;

    function applySearch(query, kind) {
      applySearchRaw(query, kind);
      dupesHidden = null;
      if (!hideDuplicates || !visibleNodes) return;
      const seen = new Set();
      const kept = visibleNodes.filter((node) => {
        if (!node.url) return true;
        if (seen.has(node.url)) return false;
        seen.add(node.url);
        return true;
      });
      dupesHidden = visibleNodes.length - kept.length;
      if (matchNodes) {
        const keptSet = new Set(kept);
        matchNodes = new Set([...matchNodes].filter((n) => keptSet.has(n)));
      }
      visibleNodes = kept;
    }

    function applySearchRaw(query, kind) {
      regexError = false;
      matchRanges = null;
      if (!query) {
        visibleNodes = null;
        matchNodes = null;
        return;
      }
      const baseNodes = searchScope === "recursive" ? ensureFlatCache() : currentFolder()?.children || [];

      if (kind === "regex") {
        visibleNodes = baseNodes;
        const testRe = compileRegex(query, "i");
        if (!testRe) {
          regexError = true;
          matchNodes = new Set();
          return;
        }
        matchNodes = new Set();
        matchRanges = new Map();
        for (const node of baseNodes) {
          const title = node.title || "";
          const url = node.url || "";
          if (!testRe.test(`${title} ${url}`)) continue;
          matchNodes.add(node);
          matchRanges.set(node, {
            title: findMatchRanges(compileRegex(query, "gi"), title),
            url: findMatchRanges(compileRegex(query, "gi"), url)
          });
        }
        if (regexNarrow) visibleNodes = baseNodes.filter((n) => matchNodes.has(n));
        return;
      }

      const scored = [];
      for (const node of baseNodes) {
        const score = fuzzyScore(query, `${node.title || ""} ${node.url || ""}`);
        if (score !== null) scored.push({ node, score });
      }
      scored.sort((a, b) => b.score - a.score);
      visibleNodes = scored.map((s) => s.node);
      matchNodes = new Set(visibleNodes);
    }

    // Fully exits search state, reverting currentChildren() back to the
    // current folder's real children — called on Escape (see handleKey)
    // and after Enter/l descends into a matched folder.
    function clearSearch() {
      committedQuery = "";
      committedKind = "fuzzy";
      hideDuplicates = false;
      dupesHidden = null;
      visibleNodes = null;
      matchNodes = null;
      matchRanges = null;
      regexError = false;
    }

    // Used right after committing a regex (?) search — jump to the nearest
    // match starting from (and including) the current cursor position,
    // mirroring vim's own /pattern<Enter> and tabs-mode's identical
    // function.
    function jumpToNearestMatch() {
      const children = currentChildren();
      if (!children.length || !matchNodes || matchNodes.size === 0) return;
      const prev = cursor;
      if (children[cursor] && matchNodes.has(children[cursor])) {
        render();
        return;
      }
      for (let i = 1; i <= children.length; i++) {
        const idx = (cursor + i) % children.length;
        if (matchNodes.has(children[idx])) {
          cursor = idx;
          break;
        }
      }
      afterCursorMove(prev);
    }

    // n/N — cycles the cursor among matchNodes specifically (skipping
    // non-matching rows), with wraparound, same as tabs mode's own
    // cycleMatch(). Falls back to plain wraparound-cycle-everything when no
    // filter is active.
    function cycleMatch(direction) {
      const children = currentChildren();
      if (!children.length) return;
      const n = children.length;
      const prev = cursor;
      if (matchNodes && matchNodes.size > 0) {
        for (let i = 1; i <= n; i++) {
          const idx = (((cursor + direction * i) % n) + n) % n;
          if (matchNodes.has(children[idx])) {
            cursor = idx;
            afterCursorMove(prev);
            return;
          }
        }
        return;
      }
      cursor = ((cursor + direction) % n + n) % n;
      afterCursorMove(prev);
    }

    // True while viewing the synthetic tree root itself — the very first
    // screen bookmarks mode opens to, whose "rows" are Chrome's fixed
    // top-level containers (Bookmarks Bar, Other Bookmarks, and usually
    // Mobile Bookmarks). These render identically to any other folder row
    // (same renderRow(), same folder icon/marker), so there's no visual cue
    // that they're actually special — but chrome.bookmarks flatly rejects
    // adding, removing, or moving anything as a direct child of the real
    // root ("0"), and rejects removing/moving the permanent containers
    // themselves. Staging such an edit anyway used to "work" (the local
    // shadow tree has no concept of this restriction) right up until :w,
    // where it silently failed with an error only visible in the console.
    // Gating dd/x/D/p/P on this instead of letting the diff/save step
    // discover the failure means the picker can explain why, immediately,
    // instead of reporting a mysterious save error later. yy stays
    // unrestricted — yanking a permanent folder is harmless (still useful
    // for copying its bookmark URLs to the clipboard) as long as the
    // resulting paste never targets the root level itself, which this
    // same guard also covers on the paste side.
    function atRootLevel() {
      return folderStack.length === 1;
    }

    // Eager — used only by the preview pane's folder-children rows, already
    // capped at FOLDER_PREVIEW_MAX_ITEMS rows, small enough that loading all
    // of it immediately is fine.
    function iconHtml(node) {
      if (!node.url) return `<span class="bm-icon bm-folder-icon">▸</span>`;
      if (isLink(node)) return `<span class="bm-icon bm-folder-icon bm-link-icon">↪</span>`;
      return `<img class="bm-icon favicon" src="${escapeHtml(faviconUrlFor(node.url))}" />`;
    }

    // Deferred — used by the main list. Ships with a blank placeholder src
    // and the real URL parked in data-favicon-src; loadFaviconsInViewport()
    // (see below) decides when each row's real icon actually loads. Tried
    // the browser's native loading="lazy" first, but it behaved unreliably
    // in this content-script-overlay/Shadow DOM context (favicons
    // intermittently never loading at all); also tried a self-managed
    // IntersectionObserver, but observing hundreds of rows added continuous
    // browser-side bookkeeping that visibly competed with keydown handling
    // during fast navigation. What's here now is simpler than either: a
    // direct, bounded viewport check run only when the cursor actually
    // moves (or a render happens).
    function iconHtmlLazy(node) {
      if (!node.url) return `<span class="bm-icon bm-folder-icon">▸</span>`;
      if (isLink(node)) return `<span class="bm-icon bm-folder-icon bm-link-icon">↪</span>`;
      return `<img class="bm-icon favicon" src="${FAVICON_BLANK}" data-favicon-src="${escapeHtml(
        faviconUrlFor(node.url)
      )}" />`;
    }

    function renderRow(node, index) {
      const classes = ["row"];
      if (index === cursor) classes.push("active");
      if (selectedNodes.has(node)) classes.push("selected");
      if (flashingNodes.has(node)) classes.push("flash");
      // Reflects whichever kind is CURRENTLY active while typing (cmdMode
      // "search"), otherwise the committed one — same reasoning as tabs
      // mode's own regexActive (using committedKind alone missed live
      // typing's own highlighting the first time a regex search ever ran).
      const regexActive = (cmdMode === "search" ? searchKind : committedKind) === "regex";
      const isMatch = regexActive && matchNodes && matchNodes.has(node);
      if (isMatch) classes.push("match");
      // Left blank at render time, not computed here for every row — an
      // off-screen row's relative number is never useful until it's
      // actually visible, so computing Math.abs(index-cursor) and building
      // that span's text for all ~700 rows up front (most of which will
      // never be seen) was pure waste on every single render(). Filled in
      // immediately after by updateRelativeNumbers(), which is already
      // viewport-bounded — see render()'s tail.
      const relativeHtml = relativeNumbersEnabled ? `<span class="rownum relative"></span>` : "";
      const ranges = isMatch && matchRanges ? matchRanges.get(node) : null;
      // Inside a task every row gets a checkbox; a task gets one anywhere.
      // (Not on a highlighted search match: its ranges index the raw title.)
      const boxed = !ranges && ((!visibleNodes && isTask(currentFolder())) || isTask(node));
      const isDoneRow = boxed && done(node);
      if (isDoneRow) classes.push("done");
      const titleText = boxed ? titleWithoutBox(node) : node.title || node.url || "(untitled)";
      const titleHtml = ranges
        ? highlightRanges(titleText, node.title ? ranges.title : ranges.url)
        : escapeHtml(titleText);
      const checkHtml = boxed ? `<span class="bm-check">${isDoneRow ? "☑" : "☐"}</span>` : "";
      // Only ever populated for a node discovered via the recursive-scope
      // flatten (see ensureFlatCache()) — undefined/empty for every direct
      // child in normal, non-search browsing, so this never shows up
      // outside of an active search. Combined with the item-count marker
      // (rather than a second, separate marker span) matching this file's
      // own convention elsewhere of joining multiple marker texts with " · ".
      const path = visibleNodes ? flatPathOf.get(node) : null;
      const markers = [];
      if (path && path.length) markers.push(path.map((f) => f.title || "Bookmarks").join(" / "));
      if (node === taskNextNode) markers.push("next");
      if (isTask(node)) markers.push(taskSummary(node));
      else if (node.children) markers.push(`${node.children.length} item${node.children.length === 1 ? "" : "s"}`);
      if (isLink(node)) {
        const target = linkPathOf(node);
        const last = target && target[target.length - 1];
        // Short — just the folder's name (and a task's progress): the full
        // path is in the bottom strip and the preview.
        let what = "→ folder not found";
        if (last && isTask(last)) {
          const n = last.children.filter(done).length;
          what = `→ ${titleWithoutBox(last)} ${done(last) ? "✓" : `${n}/${last.children.length}`}`;
        } else if (last) {
          what = `→ ${titleWithoutBox(last)} · ${last.children.length} item${last.children.length === 1 ? "" : "s"}`;
        }
        markers.push(what);
      }
      const markerHtml = markers.length ? `<span class="marker">${escapeHtml(markers.join(" · "))}</span>` : "";
      const mark = !node.children && tutorMarkFor(node.url, 0, false);
      if (mark) classes.push("tutor-mark", "tutor-" + mark.kind);
      return `<div class="${classes.join(
        " "
      )}" data-index="${index}">${relativeHtml}<span class="rownum">${index + 1}</span>${iconHtmlLazy(
        node
      )}${checkHtml}${mark ? tutorMarkTag(mark) : ""}<span class="bm-item-title">${titleHtml}</span>${markerHtml}</div>`;
    }

    // Small, non-interactive strip at the bottom, one line each for the
    // cursor row's title and url, truncated with an ellipsis rather than
    // wrapped if either doesn't fit — an at-a-glance companion to the
    // right-hand preview pane, which shows the same info but can be a
    // whole level of navigation away visually.
    function renderDetail() {
      const node = currentChildren()[cursor];
      if (!node) {
        setHTML(detailEl, `<div class="bm-detail-title">—</div>`);
        return;
      }
      const titleHtml = `<div class="bm-detail-title">${escapeHtml(node.title || "(untitled)")}</div>`;
      const linkPath = isLink(node) ? linkPathOf(node) : null;
      const subtitle = isLink(node)
        ? escapeHtml(linkPath ? `Link to ${pathLabelOf(linkPath)}` : "Link to a folder that isn't there any more")
        : node.url
        ? escapeHtml(node.url)
        : isTask(node)
        ? escapeHtml(taskSummary(node))
        : `${node.children ? node.children.length : 0} item${node.children && node.children.length === 1 ? "" : "s"}`;
      setHTML(detailEl, `${titleHtml}<div class="bm-detail-url">${subtitle}</div>`);
    }

    // Right-hand pane — for a folder row, shows its own children one level
    // down, live as the cursor moves; for a bookmark row, shows its url
    // (renderDetail() above shows the same url too, wrapped instead of
    // truncated, so a long one is still readable in full even though this
    // pane itself still truncates single-line). During an active search
    // (/ or ?), also shows which folder the cursor row actually lives in
    // (added 2026-09-03, at request) — a nested match found via
    // recursive-scope search isn't a child of whatever folder was open
    // when the search started, so "here's its url" alone doesn't say
    // where it actually is.
    function renderFolderPreview() {
      const row = currentChildren()[cursor];
      // A link previews the folder it points at.
      const linkPath = isLink(row) ? linkPathOf(row) : null;
      const node = linkPath ? linkPath[linkPath.length - 1] : row;
      if (isLink(row) && !linkPath) {
        setHTML(previewEl, `<div class="empty">Link to a folder that isn't there any more</div>`);
        return;
      }
      if (!node) {
        setHTML(previewEl, `<div class="empty">—</div>`);
        return;
      }
      // Only ever populated for a node discovered via the recursive-scope
      // search flatten (see ensureFlatCache()) — undefined/empty during
      // normal, non-search browsing (nothing ambiguous about "where this
      // is" then — it's a direct child of the folder already open) and
      // for a match that already is a direct child of the current folder.
      // Same source/format as each row's own inline marker (renderRow()),
      // which has no equivalent options-page gate — this only toggles the
      // preview-pane copy, per request.
      const path = showPreviewPath && visibleNodes ? flatPathOf.get(node) : null;
      const pathHtml =
        (path && path.length
          ? `<div class="bm-preview-path">${escapeHtml(path.map((f) => f.title || "Bookmarks").join(" / "))}</div>`
          : "") + (linkPath ? `<div class="bm-preview-path">→ ${escapeHtml(pathLabelOf(linkPath))}</div>` : "");
      if (!node.children) {
        setHTML(previewEl, `${pathHtml}<div class="empty">${escapeHtml(node.url || "")}</div>`);
        return;
      }
      if (!node.children.length) {
        setHTML(previewEl, `${pathHtml}<div class="empty">Empty folder</div>`);
        return;
      }
      // F / the options page: while the list is folders-only, the preview
      // can be too.
      const previewChildren =
        hidingBookmarks() && !foldersOnlyPreviewBookmarks ? node.children.filter((n) => n.children) : node.children;
      if (!previewChildren.length) {
        const hidden = node.children.length;
        setHTML(
          previewEl,
          `${pathHtml}<div class="empty">No subfolders (${hidden} bookmark${hidden === 1 ? "" : "s"} hidden — ${escapeHtml(K("foldersOnlyPreview"))} shows them)</div>`
        );
        return;
      }
      const shown = previewChildren.slice(0, FOLDER_PREVIEW_MAX_ITEMS);
      const remaining = previewChildren.length - shown.length;
      const boxedPreview = isTask(node);
      const rowsHtml = shown
        .map((child) => {
          const childDone = boxedPreview && done(child);
          return `<div class="row preview-row${childDone ? " done" : ""}">${iconHtml(child)}${
            boxedPreview ? `<span class="bm-check">${childDone ? "☑" : "☐"}</span>` : ""
          }<span class="bm-item-title">${escapeHtml(
            boxedPreview ? titleWithoutBox(child) : child.title || child.url || "(untitled)"
          )}</span></div>`;
        })
        .join("");
      const moreHtml = remaining > 0 ? `<div class="empty preview-more">… and ${remaining} more</div>` : "";
      setHTML(previewEl, pathHtml + rowsHtml + moreHtml);
    }

    // Search matches actually on screen — matchNodes can still hold
    // bookmarks the f filter is hiding.
    function matchCount(children) {
      if (!matchNodes) return children.length;
      if (!foldersOnly) return matchNodes.size;
      return children.reduce((n, node) => n + (matchNodes.has(node) ? 1 : 0), 0);
    }

    function updateStatus() {
      if (statusOverride) {
        statusEl.textContent = statusOverride;
        paintVisualIndicator(statusEl, layoutEl, visualModeActive, { foldersOnly: hidingBookmarks(), dupesHidden, dupesKey: K("togglePlacementBookmarks") });
        return;
      }
      const children = currentChildren();
      const pathLabel = folderStack.map((f) => f.title || "Bookmarks").join(" / ");
      const bufferLabel = buffer
        ? ` — buffer: ${buffer.kind} (${
            buffer.nodes.length === 1
              ? buffer.nodes[0].title || buffer.nodes[0].url || ""
              : `${buffer.nodes.length} items`
          })`
        : "";
      // Counts only this folder's selected children, not selectedNodes.size
      // globally — matches exactly what dd/x/yy would act on right now if
      // pressed, since a selection made elsewhere is inert here (see
      // getActionTargets()).
      const selectedHere = children.reduce((n, child) => n + (selectedNodes.has(child) ? 1 : 0), 0);
      const selectionLabel = selectedHere > 0 ? ` — ${selectedHere} selected` : "";
      // Mirrors tabs mode's own filterLabel exactly: live-typing state
      // (cmdMode "search") takes priority over the committed one, so
      // typing shows its own match count immediately rather than a stale
      // count left over from a previous committed search.
      let filterLabel = "";
      if (cmdMode === "search") {
        if (searchKind === "regex" && regexError) {
          filterLabel = " — invalid regex";
        } else {
          const n = matchCount(children);
          filterLabel = ` — ${n} match${n === 1 ? "" : "es"}`;
        }
      } else if (committedQuery) {
        const prefix = searchKeyLabel(keyTranslator, committedKind);
        const n = matchCount(children);
        filterLabel = ` — filter ${prefix}${committedQuery} (${n} match${n === 1 ? "" : "es"})`;
      }
      const regexOn = (cmdMode === "search" ? searchKind : committedQuery ? committedKind : null) === "regex";
      if (showRegexHint(regexOn ? String(regexNarrow) : null)) {
        filterLabel += regexNarrow ? ` — only matches shown (${K("toggleRegexNarrow")} shows all)` : ` — ${K("toggleRegexNarrow")} shows only matches`;
      }
      // Ctrl+D placement mode (see its own declarations above) — replaces
      // the usual "N items" framing with what's actually happening here:
      // choosing a folder for a not-yet-real bookmark, not just browsing.
      if (placementBannerEl) {
        placementBannerEl.textContent = `${
          placingFolder
            ? `Bookmark ${placementPages.length} tabs into a new folder`
            : `Bookmark "${pendingPlacementNode.title}"`
        } — Enter on a folder to place ${placingFolder ? "them" : "it"} · ${
          hidePlacementBookmarks ? ". shows bookmarks" : ". hides bookmarks"
        } · Esc cancels`;
      }
      statusEl.textContent = `Vimscope — ${bookmarkPage ? "choose a folder" : "bookmarks"} — ${pathLabel} — ${
        children.length
      } ${hidingBookmarks() ? "folder" : "item"}${children.length === 1 ? "" : "s"}${filterLabel}${selectionLabel}${bufferLabel}`;
      paintVisualIndicator(statusEl, layoutEl, visualModeActive, { foldersOnly: hidingBookmarks(), dupesHidden, dupesKey: K("togglePlacementBookmarks") });
    }

    // Shows a message in place of the normal path/count status line until
    // the next thing that would naturally replace it (any render()/
    // updateCursor() call — i.e. essentially any subsequent action).
    function setStatusOverride(message) {
      statusOverride = message;
      updateStatus();
    }

    function clearStatusOverride() {
      statusOverride = null;
    }

    function scrollActiveIntoView() {
      const el = rowEls[cursor];
      if (!el) return;
      // Skips straight to scrollIntoView when scrolloff is off (the
      // default) without ever calling measureOffsetTop() — that forces a
      // synchronous layout read, no reason to pay for it on every single
      // cursor move when the result would just be discarded anyway.
      if (scrolloff <= 0) {
        el.scrollIntoView({ block: "nearest" });
        return;
      }
      const rowH = cachedRowHeight || el.offsetHeight;
      const newScrollTop = computeScrolloffScrollTop(
        measureOffsetTop(el, listEl),
        el.offsetHeight,
        listEl.scrollHeight,
        listEl.clientHeight,
        scrolloff,
        listEl.scrollTop,
        rowH
      );
      if (newScrollTop === null) el.scrollIntoView({ block: "nearest" });
      else listEl.scrollTop = newScrollTop;
    }

    // Full rebuild of the current window — called whenever the underlying
    // children actually change (folder navigation, initial load) or the
    // cursor moves outside the currently-rendered window. Never called on
    // every keystroke; see updateCursor() for the fast path used instead
    // when the cursor stays within the window. Builds DOM only
    // for [windowStart, windowEnd], a bounded window centered on the
    // cursor, instead of every row in the folder. Two spacer <div>s (real
    // elements with an inline pixel height) stand in for the rows above and
    // below the window, so the scrollbar and scroll position behave exactly
    // as if the whole folder were rendered — listEl.scrollTop is real and
    // accurate, computeViewportRange() below needs no changes at all.
    // windowStart/windowEnd always span the entire folder when it's at or
    // under VIRTUALIZE_THRESHOLD, so small/medium folders behave exactly as
    // before (every row real, spacers both zero height).
    function render() {
      const children = currentChildren();
      const n = children.length;
      doneCache = new Map();
      taskNextNode = !visibleNodes && isTask(currentFolder()) ? children.find((c) => !done(c)) || null : null;
      if (!n) {
        setHTML(listEl, `<div class="empty">Empty folder</div>`);
        rowEls = [];
        relativeSpanEls = [];
        faviconImgEls = [];
        windowStart = 0;
        windowEnd = -1;
      } else {
        windowStart = n <= VIRTUALIZE_THRESHOLD ? 0 : Math.max(0, cursor - WINDOW_MARGIN);
        windowEnd = n <= VIRTUALIZE_THRESHOLD ? n - 1 : Math.min(n - 1, cursor + WINDOW_MARGIN);

        const rowH = cachedRowHeight || FALLBACK_ROW_HEIGHT;
        const topSpacerPx = windowStart * rowH;
        const bottomSpacerPx = (n - 1 - windowEnd) * rowH;

        let html = `<div class="bm-list-spacer" style="height:${topSpacerPx}px"></div>`;
        for (let i = windowStart; i <= windowEnd; i++) html += renderRow(children[i], i);
        html += `<div class="bm-list-spacer" style="height:${bottomSpacerPx}px"></div>`;
        setHTML(listEl, html);

        // listEl's direct children are [topSpacer, row(windowStart), ...,
        // row(windowEnd), bottomSpacer] — a fixed +1 offset for the leading
        // spacer, always present even when its height is 0.
        const domChildren = Array.from(listEl.children);
        rowEls = new Array(n);
        for (let i = windowStart; i <= windowEnd; i++) {
          rowEls[i] = domChildren[1 + (i - windowStart)];
        }
        relativeSpanEls = relativeNumbersEnabled ? new Array(n) : [];
        faviconImgEls = new Array(n);
        // Refine the estimate from a real, just-rendered row for next time
        // — only matters once, since every row shares the same CSS height.
        if (rowEls[windowStart]) cachedRowHeight = rowEls[windowStart].offsetHeight;
      }
      renderDetail();
      renderFolderPreview();
      updateStatus();
      scrollActiveIntoView();
      updateRelativeNumbers(); // fills in the blank spans left by renderRow(), viewport-bounded
      loadFaviconsInViewport();

      // A genuine folder change, or the child count changing within the
      // same folder (dd/x/paste/undo/redo), both restart the idle-fill
      // walk from the top — only a same-folder window rebuild with the
      // same count (cursor moved far enough to need a new window, nothing
      // actually added/removed) picks up the background fill where it
      // left off, since idleFillIndex is a plain array position and a
      // splice invalidates what it used to point at.
      const folderId = currentFolder()?.id ?? null;
      if (folderId !== idleFillFolderId || n !== idleFillChildrenLength) {
        idleFillFolderId = folderId;
        idleFillChildrenLength = n;
        idleFillIndex = 0;
      }
      scheduleIdleFill();
    }

    // If the cursor just moved outside the currently-rendered window,
    // How many rows of REAL rendered content scrolloff actually needs on
    // either side of the cursor to avoid ever showing blank spacer space
    // instead — capped the same way computeScrolloffScrollTop()'s own
    // centering fallback is (a scrolloff bigger than the viewport can't
    // need more real margin than roughly half the viewport anyway, however
    // large the setting itself is). +1 for a little headroom. 0 when
    // scrolloff is off, matching the original cursor-only check exactly.
    function requiredVisualMargin() {
      if (scrolloff <= 0) return 0;
      const rowH = cachedRowHeight || FALLBACK_ROW_HEIGHT;
      const viewportRows = Math.max(1, Math.round((listEl.clientHeight || 0) / rowH));
      return Math.min(scrolloff, Math.ceil(viewportRows / 2)) + 1;
    }

    // rebuild it (centered on the new cursor) and return true — callers
    // skip the updateCursor() fast path in that case, since render()
    // already did everything a rebuild needs (scroll, relative numbers,
    // favicons, preview, status). Returns false when the existing window
    // still covers the cursor, meaning the fast path applies as normal.
    //
    // Checking only "is the cursor itself inside the window" (the original
    // condition) isn't enough once scrolloff is active: scrolloff/centering
    // wants real rendered rows some distance *around* the cursor too, not
    // just the cursor's own row. If the cursor is still technically inside
    // the window but close enough to its edge that scrolloff's margin would
    // reach past it, the rows needed for that margin don't exist yet
    // (that's blank spacer space, not real DOM) — visible on a large,
    // virtualized folder as the "N rows above" count shrinking as you
    // approach the edge, then the area going fully blank, until the cursor
    // itself finally crosses the boundary and a rebuild snaps everything
    // back. requiredVisualMargin() (0 when scrolloff is off) closes that
    // gap by triggering the same rebuild slightly earlier — before
    // scrolloff ever needs to show a row that isn't real yet — while
    // skipping the check entirely at the true start/end of the folder
    // (windowStart === 0 / windowEnd === n - 1), where there's nothing
    // further to reveal regardless of margin, and re-rebuilding there on
    // every keystroke would just be wasted work.
    function ensureCursorInWindow() {
      const margin = requiredVisualMargin();
      const n = currentChildren().length;
      const needsEarlierTop = windowStart > 0 && cursor - margin < windowStart;
      const needsEarlierBottom = windowEnd < n - 1 && cursor + margin > windowEnd;
      if (cursor < windowStart || cursor > windowEnd || needsEarlierTop || needsEarlierBottom) {
        render();
        return true;
      }
      return false;
    }

    // Lazily resolves and caches a row's relative-number span on first
    // request, instead of every row being queried up front at render time.
    function getRelativeSpan(i) {
      if (relativeSpanEls[i] === undefined) {
        relativeSpanEls[i] = rowEls[i]?.querySelector(".rownum.relative") || null;
      }
      return relativeSpanEls[i];
    }

    // Same lazy-cache pattern as getRelativeSpan, for a row's favicon <img>.
    function getFaviconImg(i) {
      if (faviconImgEls[i] === undefined) {
        faviconImgEls[i] = rowEls[i]?.querySelector(".favicon[data-favicon-src]") || null;
      }
      return faviconImgEls[i];
    }

    // Marks an <img> "loaded" only once the browser actually confirms it
    // (a real `load` event), not the instant `src` is assigned — assigning
    // `src` and having it actually resolve to a painted image turned out
    // not to be the same thing often enough to matter here: a row deleted
    // or selected/deselected in quick succession (dd/x/Space, especially
    // spammed rapidly) tears down and recreates every row's <img> in the
    // window on every single render(), and occasionally one of those fresh
    // elements' requests would silently never resolve, leaving a blank 1x1
    // placeholder behind that nothing ever retried — since the old
    // fire-and-forget version stamped dataset.loaded="1" unconditionally
    // right after the assignment, no future loadFaviconsInViewport()/
    // updateCursor() pass ever tried again for that element, and the only
    // way to actually get a fresh element (and thus a fresh attempt) was
    // leaving and re-entering the folder. Now a stalled or failed request
    // (`error`) clears the in-flight marker instead of leaving it stuck,
    // so the very next viewport check retries it — no folder round-trip
    // needed. dataset.loading guards against re-issuing the request while
    // one's already genuinely in flight for this element.
    function loadFavicon(img) {
      if (!img || img.dataset.loaded || img.dataset.loading) return;
      const src = img.dataset.faviconSrc;
      if (!src) return;
      img.dataset.loading = "1";
      img.addEventListener(
        "load",
        () => {
          img.dataset.loaded = "1";
          delete img.dataset.loading;
        },
        { once: true }
      );
      img.addEventListener(
        "error",
        () => {
          delete img.dataset.loading;
        },
        { once: true }
      );
      img.src = src;
    }

    // Computes the row-index range currently within the scroll viewport
    // (plus a buffer for smoothness) — shared by relative-number updates
    // and favicon loading, since both only ever care about what's
    // currently visible-ish. Returns null if there's nothing to compute
    // against yet.
    //
    // Anchored on rowEls[windowStart]'s REAL measured position (via
    // measureOffsetTop(), the same helper computeScrolloffScrollTop()'s own
    // fix already uses), not an assumed windowStart * rowH — see that
    // function's own comment for the general problem: an estimated rowH
    // multiplied out across hundreds of rows (windowStart is easily in the
    // hundreds, once virtualized) compounds any sub-pixel measurement
    // error into something large enough to matter. There, it visibly cut
    // off the last row or two on screen; here, the equivalent error
    // instead silently excludes the last row or two from this *computed*
    // range — the row is still really on screen, but loadFaviconsInViewport()
    // never gets told to load it, so it's stuck at its blank placeholder
    // until something else (a subsequent, differently-positioned render())
    // happens to include it. Confirmed live: G, or any big jump that lands
    // the cursor on one of the last couple of rows in a large folder, would
    // leave that row's own favicon blank; ordinary j/k/Ctrl-d/Ctrl-u never
    // moves far enough in one step for the compounded error to matter.
    // Anchoring the whole calculation on the window's own first *real* row
    // instead of index 0 keeps the remaining rowH division scoped to the
    // small, non-compounding distance from that known-real point to the
    // current scroll position.
    function computeViewportRange(buffer) {
      const rowH = cachedRowHeight;
      const anchorEl = rowEls[windowStart];
      if (!rowH || !rowEls.length || !anchorEl) return null;
      const relativeTop = listEl.scrollTop - measureOffsetTop(anchorEl, listEl);
      return {
        start: Math.max(windowStart, windowStart + Math.floor(relativeTop / rowH) - buffer),
        end: Math.min(windowEnd, windowStart + Math.ceil((relativeTop + listEl.clientHeight) / rowH) + buffer)
      };
    }

    // Loads favicons for whatever's currently in (or near) the scroll
    // viewport, within the rendered window. No separate "eager-load the
    // edges" step is needed anymore now that the list is virtualized: the
    // window is always centered on the cursor, so entering a folder (cursor
    // at 0) already renders the top, and G-to-the-end (cursor at the last
    // row) already renders the bottom — the thing that used to need special
    // handling now just falls out of how windowing works.
    function loadFaviconsInViewport() {
      const range = computeViewportRange(15);
      if (!range) return;
      for (let i = range.start; i <= range.end; i++) {
        loadFavicon(getFaviconImg(i));
      }
    }

    // Loads a bounded batch of whatever's still unloaded, then reschedules
    // itself a short beat later until the whole folder is warm — draining
    // in small batches rather than all at once keeps this from blocking a
    // keypress that interrupts it partway through. Under virtualization,
    // most indices this walks over have no rendered row at all (they're
    // outside the current window) — for those there's no <img> to point at
    // a real URL, so instead a detached Image() is used purely to warm the
    // browser's HTTP cache for that favicon. When a window rebuild later
    // actually renders that row, setting its real <img>'s src resolves
    // from that warm cache near-instantly instead of a fresh fetch — same
    // end result ("sit in the folder, everything's ready when you get
    // there") without needing every row to exist as DOM up front.
    function runIdleFillBatch() {
      if (destroyed) return;
      const children = currentChildren();
      let loadedInBatch = 0;
      while (idleFillIndex < children.length && loadedInBatch < FAVICON_IDLE_BATCH) {
        const node = children[idleFillIndex];
        if (node.url) {
          const img = getFaviconImg(idleFillIndex);
          if (img) {
            // loadFavicon() already guards on dataset.loaded/dataset.loading
            // internally — no need to duplicate that check here.
            loadFavicon(img);
          } else {
            const warmer = new Image();
            warmer.src = faviconUrlFor(node.url);
            warmingImages.push(warmer);
          }
          loadedInBatch++;
        }
        idleFillIndex++;
      }
      if (idleFillIndex < children.length) {
        idleFillTimer = setTimeout(runIdleFillBatch, 50);
      }
    }

    // Any keypress cancels/reschedules this — the fill only actually runs
    // once the folder has sat untouched for FAVICON_IDLE_DELAY_MS, so it
    // never competes with active navigation. Does NOT reset idleFillIndex
    // (only render() does, and only on a genuine folder change — see its
    // idleFillFolderId check) — a keypress should just postpone the fill,
    // not throw away whatever progress it already made through the list.
    function scheduleIdleFill() {
      clearTimeout(idleFillTimer);
      if (!currentChildren().length) return;
      idleFillTimer = setTimeout(runIdleFillBatch, FAVICON_IDLE_DELAY_MS);
    }

    // Relative numbers change on every row on every cursor move, but a
    // row's number is only ever useful while it's actually visible — so
    // rather than touching all of relativeSpanEls (a cost that still scales
    // with total folder size even without any DOM search), only the rows
    // within the current scroll viewport (plus a small buffer for
    // smoothness) get updated. Must run AFTER scrollActiveIntoView() so the
    // viewport math reflects where the list just scrolled to, not where it
    // was before this move.
    function updateRelativeNumbers() {
      if (!relativeNumbersEnabled || !relativeSpanEls.length) return;
      const range = computeViewportRange(15);
      if (!range) return;
      for (let i = range.start; i <= range.end; i++) {
        const span = getRelativeSpan(i);
        if (span) span.textContent = Math.abs(i - cursor);
      }
    }

    // Fast path for cursor movement: touches only the two rows whose
    // .active class actually changed (plus, if relative numbers are on, the
    // number spans currently in view, and whatever favicons in view aren't
    // loaded yet) instead of rebuilding the whole list on every
    // j/k/gg/G/Ctrl-d/Ctrl-u press. Looks rows up in the rowEls cache
    // (array index, O(1)) rather than querying the DOM, which is what made
    // rapid keypresses feel like they were skipping frames specifically in
    // large folders — a querySelector search costs more the bigger the
    // folder is, even though what's actually on screen is the same either way.
    function updateCursor(prevCursor) {
      const prevEl = rowEls[prevCursor];
      const nextEl = rowEls[cursor];
      if (prevEl) prevEl.classList.remove("active");
      if (nextEl) nextEl.classList.add("active");
      scrollActiveIntoView();
      updateRelativeNumbers();
      loadFaviconsInViewport();
      renderDetail();
      renderFolderPreview();
      updateStatus();
    }

    // Every cursor-movement function follows the same pattern: move
    // cursor, then either rebuild the window (if the new position fell
    // outside it — ensureCursorInWindow() already did everything a
    // rebuild needs) or take the existing fast path (both old and new
    // position are guaranteed still in-window at that point).
    function moveCursor(delta) {
      const n = currentChildren().length;
      if (!n) return;
      const prev = cursor;
      cursor = Math.max(0, Math.min(n - 1, cursor + delta));
      if (cursor === prev) return;
      afterCursorMove(prev);
    }

    function jumpTop() {
      if (!currentChildren().length) return;
      const prev = cursor;
      cursor = 0;
      if (cursor === prev) return;
      afterCursorMove(prev);
    }

    function jumpBottom() {
      const n = currentChildren().length;
      if (!n) return;
      const prev = cursor;
      cursor = n - 1;
      if (cursor === prev) return;
      afterCursorMove(prev);
    }

    function jumpToRowNumber(n) {
      const len = currentChildren().length;
      if (!len) return;
      const prev = cursor;
      cursor = Math.max(0, Math.min(len - 1, n - 1));
      if (cursor === prev) return;
      afterCursorMove(prev);
    }

    // requestClose() (not onRequestClose() directly) — same q/Esc close path,
    // so a bookmark opened with staged edits still pending (dd/x from
    // earlier in the same visit, not yet :w'd) gets the same treatment
    // closing any other way already gets: a clean quit closes immediately,
    // a non-destructive staged move/paste auto-saves first, and a pending
    // delete warns instead of silently discarding it. Shared by both Enter
    // and l on a bookmark row (descend()), since both call this directly.
    function openBookmark(url, title = "") {
      // Staying open (the setting): in the background, and nothing to save
      // or ask about — your edits stay as they are, still unsaved.
      if (stayAfterOne) {
        chrome.runtime.sendMessage({ type: "vimscope:create_tab", url, windowId, active: false });
        setStatusOverride(`Opened ${title ? `"${title}"` : url} in a tab behind this one — bookmarks mode stays open`);
        return;
      }
      openThen((close) => {
        chrome.runtime.sendMessage({ type: "vimscope:create_tab", url, windowId, active: true });
        close();
      });
    }

    // Opening something (Enter / l on a bookmark or folder, W) closes
    // bookmarks mode. With changes not saved yet (a cut and paste, a
    // rename, a delete), it asks first: Save, Discard or Keep editing,
    // rather than saving them behind your back. Either way what opens is
    // what the folder shows now. open(close) does the opening, then calls
    // close(): Save saves first; Discard closes without saving.
    function openThen(open) {
      if (saveInFlight) {
        saveInFlight.then(() => !destroyed && openThen(open));
        return;
      }
      const ops = computeSaveOps();
      // (Only bookkeeping, nothing you changed: saved quietly on close.)
      if (!ops.some((op) => !op.settle)) return open(() => requestClose());
      openSaveDialog(ops, (action) => {
        if (action === "save") saveChanges(() => !destroyed && open(() => onRequestClose()));
        else if (action === "discard") open(() => onRequestClose());
        else render();
      });
    }

    function collectBookmarkUrls(node) {
      const urls = [];
      const walk = (n) => {
        if (n.children) {
          for (const child of n.children) walk(child);
        } else if (n.url && !isLinkUrl(n.url)) {
          urls.push(n.url);
        }
      };
      walk(node);
      return urls;
    }

    // Same recursive leaf-bookmark walk as collectBookmarkUrls(), but also
    // keeping each one's title — needed for openAllInFolder() below to pass
    // through to background.js (the "cached" strategy uses it to label the
    // lazy placeholder tab). Kept as a separate function rather than
    // changing collectBookmarkUrls()'s return shape, since that one's other
    // two callers (the bulk-open-confirm threshold, D's bulk-delete-confirm
    // threshold) only ever need the count and have no use for titles.
    function collectBookmarkEntries(node) {
      const entries = [];
      const walk = (n) => {
        if (n.children) {
          for (const child of n.children) walk(child);
        } else if (n.url && !isLinkUrl(n.url)) {
          entries.push({ url: n.url, title: n.title || "" });
        }
      };
      walk(node);
      return entries;
    }

    // §8's four bulk-open strategies — background.js's vimscope:create_tab
    // handler does the actual per-mode work (real load then optionally
    // discard, or a lazy chrome-extension://.../lazy.html placeholder for
    // "cached"); this passes either the configured default openMode, or —
    // at or above openModeFallbackThreshold bookmarks — openModeFallback
    // instead, regardless of the default (e.g. "normally load everything
    // fully, but switch to cached placeholders once it's 7+ tabs"). This is
    // independent of, and can fire alongside, the bulk-open-confirm warning
    // above (activateOrOpenAll()) — a folder can need both a confirmation
    // *and* end up using the fallback strategy, or either alone. Shared by
    // both "Enter on a folder" (a single node's own entries) and "Enter on
    // a bulk selection" (the flattened union of every selected node's
    // entries) — see activateOrOpenAll().
    //
    // Closes via requestClose(), not onRequestClose() directly — same
    // reasoning as openBookmark() above: a folder or selection opened while
    // staged edits are still pending (unsaved dd/x from earlier in the
    // visit) shouldn't silently discard them just because Enter also opens
    // something. render() first either way, so the now-cleared selection
    // (for the bulk-selection caller) shows correctly regardless of whether
    // requestClose() ends up closing immediately, auto-saving first, or
    // staying open to warn about a pending delete.
    function openEntries(entries) {
      if (!entries.length) return;
      const mode = entries.length >= openModeFallbackThreshold ? openModeFallback : openMode;
      // One tab (a folder holding just one bookmark) follows the one-tab setting.
      if (entries.length === 1 ? stayAfterOne : stayAfterMany) {
        for (const entry of entries)
          chrome.runtime.sendMessage({ type: "vimscope:create_tab", url: entry.url, title: entry.title, windowId, active: false, mode });
        render();
        setStatusOverride(
          entries.length === 1
            ? `Opened "${entries[0].title || entries[0].url}" in a tab behind this one — bookmarks mode stays open`
            : `Opened ${entries.length} tabs — bookmarks mode stays open`
        );
        return;
      }
      // Asked for in order, and bookmarks mode closes at once: it doesn't
      // wait for the tabs to load (or even to be made).
      openThen((close) => {
        for (const entry of entries)
          chrome.runtime.sendMessage({ type: "vimscope:create_tab", url: entry.url, title: entry.title, windowId, active: false, mode });
        render();
        close();
      });
    }

    function openAllInFolder(node) {
      openEntries(collectBookmarkEntries(node));
    }

    // W — what Enter would open (the selection, a folder's bookmarks
    // recursively, or one bookmark), all together in a new window. Same
    // bulk-open strategy and threshold as Enter (openEntries()), and the
    // same large-open confirmation, confirmed by a second W instead. Then
    // the same save-aware close.
    let pendingNewWindowConfirm = null;
    let pendingNewWindowCloses = false;
    let pendingNewWindowConfirmTimer = null;

    // What W opens, one group per window: [{ entries, windowName }]. A
    // "Window N" folder is a window of its own, named as it was; so is each
    // one directly inside a folder. Everything else shares one window,
    // named after the folder when W was on just that (single; options
    // page, default on).
    function newWindowGroups(nodes, single) {
      const windows = [];
      const rest = [];
      for (const node of nodes) {
        if (isWindowFolder(node)) windows.push(node);
        else if (node.children && node.children.some(isWindowFolder)) {
          for (const child of node.children) (isWindowFolder(child) ? windows : rest).push(child);
        } else rest.push(node);
      }
      const groups = windows.map((node) => ({ entries: collectBookmarkEntries(node), windowName: windowFolderName(node) }));
      groups.push({ entries: rest.flatMap(collectBookmarkEntries), windowName: single && nodes[0].children ? nodes[0].title || "" : "" });
      return groups.filter((g) => g.entries.length);
    }

    // Z: closeThis — the window you're in closes once they're open. Edits
    // are saved first (it's the picker's own window going), and it won't
    // while deletes are unsaved.
    function openInNewWindow(closeThis = false) {
      const children = currentChildren();
      const selected = children.filter((n) => selectedNodes.has(n));
      const target = selected.length ? BULK_OPEN_SELECTION : children[cursor];
      if (!target) return;
      const groups = newWindowGroups(selected.length ? selected : [target], !selected.length);
      const count = groups.reduce((n, g) => n + g.entries.length, 0);
      if (!count) return;
      if (closeThis) {
        if (bookmarkPage) return;
        if (saveInFlight) return void saveInFlight.then(() => !destroyed && openInNewWindow(true));
        const deletes = computeSaveOps().filter((op) => op.kind === "delete").length;
        if (deletes) {
          setStatusOverride(`${deletes} unsaved deletion${deletes === 1 ? "" : "s"}: :w to save or u to undo, before closing this window`);
          return;
        }
      }
      if (count > bulkOpenConfirmThreshold && (pendingNewWindowConfirm !== target || pendingNewWindowCloses !== closeThis)) {
        pendingNewWindowConfirm = target;
        pendingNewWindowCloses = closeThis;
        const again = K(closeThis ? "openAndCloseWindow" : "openInNewWindow");
        setStatusOverride(
          `This will open ${count} tabs in ${groups.length === 1 ? "a new window" : `${groups.length} new windows`}${closeThis ? " and close this one" : ""} — press ${again} again to confirm, or any other key to cancel`
        );
        clearTimeout(pendingNewWindowConfirmTimer);
        pendingNewWindowConfirmTimer = setTimeout(() => {
          pendingNewWindowConfirm = null;
          clearStatusOverride();
          updateStatus();
        }, CHORD_TIMEOUT_MS * 3);
        return;
      }
      clearTimeout(pendingNewWindowConfirmTimer);
      pendingNewWindowConfirm = null;
      selected.forEach((n) => selectedNodes.delete(n));
      // By the total: two windows of five are ten tabs at once all the same.
      const mode = count >= openModeFallbackThreshold ? openModeFallback : openMode;
      if (closeThis) {
        const go = () => chrome.runtime.sendMessage({ type: "vimscope:open_in_new_window", groups, mode, closeWindowId: windowId });
        if (!computeSaveOps().length) go();
        // Anything that couldn't be saved is still there afterwards: stay.
        else saveChanges(() => !destroyed && !computeSaveOps().length && go());
        return;
      }
      openThen((close) => {
        chrome.runtime.sendMessage({ type: "vimscope:open_in_new_window", groups, mode });
        render();
        close();
      });
    }

    // ? — see openKeymapPanel().
    function openKeysPanel() {
      keymapPanel = openKeysPanelOver(container, "bookmarks", keyTranslator, () => {
        keymapPanel = null;
      });
    }

    // w — see startJumpHints(). Picking a row is exactly l on it:
    // descend() enters a folder or opens a bookmark (through the same
    // save-aware close as Enter).
    function startRowHints() {
      jumpHints = startJumpHints({
        listEl,
        settings: hintSettings,
        extras: [donate && donate.hintTarget()],
        onEnd: () => {
          jumpHints = null;
        },
        onPick: (index) => {
          const prev = cursor;
          cursor = index;
          afterCursorMove(prev);
          descend();
        }
      });
    }

    function descend() {
      const node = currentChildren()[cursor];
      if (!node) return;
      if (descendLink(node)) return;
      if (node.children) {
        // A live Shift-V block's [visualAnchor, cursor] range is indices
        // into the folder being LEFT — stops meaning anything the instant
        // currentChildren() becomes a different folder's list. Whatever
        // was already selected (in any folder) is untouched.
        visualModeActive = false;
        // flatPathOf only ever has entries while a search is actually
        // active (visibleNodes non-null) — see its own declaration — so a
        // matched folder found several levels deep (recursive-scope
        // search) pushes its *entire* intermediate path, not just itself,
        // keeping folderStack a valid, contiguous root-to-leaf chain the
        // same way manual h/l navigation always would. Empty/undefined in
        // normal (non-search) browsing, where node is always already a
        // direct child, so this is exactly equivalent to the original
        // folderStack.push(node) in that case.
        const path = visibleNodes ? flatPathOf.get(node) || [] : [];
        folderStack.push(...path, node);
        cursor = 0;
        if (visibleNodes) clearSearch();
        render();
      } else if (node.url) {
        openBookmark(node.url, node.title);
      }
    }

    function ascend() {
      // No coherent "go up one level" while a search is narrowing/covering
      // the list — you're not looking at one well-defined folder's own
      // children to begin with (especially under recursive scope). Escape
      // already clears the search first (see handleKey); h simply doesn't
      // also try to compose "go up" with that in one press.
      if (isSearchNarrowing()) return;
      if (folderStack.length <= 1) return;
      // Same reasoning as descend()'s own reset — the range a live block
      // was tracking belongs to the folder being left.
      visualModeActive = false;
      const leavingDepth = folderStack.length - 1;
      const leaving = folderStack.pop();
      const via = linkReturns.length ? linkReturns[linkReturns.length - 1] : null;
      linkReturns = linkReturns.filter((r) => r.depth < leavingDepth);
      if (via && via.depth === leavingDepth) {
        const linkIdx = currentChildren().indexOf(via.link);
        if (linkIdx >= 0) {
          cursor = linkIdx;
          render();
          return;
        }
      }
      // leaving.id is null for a folder that only exists as a staged paste
      // (__pendingCreate) — every such node still gets its own __tempId, so
      // that's what identifies it here instead. Comparing raw `id` alone
      // would match the wrong node whenever more than one pending folder
      // shares id: null.
      const idx = currentChildren().findIndex((n) =>
        leaving.__tempId ? n.__tempId === leaving.__tempId : n.id === leaving.id
      );
      cursor = idx >= 0 ? idx : 0;
      render();
    }

    // Appends a from/to pair to bmNavHistory — called once, right after
    // Escape/q's jump-to-match actually lands somewhere (see there). A
    // fresh jump always starts a new branch, discarding any forward
    // history past the current pointer, same convention as the undo/redo
    // stacks (a new action clears the redo side). The "from" position is
    // only pushed if it isn't already the history's own last entry —
    // stepping o then O then searching again from that same spot
    // shouldn't pile up an identical duplicate.
    function recordBmJump(fromPos, toPos) {
      bmNavHistory = bmNavHistory.slice(0, bmNavIndex + 1);
      const last = bmNavHistory[bmNavHistory.length - 1];
      if (!last || last.node !== fromPos.node) bmNavHistory.push(fromPos);
      bmNavHistory.push(toPos);
      bmNavIndex = bmNavHistory.length - 1;
    }

    function jumpToBmNavPosition(pos) {
      // Same reasoning as descend()/ascend()'s own reset — folderStack is
      // about to become a different folder's array entirely.
      visualModeActive = false;
      folderStack = pos.folderStack.slice();
      const idx = pos.node ? currentChildren().indexOf(pos.node) : -1;
      cursor = idx >= 0 ? idx : 0;
      render();
    }

    // o (direction -1) / O (direction +1) — steps back/forward through
    // bmNavHistory, mirroring tabs mode's own o/O (§4) but for jumps this
    // mode actually makes: right now, only Escape/q's jump-to-match
    // (below). Deliberately does NOT wrap — running past either end is a
    // no-op, same as tabs mode's own version, so the next press in the
    // opposite direction still resumes from the last real position rather
    // than silently cycling around.
    function navigateBmHistory(direction) {
      const i = bmNavIndex + direction;
      if (i < 0 || i >= bmNavHistory.length) return;
      bmNavIndex = i;
      jumpToBmNavPosition(bmNavHistory[i]);
    }

    // Ctrl+D placement mode's own Enter — replaces activateOrOpenAll()
    // entirely while bookmarkPage is set (see the case "Enter" dispatch in
    // handleKey). Targets whichever row is actually hovered (a folder),
    // not currentFolder() itself — to place the bookmark in the folder
    // currently being *looked into*, back out one level (h) first and
    // confirm on it from its parent's own listing instead. Doesn't insert
    // anything yet by itself — see enterRenamePlacementMode()/
    // insertPlacement() below for why a second Enter is needed. node is
    // taken directly off currentChildren(), whether or not that's
    // currently a filtered ("." or search) view — it's the same real
    // folder object either way, and pushing onto its own .children is
    // safe regardless of what's currently narrowing/filtering the list it
    // was found in, so this needs no blockedBySearch()-style guard at all.
    function confirmPlacement() {
      const node = currentChildren()[cursor];
      if (!node || !node.children) {
        setStatusOverride(`Hover a folder, then press Enter to place ${placingFolder ? "the new folder" : "the bookmark"} there`);
        return;
      }
      pendingPlacementFolder = node;
      enterRenamePlacementMode();
    }

    // Second half of Enter's two-step confirm, at request: rather than
    // placing the bookmark under its default title (the page's own
    // <title>) immediately, prompts for a name first — reusing the same
    // cmd-bar UI/plumbing ":" commands and "i"'s new-folder prompt already
    // share. Pre-filled with, and pre-selected to, the default title, so
    // pressing Enter again immediately (without typing anything) keeps it
    // exactly as-is — "hit enter again to bookmark it with its default
    // name," per the request — while typing anything first replaces it,
    // selected-text-overwrite style.
    function enterRenamePlacementMode() {
      visualModeActive = false;
      cmdMode = "renamePlacement";
      cmdPrefixEl.textContent = placingFolder ? "New folder name:" : "Bookmark title:";
      cmdInputEl.value = pendingPlacementNode.title;
      cmdBarEl.style.display = "flex";
      cmdInputEl.focus();
      cmdInputEl.select();
      // Folder name goes in the status line instead of the cmd-bar prefix
      // — .search-prefix is flex: 0 0 auto (never shrinks), so a long
      // folder name there would crowd out the input field itself at
      // narrower picker widths; the status line already has room and its
      // own overflow handling.
      setStatusOverride(`Placing into "${pendingPlacementFolder.title || "Bookmarks"}" — Enter to confirm, Escape to go back`);
    }

    // The actual commit, called from handleCommandInputKey once the rename
    // prompt's own Enter fires. typedTitle is already .trim()'d by the
    // caller; empty means the field was cleared out entirely (not just
    // left at its pre-filled default) — falls back to keeping whatever
    // title pendingPlacementNode already had rather than staging a
    // titleless bookmark. pushUndoSnapshot() is pushed for consistency
    // with every other mutation in this file even though undoStack is
    // in-memory-only and requestClose() immediately closes the picker
    // right after (so nothing will actually pop it this session) — cheap,
    // and correct if that ever changes.
    function insertPlacement(typedTitle) {
      if (typedTitle) pendingPlacementNode.title = typedTitle;
      pushUndoSnapshot([pendingPlacementFolder]);
      pendingPlacementFolder.children.push(pendingPlacementNode);
      requestClose();
    }

    // Enter on a folder opens every bookmark inside it (recursively) as a
    // real tab — fine for a handful, a real hit to memory/responsiveness
    // for a folder with dozens or hundreds. Above bulkOpenConfirmThreshold
    // (options-page setting), the first Enter just arms a confirmation
    // (status-bar message) instead of opening anything; a second Enter on
    // the *same* folder within the window actually opens it. Moving to a
    // different folder, or any other key, cancels the pending confirmation
    // (handled in handleKey) rather than accidentally confirming it later.
    //
    // With a non-empty bulk selection (Space), Enter instead opens every
    // selected node's bookmarks — each selected folder recursively, each
    // selected bookmark itself — as one batch, same confirmation threshold
    // and same second-Enter-to-confirm convention, just keyed off the
    // BULK_OPEN_SELECTION sentinel instead of a specific node's identity
    // (a selection isn't one row that could stay put across two presses,
    // so there's nothing more specific to compare against). This takes
    // priority over the single-row behavior below, same as dd/x/yy already
    // prefer the selection via getActionTargets() when one exists.
    function activateOrOpenAll() {
      const children = currentChildren();
      const selected = children.filter((n) => selectedNodes.has(n));
      if (selected.length) {
        if (pendingBulkOpenConfirm === BULK_OPEN_SELECTION) {
          clearTimeout(pendingBulkOpenConfirmTimer);
          pendingBulkOpenConfirm = null;
          // Same reasoning as cutTargets/yankTargets: only clear what was
          // actually opened, not the whole Set, so an unrelated selection
          // sitting in some other folder survives.
          selected.forEach((n) => selectedNodes.delete(n));
          openEntries(selected.flatMap(collectBookmarkEntries));
          return;
        }
        const entries = selected.flatMap(collectBookmarkEntries);
        if (!entries.length) return;
        if (entries.length > bulkOpenConfirmThreshold) {
          pendingBulkOpenConfirm = BULK_OPEN_SELECTION;
          setStatusOverride(
            `This will open ${entries.length} tabs — press Enter again to confirm, or any other key to cancel`
          );
          pendingBulkOpenConfirmTimer = setTimeout(() => {
            pendingBulkOpenConfirm = null;
            clearStatusOverride();
            updateStatus();
          }, CHORD_TIMEOUT_MS * 3);
        } else {
          selected.forEach((n) => selectedNodes.delete(n));
          openEntries(entries);
        }
        return;
      }
      const node = children[cursor];
      if (!node) return;
      if (descendLink(node)) return;
      if (node.children) {
        if (pendingBulkOpenConfirm === node) {
          clearTimeout(pendingBulkOpenConfirmTimer);
          pendingBulkOpenConfirm = null;
          openAllInFolder(node);
          return;
        }
        const urls = collectBookmarkUrls(node);
        if (urls.length > bulkOpenConfirmThreshold) {
          pendingBulkOpenConfirm = node;
          setStatusOverride(
            `This will open ${urls.length} tabs — press Enter again to confirm, or any other key to cancel`
          );
          pendingBulkOpenConfirmTimer = setTimeout(() => {
            pendingBulkOpenConfirm = null;
            clearStatusOverride();
            updateStatus();
          }, CHORD_TIMEOUT_MS * 3);
        } else {
          openAllInFolder(node);
        }
      } else if (node.url) {
        openBookmark(node.url, node.title);
      }
    }

    // One-time snapshot of the fetched tree's shape, taken right after
    // load() (and again after a successful :w, since ids can change —
    // newly-created nodes get real ones). computeSaveOps() diffs the live,
    // possibly-edited tree against this to figure out what changed.
    function snapshotOriginal(root) {
      originalParentOf = new Map();
      originalIndexOf = new Map();
      originalIds = new Set();
      originalTitleOf = new Map();
      // The parent is the folder it's in now, not its own parentId: a node
      // moved by a paste still carries its old folder's id there, and after
      // a :w that made the saved move look unsaved again (Enter then asked
      // to save what was already saved).
      const walk = (node, parent) => {
        if (node.id != null) {
          originalIds.add(node.id);
          originalTitleOf.set(node.id, node.title || "");
          const parentId = parent && parent.id != null ? parent.id : node.parentId;
          if (parentId != null) originalParentOf.set(node.id, parentId);
        }
        (node.children || []).forEach((child, index) => {
          if (child.id != null) originalIndexOf.set(child.id, index);
          walk(child, node);
        });
      };
      // Only walk root's children, not root itself — computeSaveOps()'s own
      // walk starts the same way (root is passed only as a parentNode, never
      // visited as a node in its own right). Walking root here too used to
      // put its id in originalIds with no way for it to ever land in
      // computeSaveOps()'s seenIds, so it was reported as a permanently
      // "deleted" id on every single diff — a phantom pending-delete that
      // had nothing to do with any real edit. Root's direct children
      // (Bookmarks bar, Other/Mobile bookmarks) still get their index
      // recorded, though — without it originalIndexOf has no entry for
      // them, so every save reported them as reordered and sent a move
      // Chrome always rejects ("Can't modify the root bookmark folders").
      (root.children || []).forEach((child, index) => {
        if (child.id != null) originalIndexOf.set(child.id, index);
        walk(child, root);
      });
    }

    // Recursively deep-clones a node for pasting a yank — every descendant
    // (not just the top-level node) gets its own fresh __tempId, marked
    // __pendingCreate. computeSaveOps()'s walk already recurses into every
    // node's .children regardless of pendingCreate status and resolves a
    // create op's parentId from its parent's __tempId, so nested creates
    // (a whole cloned folder tree) fall out of the existing single-node
    // logic for free — no special-casing needed beyond cloning recursively
    // here.
    function cloneForYank(node) {
      const tempId = "pending:" + ++pendingTempCounter;
      if (node.children) {
        return {
          title: node.title,
          children: node.children.map(cloneForYank),
          __pendingCreate: true,
          __tempId: tempId
        };
      }
      return { title: node.title, url: node.url, __pendingCreate: true, __tempId: tempId };
    }

    function clampRange(startIdx, endIdx) {
      const n = currentChildren().length;
      const lo = Math.max(0, Math.min(startIdx, endIdx));
      const hi = Math.min(n - 1, Math.max(startIdx, endIdx));
      return [lo, hi];
    }

    // titleNodes: nodes whose titles the edit changes (T, c).
    function captureSnapshot(folders, titleNodes = []) {
      return {
        cursor,
        buffer: buffer ? { ...buffer } : null,
        folderSnapshots: folders.map((folder) => ({ folder, children: folder.children.slice() })),
        titleSnapshots: titleNodes.map((node) => ({ node, title: node.title }))
      };
    }

    function pushUndoSnapshot(folders, titleNodes = []) {
      undoStack.push(captureSnapshot(folders, titleNodes));
      redoStack = [];
    }

    function restoreSnapshot(snap) {
      // Same reasoning as cutTargets()/deleteRange()/pasteBuffer()'s own
      // reset — an undo/redo swaps a whole folder's children array out
      // from under any live block's index-based range.
      visualModeActive = false;
      for (const { folder, children } of snap.folderSnapshots) folder.children = children;
      for (const { node, title } of snap.titleSnapshots || []) node.title = title;
      doneCache = new Map();
      buffer = snap.buffer ? { ...snap.buffer } : null;
      cursor = snap.cursor;
      render();
    }

    function undo() {
      if (!undoStack.length) return;
      const entry = undoStack.pop();
      redoStack.push(captureSnapshot(entry.folderSnapshots.map((s) => s.folder), (entry.titleSnapshots || []).map((s) => s.node)));
      restoreSnapshot(entry);
    }

    function redo() {
      if (!redoStack.length) return;
      const entry = redoStack.pop();
      undoStack.push(captureSnapshot(entry.folderSnapshots.map((s) => s.folder), (entry.titleSnapshots || []).map((s) => s.node)));
      restoreSnapshot(entry);
    }

    function clearPendingOperator() {
      pendingOperator = null;
      pendingOperatorCount = "";
      pendingOperatorG = false;
      clearTimeout(pendingOperatorTimer);
    }

    // On timeout mid-chord, just cancel silently — unlike tabs-mode's own
    // version of this, bare "y" has no historical instant-yank behavior to
    // preserve here (bookmarks-mode yy has always been a two-key chord), so
    // there's no special action to take on timeout, only cleanup.
    //
    // Uses double the base CHORD_TIMEOUT_MS (unlike tabs-mode's identical-
    // looking function, which has to stay at the base value — see there),
    // since d{n}j/d{n}k/{n}dd is a genuinely 3+-keystroke chord (operator,
    // one or more count digits, then the motion) with an actual decision
    // (how many? which direction?) in the middle, not just two quick repeats
    // of the same key like dd/yy. Reported as "d5j/d5k sometimes just moves
    // the cursor instead of deleting" — i.e. indistinguishable from a bare
    // 5j, which is exactly what happens if this timer fires and silently
    // clears pendingOperator in the gap between typing the count and the
    // motion key, before the motion key ever arrives.
    function scheduleOperatorTimeout() {
      clearTimeout(pendingOperatorTimer);
      pendingOperatorTimer = setTimeout(() => {
        clearPendingOperator();
      }, CHORD_TIMEOUT_MS * 2);
    }

    // Shared by dd, d{n}j/d{n}k, dgg, and x — removes children[lo..hi] from
    // the live tree. setBuffer distinguishes dd/d-motions (which load the
    // cut into the buffer so a following p/P repurposes the same removal as
    // a move — vim's own register semantics) from x (an immediate delete
    // that left the buffer alone; x and D load it too now, at request).
    function deleteRange(startIdx, endIdx, setBuffer) {
      const children = currentChildren();
      if (!children.length) return;
      if (blockedBySearch()) return;
      if (atRootLevel()) {
        setStatusOverride(
          "Can't remove or reorder the top-level folders (Bookmarks Bar/Other Bookmarks/Mobile Bookmarks) — Chrome doesn't allow it"
        );
        return;
      }
      const [lo, hi] = clampRange(startIdx, endIdx);
      // Same reasoning as cutTargets()'s own reset — splicing children
      // invalidates any live block's index-based range.
      visualModeActive = false;
      pushUndoSnapshot([currentFolder()]);
      const removed = children.splice(lo, hi - lo + 1);
      if (setBuffer) buffer = { kind: "cut", nodes: removed, parent: null, index: null };
      cursor = Math.min(lo, Math.max(0, children.length - 1));
      render();
      deletedFeedback(removed, setBuffer);
    }

    // "Deleted 3 items (41 bookmarks) · p pastes them · u undoes", with
    // the red flash — see showDeleteFeedback().
    function deletedFeedback(nodes, cut) {
      if (!nodes.length) return;
      const n = nodes.length;
      const inside = nodes.reduce((sum, node) => sum + collectBookmarkUrls(node).length, 0);
      const extra = nodes.some((node) => node.children) && inside !== n ? ` (${inside} bookmark${inside === 1 ? "" : "s"})` : "";
      const paste = cut ? keyHint("pasteAfter", `pastes ${n === 1 ? "it" : "them"}`) : "";
      const undo = keyHint("undo", "undoes");
      showDeleteFeedback(container, listEl, `Deleted ${n} item${n === 1 ? "" : "s"}${extra}${paste}${undo}`, "bookmarks");
    }

    // Space — toggles the cursor row into/out of the bulk selection and
    // advances to the next row, mirroring tabs-mode's own toggleSelected()
    // (selecting a run of rows is the overwhelmingly common case, so this
    // saves a j after every single press). Clamps at the folder's end
    // rather than wrapping. Not routed through moveCursor()'s fast path —
    // like tabs mode, the .selected class and the status bar's selection
    // count both need a full render() here anyway, so the cursor advance
    // rides along in that same render.
    function toggleSelected() {
      if (blockedForSelecting()) return;
      // Reserved for AFTER a Shift-V block stops actively extending (first
      // Escape) — see the Escape/q case's own comment. Toggling one row
      // mid-extend would just get overwritten by the very next j/k's own
      // range resync.
      if (visualModeActive) return;
      const children = currentChildren();
      const node = children[cursor];
      if (!node) return;
      if (selectedNodes.has(node)) selectedNodes.delete(node);
      else selectedNodes.add(node);
      if (children.length) cursor = Math.max(0, Math.min(children.length - 1, cursor + 1));
      render();
    }

    // Ctrl-a — selects everything currently on screen: every match while a
    // search is active (matchNodes — for a regex search that shows every
    // row, just the matches), otherwise the whole current folder.
    function selectAllVisible() {
      if (blockedForSelecting()) return;
      const children = currentChildren();
      const nodes = matchNodes && matchNodes.size > 0 ? matchNodes : children;
      for (const node of nodes) selectedNodes.add(node);
      render();
    }

    // Shift-V's entry point — anchors a new block at the cursor and
    // immediately selects that single node, vim-V-style. Doesn't clear any
    // existing selection first (repeated Shift-V/Escape pairs accumulate
    // several disjoint ranges, plus whatever Space/Ctrl-a added, into one
    // exact selection) — see the state comment above for the full design,
    // shared with tabs mode's identical copy of this.
    function enterVisualMode() {
      if (blockedForSelecting()) return;
      const children = currentChildren();
      const node = children[cursor];
      if (!node) return;
      visualModeActive = true;
      visualAnchor = cursor;
      visualRangeLo = cursor;
      visualRangeHi = cursor;
      selectedNodes.add(node);
      render();
    }

    // Called after every cursor move while visualModeActive — grows or
    // shrinks the selection to cover [visualAnchor, cursor] exactly,
    // vim-V-style, diffing against [visualRangeLo, visualRangeHi] (what
    // THIS block currently has selected) so moving back the other way
    // correctly drops nodes the block no longer covers. Node-keyed, same
    // as selectedNodes itself (not id-keyed — a staged/pasted node has no
    // real id yet). Always a full render() — bypasses the virtualized
    // fast path entirely while a block is live, same tradeoff tabs mode's
    // identical copy accepts, since the .selected class change isn't part
    // of what either fast path touches.
    function syncVisualSelection() {
      const children = currentChildren();
      const lo = Math.min(visualAnchor, cursor);
      const hi = Math.max(visualAnchor, cursor);
      for (let i = visualRangeLo; i <= visualRangeHi; i++) {
        if (i < lo || i > hi) {
          const node = children[i];
          if (node) selectedNodes.delete(node);
        }
      }
      for (let i = lo; i <= hi; i++) {
        const node = children[i];
        if (node) selectedNodes.add(node);
      }
      visualRangeLo = lo;
      visualRangeHi = hi;
      render();
    }

    // Every cursor-movement function below calls this instead of the
    // if (!ensureCursorInWindow()) updateCursor(prev) pattern directly —
    // while a Shift-V block is actively live-extending, it takes over
    // entirely (see syncVisualSelection()'s own comment for why a full
    // render() is used instead of either fast path); otherwise it's a
    // pure passthrough to the exact same logic every call site already had.
    function afterCursorMove(prev) {
      if (visualModeActive) {
        syncVisualSelection();
        return;
      }
      // The tutor: on the row its goal waits for (the secret word): the
      // goal shows now, so everything's drawn again.
      const here = currentChildren()[cursor];
      if (here && tutorCursorOn(here.url)) return void render();
      if (!ensureCursorInWindow()) updateCursor(prev);
    }

    // Returns the nodes a bare dd/x/yy (no count, no motion) should act on:
    // the current folder's selected subset if non-empty, otherwise just the
    // cursor row — lets the exact same handlers serve both the single-row
    // and "Space to select several, then act once" flows, same convention
    // as tabs-mode's own getActionTargets(). Counted/ranged forms
    // ({n}dd/d{n}j/d{n}k/dgg and their y equivalents) go through
    // cutRange()/yankRange() instead and always ignore selection entirely —
    // also matching tabs mode, where an explicit count/motion always means
    // "act on exactly this range," not "act on whatever's selected."
    function getActionTargets() {
      const children = currentChildren();
      const selected = children.filter((n) => selectedNodes.has(n));
      if (selected.length) return selected;
      const node = children[cursor];
      return node ? [node] : [];
    }

    // Shared by bare dd/x and bulk-selection dd/x — removes an arbitrary
    // (possibly non-contiguous) set of target nodes from the current
    // folder's children, keeping relative order. setBuffer mirrors
    // deleteRange's own parameter (true for dd, loading the cut into the
    // buffer so a following p/P repurposes it as a move; false for x, an
    // immediate delete that doesn't touch the buffer). Node-based rather
    // than index-range based like deleteRange, since a Space-built
    // selection is rarely contiguous the way an operator+motion range
    // always is.
    function cutTargets(targets, setBuffer) {
      if (!targets.length) return;
      if (blockedBySearch()) return;
      if (atRootLevel()) {
        setStatusOverride(
          "Can't remove or reorder the top-level folders (Bookmarks Bar/Other Bookmarks/Mobile Bookmarks) — Chrome doesn't allow it"
        );
        return;
      }
      const children = currentChildren();
      // Splicing children below invalidates any live block's index-based
      // [visualAnchor, cursor] range regardless of whether targets even
      // came from a Shift-V selection — safest to just end it here.
      visualModeActive = false;
      pushUndoSnapshot([currentFolder()]);
      const targetSet = new Set(targets);
      // Pick, by identity, which surviving node the cursor should land on
      // — captured before the splice below removes anything. A naive
      // "clamp the old numeric index to the new (shorter) length" (the
      // previous approach) has no relationship to where the cursor
      // actually was once a scattered Space selection deletes rows from
      // all over the list, not just a contiguous block after it — it
      // tends to land the cursor far past where the eye was, often at the
      // very bottom. If the cursor's own row survives (wasn't selected),
      // stay on it; otherwise prefer the nearest surviving row below,
      // falling back to the nearest surviving row above if everything
      // below is also being removed — never a row that's about to
      // disappear along with it.
      let anchorNode = children[cursor];
      if (anchorNode && targetSet.has(anchorNode)) {
        anchorNode = null;
        for (let i = cursor + 1; i < children.length; i++) {
          if (!targetSet.has(children[i])) {
            anchorNode = children[i];
            break;
          }
        }
        if (!anchorNode) {
          for (let i = cursor - 1; i >= 0; i--) {
            if (!targetSet.has(children[i])) {
              anchorNode = children[i];
              break;
            }
          }
        }
      }
      for (let i = children.length - 1; i >= 0; i--) {
        if (targetSet.has(children[i])) children.splice(i, 1);
      }
      if (setBuffer) buffer = { kind: "cut", nodes: targets, parent: null, index: null };
      // Only clears exactly what was acted on, not the whole Set — a plain
      // dd/x with nothing selected in THIS folder falls back to just the
      // cursor row (see getActionTargets()), and clearing everything here
      // would otherwise silently wipe out an unrelated selection sitting in
      // some other folder that this action never touched.
      targets.forEach((n) => selectedNodes.delete(n));
      const anchorIdx = anchorNode ? children.indexOf(anchorNode) : -1;
      cursor = anchorIdx >= 0 ? anchorIdx : Math.min(cursor, Math.max(0, children.length - 1));
      render();
      deletedFeedback(targets, setBuffer);
    }

    function stageDelete() {
      cutTargets(getActionTargets(), true);
    }

    // x — deletes, and what it deleted can be pasted, as vim's x (at
    // request; it used to leave the buffer alone). Selection-aware like
    // dd/yy: acts on the whole bulk selection when non-empty.
    function stageDeleteX() {
      cutTargets(getActionTargets(), true);
    }

    function cutRange(startIdx, endIdx) {
      deleteRange(startIdx, endIdx, true);
    }

    // D — closes the cursor row through the end of the current folder,
    // inclusive, matching tabs-mode's own D exactly: an immediate delete (like
    // x, it can be pasted back) of a
    // fixed range rather than a bare/selection-aware target set. Doesn't
    // take a count, same as tabs mode's D.
    //
    // Above bulkDeleteConfirmThreshold (options-page setting, counted
    // recursively — a handful of rows can still contain hundreds of
    // bookmarks if any of them are folders, same convention as
    // activateOrOpenAll()'s bulk-open-confirm), the first D just arms a
    // confirmation (status-bar message) instead of deleting anything; a
    // second D within the window actually deletes. Any other key cancels
    // the pending confirmation (handled in handleKey), same pattern as
    // pendingBulkOpenConfirm/pendingQuitConfirm.
    function stageDeleteToEnd() {
      const children = currentChildren();
      if (!children.length) return;
      // Checked before the bulk-delete-confirm flow below, not left to
      // deleteRange()'s own guard, so a D at the root level explains itself
      // immediately instead of first walking the user through "this will
      // delete 500 bookmarks, press D again to confirm" only to then reject
      // the (confirmed) second press anyway.
      if (atRootLevel()) {
        setStatusOverride(
          "Can't remove or reorder the top-level folders (Bookmarks Bar/Other Bookmarks/Mobile Bookmarks) — Chrome doesn't allow it"
        );
        return;
      }
      if (pendingBulkDeleteConfirm) {
        clearTimeout(pendingBulkDeleteConfirmTimer);
        pendingBulkDeleteConfirm = false;
        deleteRange(cursor, children.length - 1, true);
        return;
      }
      const count = children.slice(cursor).reduce((sum, n) => sum + collectBookmarkUrls(n).length, 0);
      if (count > bulkDeleteConfirmThreshold) {
        pendingBulkDeleteConfirm = true;
        setStatusOverride(
          `This will delete ${count} bookmark${count === 1 ? "" : "s"} — press ${K("deleteToEnd")} again to confirm, or any other key to cancel`
        );
        pendingBulkDeleteConfirmTimer = setTimeout(() => {
          pendingBulkDeleteConfirm = false;
          clearStatusOverride();
          updateStatus();
        }, CHORD_TIMEOUT_MS * 3);
        return;
      }
      deleteRange(cursor, children.length - 1, true);
    }

    // Flashes the same yellow .row.flash CSS tabs-mode's own yank feedback
    // uses (already generic/shared between both modes' rows, so no new CSS
    // was needed) on whichever of the given nodes are currently rendered.
    // Toggles the cached row element's class directly rather than a full
    // render() — cheaper, and consistent with this file's general
    // preference for touching only what actually changed (see
    // updateCursor() vs render()); a node currently outside the rendered
    // virtualization window has nothing visible to flash, and self-corrects
    // if a window rebuild brings it into view mid-flash, since renderRow()
    // itself also checks flashingNodes.
    function flashRows(nodes) {
      const children = currentChildren();
      const indices = nodes.map((n) => children.indexOf(n)).filter((i) => i >= 0);
      flashingNodes = new Set(nodes);
      indices.forEach((i) => rowEls[i]?.classList.add("flash"));
      setTimeout(() => {
        if (destroyed) return;
        flashingNodes = new Set();
        indices.forEach((i) => rowEls[i]?.classList.remove("flash"));
      }, FLASH_MS);
    }

    // yy/y{n}j/y{n}k/ygg — copies children[lo..hi] into the buffer.
    // Non-destructive, so unlike dd/p this doesn't push an undo entry
    // (matches vim: yanking isn't itself an undoable edit). Delegates to
    // yankTargets (below) for the actual buffer/clipboard/flash work, same
    // as tabs-mode's own yankRange.
    function yankRange(startIdx, endIdx) {
      const children = currentChildren();
      if (!children.length) return;
      const [lo, hi] = clampRange(startIdx, endIdx);
      yankTargets(children.slice(lo, hi + 1));
    }

    // Shared by bare yy, bulk-selection yy, and yankRange's ranged/counted
    // forms — yanks an arbitrary set of target nodes into the buffer, same
    // non-contiguous-safe approach as cutTargets. Bookmark URLs are
    // mirrored to the OS clipboard (a blank line between each — more useful
    // than a single newline once you're actually yanking several at once,
    // where stacking them with no visual separation reads as one
    // indistinct block; a single-URL yank is unaffected either way) and the
    // yanked rows flash yellow, matching tabs mode's own yy feedback.
    function yankTargets(targets) {
      if (!targets.length) return;
      buffer = { kind: "yank", nodes: targets, parent: null, index: null };
      const urls = targets.filter((n) => n.url).map((n) => n.url);
      if (urls.length) navigator.clipboard.writeText(urls.join("\n\n")).catch(() => {});
      // Same reasoning as cutTargets: only clear what was actually yanked,
      // not the whole Set, so an unrelated selection in another folder
      // survives a plain yy elsewhere.
      targets.forEach((n) => selectedNodes.delete(n));
      updateStatus();
      flashRows(targets);
    }

    function stageYank() {
      yankTargets(getActionTargets());
    }

    // p/P — inserts the buffer's node(s) directly after (p) or before (P)
    // the cursor row in the CURRENT folder, as one contiguous ordered
    // block — matching tabs-mode's own bulk-paste convention. A yank buffer
    // clones a fresh node every paste (duplicate semantics); a cut buffer
    // moves the same real node(s), removing them from wherever they
    // currently sit first if this isn't the first paste since the
    // dd/d-motion that cut them. Locates the insertion point by re-finding
    // the cursor's target NODE after any removal rather than doing index
    // arithmetic — sidesteps the same class of "pastes based on which
    // direction you're coming from" bug tabs-mode's own p/P once had, for
    // free, since a node reference doesn't go stale when its neighbors shift.
    function pasteBuffer(before) {
      if (!buffer) return;
      if (blockedBySearch()) return;
      if (atRootLevel()) {
        setStatusOverride(
          "Can't add items at the top level — only Bookmarks Bar/Other Bookmarks/Mobile Bookmarks can live here"
        );
        return;
      }
      // Same reasoning as cutTargets()/deleteRange()'s own reset —
      // inserting into children shifts every index after the insert point,
      // invalidating any live block's index-based range.
      visualModeActive = false;
      const touchedFolders = [currentFolder()];
      if (buffer.kind === "cut" && buffer.parent && buffer.parent !== currentFolder()) {
        touchedFolders.push(buffer.parent);
      }
      pushUndoSnapshot(touchedFolders);

      const cursorNode = currentChildren()[cursor] ?? null;

      let nodesToInsert;
      if (buffer.kind === "yank") {
        nodesToInsert = buffer.nodes.map(cloneForYank);
      } else {
        if (buffer.parent) {
          for (const n of buffer.nodes) {
            const oldIdx = buffer.parent.children.indexOf(n);
            if (oldIdx >= 0) buffer.parent.children.splice(oldIdx, 1);
          }
        }
        nodesToInsert = buffer.nodes;
      }

      const children = currentChildren();
      const targetIdx = cursorNode ? children.indexOf(cursorNode) : -1;
      const insertIndex = targetIdx < 0 ? children.length : before ? targetIdx : targetIdx + 1;
      children.splice(insertIndex, 0, ...nodesToInsert);

      if (buffer.kind === "cut") {
        buffer.parent = currentFolder();
        buffer.index = insertIndex;
      }

      cursor = insertIndex;
      render();
    }

    // Diffs the live (possibly staged-edited) tree against the
    // originalParentOf/originalIds snapshot taken by snapshotOriginal(),
    // producing the ordered list of real chrome.bookmarks calls needed to
    // bring the real tree in line with what's currently shown. This is the
    // "shadow diff" DESIGN.md calls for — deriving it from comparing two
    // tree states rather than hand-tracking a mutable operation log means
    // every composed case (delete-inside-a-since-deleted-folder, repeated
    // paste, undo, ...) resolves itself automatically: a node that isn't
    // reachable from the live tree anymore just never gets visited by the
    // walk below, full stop.
    function computeSaveOps() {
      const seenIds = new Set();
      const createOps = [];
      const moveOps = [];
      const updateOps = [];

      function walk(node, parentNode) {
        const parentRef = parentNode.__tempId || parentNode.id;
        if (node.__pendingCreate) {
          createOps.push({
            kind: "create",
            tempId: node.__tempId,
            parentId: parentRef,
            index: parentNode.children.indexOf(node),
            title: node.title || "",
            url: node.url
          });
        } else {
          seenIds.add(node.id);
          if (originalTitleOf.has(node.id) && originalTitleOf.get(node.id) !== (node.title || "")) {
            updateOps.push({ kind: "update", id: node.id, title: node.title || "" });
          }
          const currentIndex = parentNode.children.indexOf(node);
          const movedIntoPendingParent = !!parentNode.__tempId;
          const movedToDifferentRealParent = !movedIntoPendingParent && originalParentOf.get(node.id) !== parentNode.id;
          // Same real parent, but a different position within it — e.g. a
          // dd immediately followed by a p in the same folder, which is a
          // pure reorder rather than a cross-folder move. originalParentOf
          // alone can't see this (the parent id never changed), so it needs
          // its own check against originalIndexOf; without it, this class of
          // edit produced zero ops at all, silently dropped by both :w and
          // the auto-save-on-quit path, unlike a cross-folder dd+p or any
          // yy+p (which always creates a fresh node and so always registers).
          const reorderedWithinSameParent =
            !movedIntoPendingParent && !movedToDifferentRealParent && originalIndexOf.get(node.id) !== currentIndex;
          if (movedIntoPendingParent || movedToDifferentRealParent || reorderedWithinSameParent) {
            moveOps.push({
              kind: "move",
              id: node.id,
              parentId: parentRef,
              index: currentIndex
            });
          }
        }
        (node.children || []).forEach((child) => walk(child, node));
      }

      const root = folderStack[0];
      (root.children || []).forEach((child) => walk(child, root));

      // A deleted folder can still hold something being kept — move the
      // subfolders out of a folder, then delete the folder. removeTree on it
      // first would take those along (and their moves would then fail), so
      // such a folder is deleted only after the moves. Every original
      // ancestor of a kept node is one of these.
      const holdsKept = new Set();
      for (const id of seenIds) {
        for (let p = originalParentOf.get(id); p != null && !holdsKept.has(p); p = originalParentOf.get(p)) holdsKept.add(p);
      }
      // A node whose parent folder is also being deleted goes with it — no
      // separate delete (it would only fail, the node already gone).
      const deletedSet = new Set([...originalIds].filter((id) => !seenIds.has(id)));
      const deleted = [...deletedSet].filter((id) => !deletedSet.has(originalParentOf.get(id)));
      const earlyDeletes = deleted.filter((id) => !holdsKept.has(id)).map((id) => ({ kind: "delete", id }));
      const lateDeletes = deleted.filter((id) => holdsKept.has(id)).map((id) => ({ kind: "delete", id }));

      // While a late-deleted folder is still there, it sits among its
      // parent's rows and can push the moved-in rows' indices off by one.
      // Once it's gone, place that parent's moved and created rows again,
      // top to bottom, at their final indices.
      const settleParents = new Set(lateDeletes.map((op) => originalParentOf.get(op.id)));
      // settle: true — a repeat of a move or create already counted, so
      // summaries (the save dialog's counts) skip it.
      const settleOps = [...createOps.map((op) => ({ kind: "move", id: op.tempId, parentId: op.parentId, index: op.index })), ...moveOps]
        .filter((op) => settleParents.has(op.parentId))
        .sort((a, b) => a.index - b.index)
        .map((op) => ({ ...op, settle: true }));

      // Order matters: deletes of things holding nothing that's kept first
      // (harmless if redundant — background.js ignores a delete for an
      // already-gone id); creates next, in the top-down order the walk
      // above naturally produces (a folder is always visited, and therefore
      // pushed, before its children); moves next, since a move's parentId
      // may reference a folder this same batch just created; then the
      // deletes that had to wait for those moves, and the final placement.
      return [...earlyDeletes, ...createOps, ...moveOps, ...lateDeletes, ...settleOps, ...updateOps];
    }

    function saveChanges(onDone) {
      const ops = computeSaveOps();
      if (!ops.length) {
        setStatusOverride("Nothing to save.");
        if (onDone) onDone();
        return;
      }
      setStatusOverride("Saving…");
      saveInFlight = new Promise((resolveSave) => {
        chrome.runtime.sendMessage({ type: "vimscope:apply_bookmark_ops", ops }, (response) => {
          saveInFlight = null;
          if (destroyed) {
            resolveSave();
            if (onDone) onDone();
            return;
          }
          const errorCount = response?.errors?.length || 0;
          if (errorCount > 0) console.warn("Vimscope: bookmark save had errors", response.errors);
          applySaveResults(ops, response?.createdIds || {});
          setStatusOverride(errorCount > 0 ? `Saved with ${errorCount} error(s) — see console.` : "Saved.");
          render();
          resolveSave();
          if (onDone) onDone();
        });
      });
    }

    // Patches real ids onto the nodes that were just created (clearing
    // their __pendingCreate/__tempId markers) and re-baselines
    // originalParentOf/originalIds to the just-committed state — without
    // replacing folderStack or any node object. That's deliberate: every
    // existing undoStack/redoStack entry holds references to these exact
    // folder objects and their .children arrays, so leaving them alone
    // means undo/redo keeps working seamlessly across a save, including
    // undoing something that was *just* saved (computeSaveOps() on the
    // next :w correctly sees that a previously-committed node is no longer
    // reachable and generates the delete/move needed to reverse it for
    // real — undo and the staged-diff model compose for free here, no
    // special-casing needed). A node whose create failed (see errors, if
    // any) is deliberately left __pendingCreate so the next :w retries it.
    //
    // Also clears the buffer if it's a cut whose node just got deleted for
    // real (cut, never pasted anywhere, then saved) — otherwise it'd hold
    // a node object carrying an id that no longer exists in the real
    // bookmarks tree, and a later paste would silently resurrect a
    // reference to nothing.
    function applySaveResults(ops, createdIds) {
      if (buffer && buffer.kind === "cut") {
        const deletedIds = new Set(ops.filter((op) => op.kind === "delete").map((op) => op.id));
        if (buffer.nodes.some((n) => deletedIds.has(n.id))) buffer = null;
      }
      function walk(node, parent) {
        if (node.__pendingCreate && createdIds[node.__tempId] != null) {
          node.id = createdIds[node.__tempId];
          delete node.__pendingCreate;
          delete node.__tempId;
        }
        // Saved where it is now.
        if (parent && parent.id != null && node.id != null) node.parentId = parent.id;
        (node.children || []).forEach((child) => walk(child, node));
      }
      const root = folderStack[0];
      (root.children || []).forEach((child) => walk(child, root));
      snapshotOriginal(root);
    }

    function enterCommandMode() {
      // A live Shift-V block can't meaningfully keep tracking [visualAnchor,
      // cursor] once keystrokes stop being cursor motions at all (typing
      // into the cmd bar) — same reasoning as descend()/ascend()'s own
      // reset. Whatever's already selected is untouched.
      visualModeActive = false;
      cmdMode = "command";
      cmdPrefixEl.textContent = ":";
      cmdInputEl.value = "";
      cmdBarEl.style.display = "flex";
      cmdInputEl.focus();
      const CC = globalThis.VimscopeCustomCommands;
      if (CC) {
        if (!bookmarksCompleter) {
          bookmarksCompleter = CC.createCompleter({
            input: cmdInputEl,
            anchor: cmdBarEl,
            getCommands: () => bookmarksCustomCommands,
            extra: BOOKMARKS_EX_COMMANDS,
            isActive: () => cmdMode === "command" && cmdBarEl.style.display !== "none"
          });
        }
        CC.load().then((list) => {
          bookmarksCustomCommands = list;
          bookmarksCompleter.update();
        });
        bookmarksCompleter.update();
      }
    }

    // : completion (custom-commands.js) — this mode's own commands first,
    // then custom commands and steps, which run against the tab this
    // picker was opened on (background.js's runCustomCommand()).
    const BOOKMARKS_EX_COMMANDS = [
      { name: "w", detail: "save changes" },
      { name: "wq", detail: "save and close" },
      { name: "q", detail: "close" },
      { name: "q!", detail: "close, discarding changes" }
    ];
    let bookmarksCompleter = null;
    let bookmarksCustomCommands = [];

    // i — creates a new, empty bookmark folder at the cursor position in
    // the current folder, named from a quick prompt. Reuses the same
    // cmd-bar UI as `:` (just a different prefix label and a different
    // Enter handler — see handleCommandInputKey()) rather than building a
    // separate text-input surface from scratch. Blocked at the root level
    // for the same reason dd/x/D/p/P are (see atRootLevel()) — Chrome
    // rejects adding a child directly to the real tree root.
    function enterNewFolderMode() {
      if (blockedBySearch()) return;
      if (atRootLevel()) {
        setStatusOverride(
          "Can't add a folder at the top level — only Bookmarks Bar/Other Bookmarks/Mobile Bookmarks can live here"
        );
        return;
      }
      // Same reasoning as enterCommandMode()'s own reset.
      visualModeActive = false;
      cmdMode = "newFolder";
      cmdPrefixEl.textContent = "New folder:";
      cmdInputEl.value = "";
      cmdBarEl.style.display = "flex";
      cmdInputEl.focus();
    }

    // r: rename the cursor's folder or bookmark. Only a title changes, so it
    // works in search results too. Staged like any edit: u undoes it, :w
    // saves it. A task's checkbox isn't part of the name being typed.
    let renameTarget = null;
    function enterRenameMode() {
      const node = currentChildren()[cursor];
      if (!node) return;
      if (folderStack[0].children.includes(node)) {
        setStatusOverride("The top-level folders can't be renamed");
        return;
      }
      visualModeActive = false;
      renameTarget = node;
      cmdMode = "rename";
      cmdPrefixEl.textContent = "Rename:";
      cmdInputEl.value = isTask(node) || tickedByHand(node) ? stripCheckbox(node.title || "") : node.title || "";
      cmdBarEl.style.display = "flex";
      cmdInputEl.focus();
      cmdInputEl.select();
    }
    function renameNode(name) {
      const node = renameTarget;
      renameTarget = null;
      if (!node || !name) return;
      const old = node.title || "";
      const bare = stripCheckbox(old);
      const title = (isTask(node) || tickedByHand(node) ? old.slice(0, old.length - bare.length) : "") + name;
      if (title === old) return;
      stageTitles([{ node, title }]);
      setStatusOverride(`Renamed to ${name} (:w saves)`);
    }

    function exitCommandMode() {
      cmdBarEl.style.display = "none";
      bookmarksCompleter?.hide();
      container.focus();
    }

    // / and ? — a third cmd-bar purpose alongside ":" commands and "i"'s
    // new-folder prompt, ported from tabs mode's identically-named
    // function. searchKind tracks which of the two is currently being
    // typed; committedQuery/committedKind (set by commitSearchMode()) are
    // what's actually narrowing/highlighting the list once Enter is
    // pressed and the bar closes.
    function enterSearchMode(kind) {
      // Same reasoning as enterCommandMode()'s own reset.
      visualModeActive = false;
      // Only on a genuinely fresh entry from real browsing (visibleNodes
      // null) — re-opening / to edit an already-committed query leaves
      // this alone, so it still points at wherever the cursor *really*
      // was before searching began at all, not the search's own
      // already-narrowed view. See its own declaration for how this gets
      // used (Escape/q's jump-to-match, below).
      if (visibleNodes === null) {
        searchOriginPosition = { folderStack: folderStack.slice(), node: currentChildren()[cursor] ?? null };
      }
      cmdMode = "search";
      searchKind = kind;
      cmdPrefixEl.textContent = searchKeyLabel(keyTranslator, kind);
      cmdInputEl.value = committedKind === kind ? committedQuery : "";
      cmdBarEl.style.display = "flex";
      applySearch(cmdInputEl.value, searchKind);
      if (searchKind === "fuzzy") cursor = 0;
      render();
      cmdInputEl.focus();
    }

    function onSearchCmdInput() {
      applySearch(cmdInputEl.value, searchKind);
      if (searchKind === "fuzzy") cursor = 0;
      render();
    }

    function commitSearchMode() {
      committedQuery = cmdInputEl.value;
      committedKind = searchKind;
      exitCommandMode();
      applySearch(committedQuery, committedKind);
      if (committedKind === "regex") {
        jumpToNearestMatch();
      } else {
        cursor = 0;
        render();
      }
    }

    function cancelSearchMode() {
      exitCommandMode();
      applySearch(committedQuery, committedKind);
      render();
    }

    function runCommand(cmd) {
      if (cmd === "w") {
        saveChanges();
      } else if (cmd === "wq") {
        saveChanges(() => onRequestClose());
      } else if (cmd === "q") {
        requestClose({ fromQuit: true });
      } else if (cmd === "q!") {
        onRequestClose();
      } else if (cmd) {
        runCustomLine(cmd, false);
      }
    }

    // A custom command / steps. reload-all & co. come back asking first:
    // the warning goes in the command bar, and only y runs it.
    let confirmLine = null;
    function runCustomLine(cmd, confirmed) {
      setStatusOverride(`Running :${cmd}…`);
      chrome.runtime.sendMessage({ type: "vimscope:run_custom_command", line: cmd, windowId, confirmed }, (response) => {
        if (destroyed || !response) return;
        if (response.needsConfirm) {
          confirmLine = cmd;
          setStatusOverride(`⚠ ${response.warning}`);
          enterCommandMode();
          cmdMode = "confirm";
          cmdPrefixEl.textContent = "Go ahead? y/n:";
          bookmarksCompleter?.hide();
          return;
        }
        setStatusOverride(
          response.ok && response.note
            ? `:${cmd} — ${response.note}`
            : response.ok
            ? `:${cmd} done (${response.ran} step${response.ran === 1 ? "" : "s"})`
            : `:${cmd} failed — ${response.error || "unknown error"}`
        );
      });
    }

    // Creates a new, empty folder ({ title, children: [], __pendingCreate,
    // __tempId }) at the cursor position — the exact same shape
    // cloneForYank() already produces for a folder, so computeSaveOps()
    // needs no changes at all to turn this into a real chrome.bookmarks
    // folder on the next :w. Pushes an undo snapshot the same way
    // cutTargets()/pasteBuffer() do, so a fresh, empty, never-saved folder
    // is just as undoable as any other staged edit.
    function createFolder(name) {
      if (!name) return;
      if (atRootLevel()) {
        setStatusOverride(
          "Can't add a folder at the top level — only Bookmarks Bar/Other Bookmarks/Mobile Bookmarks can live here"
        );
        return;
      }
      pushUndoSnapshot([currentFolder()]);
      const node = {
        title: name,
        children: [],
        __pendingCreate: true,
        __tempId: "pending:" + ++pendingTempCounter
      };
      const children = currentChildren();
      const cursorNode = children[cursor] ?? null;
      const insertIndex = cursorNode ? children.indexOf(cursorNode) + 1 : children.length;
      children.splice(insertIndex, 0, node);
      cursor = insertIndex;
      render();
    }

    function handleCommandInputKey(event) {
      event.stopPropagation();
      if (cmdMode === "command" && bookmarksCompleter?.handleKey(event)) {
        event.preventDefault();
        return;
      }
      if (cmdMode === "search" && event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        toggleFoldersOnly();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        if (cmdMode === "search") {
          commitSearchMode();
          return;
        }
        const value = cmdInputEl.value.trim();
        const mode = cmdMode;
        exitCommandMode();
        if (mode === "newFolder") createFolder(value);
        else if (mode === "rename") renameNode(value);
        else if (mode === "renamePlacement") insertPlacement(value);
        else if (mode === "confirm") {
          const line = confirmLine;
          confirmLine = null;
          if (line && /^y(es)?$/i.test(value)) runCustomLine(line, true);
          else setStatusOverride("Cancelled");
        } else runCommand(value);
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (cmdMode === "search") {
          cancelSearchMode();
          return;
        }
        // Backing out of the rename prompt without confirming anything —
        // clear its own status-line message explicitly (setStatusOverride()
        // in enterRenamePlacementMode()), and refresh the status line right
        // away (clearStatusOverride() alone only clears the flag, not what's
        // currently painted), rather than leaving it visibly stuck showing
        // "Placing into ..." until the next keystroke happens to trigger a
        // render. Other cmd-bar modes don't get this — an error message
        // from a bad ":" command, for instance, is meant to stay legible
        // for a moment after the bar closes.
        if (cmdMode === "renamePlacement") {
          clearStatusOverride();
          updateStatus();
        }
        exitCommandMode();
      }
    }

    // Backs bare q/Esc as well as :q — warns (via the status line) instead
    // of silently discarding staged edits, and requires a second press to
    // actually close, mirroring the first-press-clears/second-press-closes
    // convention already used elsewhere in this app (tabs mode's Esc/q,
    // search-filter clearing, etc.) rather than a native confirm() dialog.
    //
    // Only warns for pending DELETIONS specifically, not moves or creates —
    // a cut-then-pasted-elsewhere node nets out to a move (computeSaveOps()
    // already reports it as one, not a delete). Nothing that existed before
    // this session is at risk from a pending move/create the way it is from
    // an unresolved dd/x/d-motion, so there's nothing to confirm — but
    // unlike the original version of this function, a pending move/create
    // is also not silently thrown away: it's auto-saved (the same
    // saveChanges() path :wq uses) before closing, since a cut-paste or
    // yank-paste is exactly the kind of edit you did on purpose and would
    // otherwise have to remember to follow up with :w for. Explicit,
    // deliberate scope: this is narrower than the original "warn on any
    // unsaved change" spec, just applied by auto-saving instead of ignoring.
    //
    // If a :w/:wq is still awaiting its chrome.runtime.sendMessage
    // round-trip, defer instead of computing the dirty-check right now —
    // otherwise a q/Esc pressed in that brief async window would see the
    // still-pending-delete pre-save state and show a confirmation warning
    // for a delete that's actually already been saved for real by the time
    // the message arrives, requiring an unnecessary second press.
    // The confirmUnsaved dialog — drawn over the whole picker (container
    // is position: relative in both overlay.js and popup.html). Keyboard:
    // ←/→/h/l/Tab move between buttons, Enter picks, s/d are shortcuts
    // for Save/Discard, Esc/q go back to editing. Clicking works too.
    // Focus deliberately stays on the picker itself (buttons are never
    // focused), so every key arrives through handleKey/handleGlobalKeydown
    // whichever embedder this is, with no native button activation to
    // double up with.
    // then(action): what happens after (opening a bookmark or folder: see
    // openThen()); without it, the quit dialog's own close.
    function openSaveDialog(ops, then) {
      const count = (kind) => ops.filter((op) => op.kind === kind && !op.settle).length;
      const parts = [
        [count("create"), "added"],
        [count("move"), "moved"],
        [count("delete"), "deleted"],
        [count("update"), "renamed or ticked"]
      ]
        .filter(([n]) => n > 0)
        .map(([n, what]) => `${n} ${what}`);

      const el = document.createElement("div");
      el.style.cssText =
        "position: absolute; inset: 0; z-index: 20; display: flex; align-items: center; " +
        "justify-content: center; background: rgba(17, 17, 27, 0.75); border-radius: inherit;";
      const box = document.createElement("div");
      box.style.cssText =
        "background: #1e1e2e; border: 1px solid #45475a; border-radius: 8px; padding: 18px 22px; " +
        "min-width: 280px; max-width: 80%; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); text-align: center;";
      const title = document.createElement("div");
      title.textContent = then ? "Save your bookmark changes before opening?" : "Save your bookmark changes?";
      title.style.cssText = "font-weight: bold; color: #cdd6f4; margin-bottom: 6px;";
      const detail = document.createElement("div");
      detail.textContent = `Unsaved: ${parts.join(", ")}`;
      detail.style.cssText = "opacity: 0.7; font-size: 0.9em; margin-bottom: 14px;";
      const row = document.createElement("div");
      row.style.cssText = "display: flex; gap: 8px; justify-content: center;";
      const hint = document.createElement("div");
      hint.textContent = "Enter to choose · s save · d discard · Esc keep editing";
      hint.style.cssText = "opacity: 0.5; font-size: 0.8em; margin-top: 12px;";

      const buttons = [
        { label: "Save", action: "save" },
        { label: "Discard", action: "discard" },
        { label: "Keep editing", action: "cancel" }
      ].map(({ label, action }, i) => {
        const button = document.createElement("button");
        button.type = "button";
        button.tabIndex = -1;
        button.textContent = label;
        button.addEventListener("mousedown", (event) => event.preventDefault());
        // Real clicks only (a made-up click never presses Save or Discard).
        button.addEventListener("click", (event) => event.isTrusted && resolveSaveDialog(action));
        button.addEventListener("mouseenter", () => {
          saveDialog.index = i;
          paintSaveDialog();
        });
        row.append(button);
        return { el: button, action };
      });

      box.append(title, detail, row, hint);
      el.append(box);
      container.append(el);
      saveDialog = { el, buttons, index: 0, then };
      paintSaveDialog();
    }

    function paintSaveDialog() {
      saveDialog.buttons.forEach(({ el, action }, i) => {
        const selected = i === saveDialog.index;
        const accent = action === "discard" ? "#f38ba8" : action === "save" ? "#a6e3a1" : "#89b4fa";
        el.style.cssText =
          "font: inherit; cursor: pointer; border-radius: 4px; padding: 5px 14px; " +
          `border: 1px solid ${selected ? accent : "#45475a"}; ` +
          `background: ${selected ? accent : "#313244"}; color: ${selected ? "#1e1e2e" : "#cdd6f4"};`;
      });
    }

    function resolveSaveDialog(action) {
      if (!saveDialog) return;
      const then = saveDialog.then;
      saveDialog.el.remove();
      saveDialog = null;
      if (then) return then(action);
      if (action === "save") saveChanges(() => onRequestClose());
      else if (action === "discard") onRequestClose();
      else render();
    }

    function handleSaveDialogKey(event) {
      event.stopPropagation();
      event.preventDefault();
      const n = saveDialog.buttons.length;
      switch (event.key) {
        case "ArrowLeft":
        case "h":
          saveDialog.index = (saveDialog.index + n - 1) % n;
          paintSaveDialog();
          break;
        case "ArrowRight":
        case "l":
        case "Tab":
          saveDialog.index = (saveDialog.index + (event.shiftKey && event.key === "Tab" ? n - 1 : 1)) % n;
          paintSaveDialog();
          break;
        case "Enter":
          resolveSaveDialog(saveDialog.buttons[saveDialog.index].action);
          break;
        case "s":
          resolveSaveDialog("save");
          break;
        case "d":
          resolveSaveDialog("discard");
          break;
        case "Escape":
        case "q":
          resolveSaveDialog("cancel");
          break;
      }
    }

    // fromQuit: an explicit q/Esc/:q, as opposed to the picker closing
    // itself after opening a bookmark or placing Ctrl+D's — only an
    // explicit quit gets the unsaved-changes dialog (confirmUnsaved).
    function requestClose({ fromQuit = false } = {}) {
      if (saveInFlight) {
        saveInFlight.then(() => {
          if (!destroyed) requestClose({ fromQuit });
        });
        return;
      }
      const ops = computeSaveOps();
      if (fromQuit && confirmUnsaved && ops.length) {
        openSaveDialog(ops);
        return;
      }
      const deleteCount = ops.filter((op) => op.kind === "delete").length;
      if (!deleteCount) {
        if (ops.length) {
          saveChanges(() => onRequestClose());
        } else {
          onRequestClose();
        }
        return;
      }
      if (pendingQuitConfirm) {
        clearTimeout(pendingQuitConfirmTimer);
        pendingQuitConfirm = false;
        onRequestClose();
        return;
      }
      pendingQuitConfirm = true;
      setStatusOverride(
        `Quitting will discard ${deleteCount} pending deletion${
          deleteCount === 1 ? "" : "s"
        } — press q/Esc again to discard, or :w to save`
      );
      pendingQuitConfirmTimer = setTimeout(() => {
        pendingQuitConfirm = false;
        clearStatusOverride();
        updateStatus();
      }, CHORD_TIMEOUT_MS * 3);
    }

    function handleKey(event) {
      if (globalThis.VimscopeKeysPanel?.takeSummaryKey?.(event)) return;
      if (saveDialog) {
        handleSaveDialogKey(event);
        return;
      }
      if (jumpHints) {
        jumpHints.handleKey(event);
        return;
      }
      if (keymapPanel) {
        keymapPanel.handleKey(event);
        return;
      }
      // Shift, Ctrl, Alt or Meta on its own is half of a key (Shift, then
      // G): never a key, so it mustn't cancel a waiting d / y / g / Z
      // (dG, yG, d5G…) the way any other key does.
      if (MODIFIER_ONLY.has(event.key)) return;
      if (donate && donate.handleKey(event)) return;
      if (repeatGuard(event, [K("cut"), K("yank")])) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event = keyTranslator.translate(event, { digitsAreCount: pendingCount !== "" || pendingOperator !== null });
      event.stopPropagation();
      scheduleIdleFill();

      // Any key other than a repeat q/Esc cancels a pending quit-confirm
      // and dismisses whatever transient status message is showing —
      // mirrors the existing pendingG-style "an unrelated key cancels the
      // pending chord" convention.
      if (event.key !== "q" && event.key !== "Escape") {
        if (pendingQuitConfirm) {
          pendingQuitConfirm = false;
          clearTimeout(pendingQuitConfirmTimer);
        }
        clearStatusOverride();
      }
      // Same idea for a pending large-folder-open confirmation: only a
      // repeat Enter (checked by identity against the same folder node in
      // activateOrOpenAll()) confirms it, anything else cancels.
      if (event.key !== "Enter" && pendingBulkOpenConfirm) {
        pendingBulkOpenConfirm = null;
        clearTimeout(pendingBulkOpenConfirmTimer);
      }
      // ...and for W's (openInNewWindow()), confirmed by a repeat W.
      if (event.key !== (pendingNewWindowCloses ? "Z" : "W") && pendingNewWindowConfirm) {
        pendingNewWindowConfirm = null;
        clearTimeout(pendingNewWindowConfirmTimer);
        updateStatus(); // drop the "press W again" line even if nothing redraws
      }
      // Same idea for a pending bulk-delete (D) confirmation: only a
      // repeat D confirms it, anything else cancels.
      if (event.key !== "D" && pendingBulkDeleteConfirm) {
        pendingBulkDeleteConfirm = false;
        clearTimeout(pendingBulkDeleteConfirmTimer);
      }

      if (pendingG) {
        pendingG = false;
        clearTimeout(pendingGTimer);
        if (event.key === "g") {
          event.preventDefault();
          jumpTop();
        }
        return;
      }

      // d/y operator+motion: dd/yy (whole cursor row), {n}dd/{n}yy and
      // d{n}j/y{n}j and d{n}k/y{n}k (n rows starting at/down/up from the
      // cursor), dgg/ygg (cursor to top inclusive) — mirrors tabs-mode's
      // own operator+motion grammar (see createPicker). An unrecognized key
      // while an operator is pending cancels it outright (matching vim: an
      // invalid motion just cancels, it doesn't also fire as if it'd been
      // pressed on its own).
      if (pendingOperator) {
        const op = pendingOperator;

        if (pendingOperatorG) {
          event.preventDefault();
          clearPendingOperator();
          if (event.key === "g") {
            if (op === "d") cutRange(0, cursor);
            else yankRange(0, cursor);
          }
          return;
        }

        if (/^[0-9]$/.test(event.key) && !(pendingOperatorCount === "" && event.key === "0")) {
          event.preventDefault();
          pendingOperatorCount += event.key;
          scheduleOperatorTimeout();
          return;
        }

        if (event.key === op) {
          event.preventDefault();
          // A truly bare dd/yy (no count typed at all) is selection-aware —
          // acts on the whole bulk selection if non-empty, same as tabs
          // mode. An explicit count ({n}dd/{n}yy) always means "act on
          // exactly n rows starting here," ignoring selection entirely —
          // same split tabs mode itself makes between bare dd/yy and its
          // own counted/ranged forms.
          if (pendingOperatorCount === "") {
            clearPendingOperator();
            if (op === "d") stageDelete();
            else stageYank();
            return;
          }
          const n = Math.max(1, parseInt(pendingOperatorCount, 10));
          clearPendingOperator();
          if (op === "d") cutRange(cursor, cursor + n - 1);
          else yankRange(cursor, cursor + n - 1);
          return;
        }

        if (event.key === "g") {
          event.preventDefault();
          pendingOperatorG = true;
          scheduleOperatorTimeout();
          return;
        }

        // dG/yG: cursor to the bottom, inclusive — or, with a count
        // (d5G/5dG), cursor to row n, either direction — dgg's mirror image.
        if (event.key === "G") {
          event.preventDefault();
          const last = currentChildren().length - 1;
          const target =
            pendingOperatorCount === "" ? last : Math.min(last, Math.max(1, parseInt(pendingOperatorCount, 10)) - 1);
          clearPendingOperator();
          if (last < 0) return;
          const [lo, hi] = [Math.min(cursor, target), Math.max(cursor, target)];
          if (op === "d") cutRange(lo, hi);
          else yankRange(lo, hi);
          return;
        }

        if (event.key === "j" || event.key === "k") {
          event.preventDefault();
          const n = pendingOperatorCount === "" ? 1 : Math.max(1, parseInt(pendingOperatorCount, 10));
          clearPendingOperator();
          const [startIdx, endIdx] = event.key === "j" ? [cursor, cursor + n] : [cursor - n, cursor];
          if (op === "d") cutRange(startIdx, endIdx);
          else yankRange(startIdx, endIdx);
          return;
        }

        event.preventDefault();
        clearPendingOperator();
        return;
      }

      if (/^[1-9]$/.test(event.key) || (pendingCount !== "" && event.key === "0")) {
        event.preventDefault();
        pendingCount += event.key;
        return;
      }
      const hadExplicitCount = pendingCount !== "";
      const count = hadExplicitCount ? Math.max(1, parseInt(pendingCount, 10)) : 1;
      pendingCount = "";

      if (event.ctrlKey && event.key === "d") {
        event.preventDefault();
        moveCursor(10);
        return;
      }
      if (event.ctrlKey && event.key === "u") {
        event.preventDefault();
        moveCursor(-10);
        return;
      }
      if (event.ctrlKey && event.key === "r") {
        event.preventDefault();
        redo();
        return;
      }
      if (event.ctrlKey && event.key === "a") {
        event.preventDefault();
        selectAllVisible();
        return;
      }

      switch (event.key) {
        case "j":
          event.preventDefault();
          moveCursor(count);
          break;
        case "k":
          event.preventDefault();
          moveCursor(-count);
          break;
        case "g":
          event.preventDefault();
          if (hadExplicitCount) {
            jumpToRowNumber(count);
          } else {
            pendingG = true;
            pendingGTimer = setTimeout(() => {
              pendingG = false;
            }, CHORD_TIMEOUT_MS);
          }
          break;
        case "G":
          event.preventDefault();
          if (hadExplicitCount) {
            jumpToRowNumber(count);
          } else {
            jumpBottom();
          }
          break;
        case "l":
          event.preventDefault();
          descend();
          break;
        case "h":
          event.preventDefault();
          ascend();
          break;
        case "d":
          event.preventDefault();
          pendingOperator = "d";
          pendingOperatorCount = hadExplicitCount ? String(count) : "";
          pendingOperatorG = false;
          scheduleOperatorTimeout();
          break;
        case "D":
          event.preventDefault();
          stageDeleteToEnd();
          break;
        case "x":
          event.preventDefault();
          stageDeleteX();
          break;
        case "y":
          event.preventDefault();
          pendingOperator = "y";
          pendingOperatorCount = hadExplicitCount ? String(count) : "";
          pendingOperatorG = false;
          scheduleOperatorTimeout();
          break;
        case "p":
          event.preventDefault();
          pasteBuffer(false);
          break;
        case "P":
          event.preventDefault();
          pasteBuffer(true);
          break;
        case " ":
          event.preventDefault();
          toggleSelected();
          break;
        case "V":
          event.preventDefault();
          // A second Shift-V leaves it, like vim's V — same as the first
          // Escape: stops extending, keeps what's selected.
          if (visualModeActive) {
            visualModeActive = false;
            visualAnchor = -1;
            visualRangeLo = -1;
            visualRangeHi = -1;
            render();
          } else enterVisualMode();
          break;
        case "i":
          event.preventDefault();
          enterNewFolderMode();
          break;
        case "r":
          event.preventDefault();
          enterRenameMode();
          break;
        case "L":
          event.preventDefault();
          pasteLinks();
          break;
        case "T":
          event.preventDefault();
          toggleTask();
          break;
        case "c":
          event.preventDefault();
          toggleDone();
          break;
        case "u":
          event.preventDefault();
          undo();
          break;
        case "w":
          event.preventDefault();
          startRowHints();
          break;
        case "?":
          event.preventDefault();
          openKeysPanel();
          break;
        case ":":
          event.preventDefault();
          enterCommandMode();
          break;
        case "/":
          event.preventDefault();
          enterSearchMode("fuzzy");
          break;
        case ">":
          event.preventDefault();
          enterSearchMode("regex");
          break;
        case "n":
          event.preventDefault();
          cycleMatch(1);
          break;
        case "N":
          event.preventDefault();
          cycleMatch(-1);
          break;
        case "o":
          event.preventDefault();
          if (!isSearchNarrowing()) navigateBmHistory(-1);
          break;
        case "O":
          event.preventDefault();
          if (!isSearchNarrowing()) navigateBmHistory(1);
          break;
        case "Enter":
          event.preventDefault();
          if (bookmarkPage) confirmPlacement();
          else activateOrOpenAll();
          break;
        case "f":
          event.preventDefault();
          toggleFoldersOnly();
          break;
        case "W":
          event.preventDefault();
          openInNewWindow();
          break;
        case "Z":
          event.preventDefault();
          openInNewWindow(true);
          break;
        case "F":
          event.preventDefault();
          toggleFoldersOnlyPreview();
          break;
        case ".":
          // After a committed search (outside Ctrl+D placement): hide or
          // show duplicate bookmarks — every row after the first with the
          // same URL.
          if (!bookmarkPage && committedQuery) {
            event.preventDefault();
            const prevNode = currentChildren()[cursor] ?? null;
            hideDuplicates = !hideDuplicates;
            applySearch(committedQuery, committedKind);
            const idx = prevNode ? currentChildren().indexOf(prevNode) : -1;
            cursor = idx >= 0 ? idx : Math.min(cursor, Math.max(0, currentChildren().length - 1));
            render();
            if (!hideDuplicates) setStatusOverride("Showing duplicate bookmarks again (. hides them)");
            else if (!dupesHidden) setStatusOverride("No duplicate bookmarks in these results (. to stop hiding them)");
            break;
          }
          // Otherwise only meaningful in Ctrl+D's placement mode.
          if (bookmarkPage) {
            event.preventDefault();
            const prevNode = currentChildren()[cursor] ?? null;
            hidePlacementBookmarks = !hidePlacementBookmarks;
            // Stays on the same node if it's still visible (always true
            // when this just revealed more rows); falls back to a clamped
            // index if the row just hidden was a non-folder one.
            const idx = prevNode ? currentChildren().indexOf(prevNode) : -1;
            cursor = idx >= 0 ? idx : Math.min(cursor, Math.max(0, currentChildren().length - 1));
            render();
          }
          break;
        case "Escape":
        case "q":
          event.preventDefault();
          // First Escape after Shift-V: stop live-extending but keep
          // whatever got selected — see closeOrClearState()'s tabs-mode
          // twin for the same two-stage idea. A second, separate Escape
          // (falling through to the branch below, now that this is false)
          // is what actually discards the selection.
          if (visualModeActive) {
            visualModeActive = false;
            visualAnchor = -1;
            visualRangeLo = -1;
            visualRangeHi = -1;
            render();
            break;
          }
          // A non-empty bulk selection and/or a committed search narrowing/
          // covering the list are cleared together, same "Escape backs out
          // one layer at a time before actually closing" convention tabs
          // mode's own closeOrClearState() already established — mirrors
          // clearCommittedFilter() there.
          //
          // Unlike the original version of this, the cursor doesn't just
          // fall back to the top of whatever folder the search started
          // from — if the row under the cursor is a nested match (found
          // via the recursive flatten, flatPathOf has an entry for it),
          // folderStack is extended with its real ancestor path first, so
          // the cursor lands on the actual node in its actual location,
          // exactly as if you'd navigated there by hand (added 2026-09-03,
          // at request). A direct child of the folder the search started
          // from (flatPathOf has no entry) needs none of this — it's
          // already sitting right there once the search clears, same as
          // before.
          if (selectedNodes.size > 0 || visibleNodes !== null) {
            const prevNode = currentChildren()[cursor] ?? null;
            const prevPath = visibleNodes && prevNode ? flatPathOf.get(prevNode) : null;
            selectedNodes.clear();
            clearSearch();
            if (prevPath && prevPath.length) folderStack.push(...prevPath);
            const idx = prevNode ? currentChildren().indexOf(prevNode) : -1;
            cursor = idx >= 0 ? idx : 0;
            // o/O history (added same day, at request) — records the jump
            // just made (from wherever the cursor really was when / or ?
            // was first pressed, to wherever it just landed) so o steps
            // back to the pre-search position and O steps forward to this
            // one again. Only when the cursor actually moved somewhere
            // (searchOriginPosition's own node differs from where we just
            // landed) — landing back on the exact same node isn't a jump
            // to remember. searchOriginPosition is null here whenever this
            // branch fired for the selection-only-clear case (no search
            // was ever active), which correctly records nothing.
            if (searchOriginPosition && searchOriginPosition.node !== prevNode) {
              recordBmJump(searchOriginPosition, { folderStack: folderStack.slice(), node: prevNode });
            }
            searchOriginPosition = null;
            render();
            break;
          }
          requestClose({ fromQuit: true });
          break;
        case "R": {
          // Regex search: show only the matches, or every row with the
          // matches marked. Works with or without a search active (it's
          // what the next > search does).
          event.preventDefault();
          regexNarrow = !regexNarrow;
          if (committedQuery && committedKind === "regex") {
            const prevNode = currentChildren()[cursor] ?? null;
            applySearch(committedQuery, committedKind);
            const idx = prevNode ? currentChildren().indexOf(prevNode) : -1;
            cursor = idx >= 0 ? idx : 0;
            render();
          } else {
            const note = regexNarrow
              ? `Regex search (${K("searchRegex")}) now shows only matches (${K("toggleRegexNarrow")} shows all)`
              : `Regex search (${K("searchRegex")}) now shows every row, matches marked (${K("toggleRegexNarrow")} shows only matches)`;
            setStatusOverride(note);
            setTimeout(() => {
              if (destroyed || statusOverride !== note) return;
              clearStatusOverride();
              updateStatus();
            }, REGEX_HINT_MS);
          }
          break;
        }
        case "Q":
          // Like q on a search, but back to the folder (and row) you were
          // on when the search began, instead of the hovered result's own
          // folder. A selection is kept.
          event.preventDefault();
          if (visibleNodes === null) {
            setStatusOverride(`${K("returnFromSearch")} goes back to where a search started — no search is active`);
            break;
          }
          {
            const origin = searchOriginPosition;
            clearSearch();
            if (origin) folderStack = origin.folderStack.slice();
            const idx = origin && origin.node ? currentChildren().indexOf(origin.node) : -1;
            cursor = idx >= 0 ? idx : 0;
            searchOriginPosition = null;
            render();
          }
          break;
      }
    }

    // Finds the path from root down to the folder with id targetId
    // (inclusive of both ends), so folderStack can be seeded several levels
    // deep instead of always just [root] — h still walks back up correctly
    // from there, same as if you'd navigated down manually. Only descends
    // into folders (node.children), never into bookmark leaves, since a
    // start "folder" can only ever be a folder. Returns null if targetId
    // isn't a folder anywhere in the tree (e.g. it was deleted since being
    // configured), so callers can fall back to the plain root.
    function findFolderPath(node, targetId) {
      if (node.id === targetId) return [node];
      for (const child of node.children || []) {
        if (!child.children) continue;
        const rest = findFolderPath(child, targetId);
        if (rest) return [node, ...rest];
      }
      return null;
    }

    function load() {
      // Sent along to open with (no "loading…", no round trip).
      // A microtask, not now: after the overlay's shown and focused, as an
      // answer would be, but before the page paints.
      if (initial?.tree) {
        gate.ready().then(() => loaded([{ tree: initial.tree }, bookmarkPage ? {} : initial.store || {}]));
        return;
      }
      Promise.all([
        gate.ready(),
        new Promise((resolve) => chrome.runtime.sendMessage({ type: "vimscope:get_bookmarks" }, resolve)),
        // Ctrl+D placement mode always starts at the true root ("all the
        // folders you have," per the request) regardless of the
        // configured normal starting folder — that setting is about where
        // you usually *work*, not where a from-scratch "pick any folder"
        // chooser should begin. Skips the storage read entirely rather
        // than reading and then ignoring it.
        bookmarkPage ? Promise.resolve({}) : chrome.storage.local.get(START_FOLDER_KEY)
      ]).then(([, response, storageResult]) => loaded([response, storageResult]));
    }
    function loaded([response, storageResult]) {
      if (destroyed) return;
      const root = response?.tree?.[0];
      if (!root) {
        statusEl.textContent = "Vimscope — bookmarks — failed to load";
        gate.reveal();
        return;
      }
      const startFolderId = storageResult[START_FOLDER_KEY];
      // A folder link clicked outside vimscope (blank.html?vimscope-link=…)
      // opens at its folder — once.
      const linkStart = !bookmarkPage && globalThis.__vimscopeLinkTarget;
      if (linkStart) globalThis.__vimscopeLinkTarget = null;
      folderStack =
        (linkStart && resolveLinkPath(root, linkStart)) || (startFolderId && findFolderPath(root, startFolderId)) || [root];
      cursor = 0;
      snapshotOriginal(root);
      render();
      gate.reveal();
      ready = true;
    }
    // Loaded and taking keys (see isReady() below).
    let ready = false;

    // Real key presses only (ctrl-bracket.js's VimscopeKeys). One wrapper
    // per handler, so destroy() removes the very listener added here.
    const realWrappers = new Map();
    const real = (fn) => {
      if (!realWrappers.has(fn)) realWrappers.set(fn, (event) => globalThis.VimscopeKeys?.isReal(event) !== false && fn(event));
      return realWrappers.get(fn);
    };
    container.addEventListener("keydown", real(handleKey));
    cmdInputEl.addEventListener("keydown", real(handleCommandInputKey));
    cmdInputEl.addEventListener("input", () => {
      if (cmdMode === "search") onSearchCmdInput();
    });
    load();
    // Rows first draws before the Ko-fi corner and the settings are in;
    // once they are, the cursor's row goes back in view (the strip under
    // the list grew, so a row scrolled to the bottom edge was half under
    // it). keepCursorInViewOnResize() covers later changes.
    gate.settled().then(() => !destroyed && scrollActiveIntoView());

    return {
      focus() {
        container.focus();
      },
      // Called directly (not via native dispatch) by global-hotkeys.js's
      // own window-capture listener when the panel's open, so this mode's
      // keybindings win the race against another extension's own
      // document-level listener (Vimium's hjkl/gg, reported live) —
      // stopPropagation() up there means the event never reaches
      // container's/cmdInputEl's own keydown listeners via normal
      // bubbling, so this replicates exactly what that bubbling would have
      // delivered: the cmd bar (`:`, `i`, `/`/`?`, the Ctrl+D rename
      // prompt) when it's open, container's vim-modal handling otherwise.
      // Keys typed before the bookmarks have loaded are held for it
      // (overlay.js's replay(), global-hotkeys.js) until this says yes.
      isReady: () => ready || destroyed,
      handleGlobalKeydown(event) {
        if (saveDialog) handleSaveDialogKey(event);
        else if (cmdBarEl.style.display !== "none") handleCommandInputKey(event);
        else handleKey(event);
      },
      destroy() {
        destroyed = true;
        stopKeepingCursorInView();
        if (keymapPanel) keymapPanel.close();
        keyTranslator.dispose();
        donate?.dispose();
        clearTimeout(pendingGTimer);
        clearTimeout(pendingOperatorTimer);
        clearTimeout(pendingQuitConfirmTimer);
        clearTimeout(pendingBulkOpenConfirmTimer);
        clearTimeout(pendingNewWindowConfirmTimer);
        clearTimeout(pendingBulkDeleteConfirmTimer);
        clearTimeout(idleFillTimer);
        cleanupFontSizing();
        container.removeEventListener("keydown", real(handleKey));
        cmdInputEl.removeEventListener("keydown", real(handleCommandInputKey));
      }
    };
  }

  function createPicker({
    container,
    mode,
    windowId,
    onRequestClose,
    displayType,
    startInSearch,
    startInInsert,
    bookmarkPage,
    // What background.js sent with vimscope:toggle to open already filled
    // ({tabs, store} or {tree, store}; see its pickerInitial()), or
    // undefined, and the picker asks for its rows itself.
    initial,
    // (mode, { bookmarkPage }) → swaps this picker for a fresh one in
    // another mode, in the same container — supplied by the embedder
    // (overlay.js, popup.js), since only it owns the container and the
    // close callback. Tabs mode's B uses it, in its "folderPicker"
    // setting, to hand its tabs to bookmarks mode's folder picker.
    onOpenMode
  }) {
    // "bookmark-page" (Ctrl+D — bookmark the current page, choose a
    // folder) is really just createBookmarksPicker() with bookmarkPage
    // set — a distinct mode string only so overlay.js's own open/toggle
    // tracking (currentMode) treats it as different from a plain
    // Ctrl+Shift+B "bookmarks" open, rather than toggling an already-open
    // regular bookmarks picker closed instead of opening fresh in
    // placement mode.
    if (mode === "bookmarks" || mode === "bookmark-page") {
      return createBookmarksPicker({ container, windowId, onRequestClose, displayType, bookmarkPage, initial });
    }

    // The window this picker was actually launched from — captured once,
    // immutable for the whole session. Needed for the active-tab-of-
    // launch-window exception (which must always mean THIS window, not
    // whichever one happens to be displayed right now) and for all-windows
    // view's header ordering (launch window always numbered 1). `windowId`
    // itself, by contrast, is reassigned in place whenever the single-
    // window view's scope changes (drilling into a header via Enter/l,
    // drilling back out via h/Ctrl-o) — every existing single-window code
    // path below already reads it fresh each time rather than caching it,
    // so reassigning it is enough to redirect all of that logic without
    // touching each call site individually.
    const gate = createStartGate(container);
    const launchWindowId = windowId;
    // §4/§13's all-windows toggle (Ctrl-o/h) — deliberately session-only,
    // not persisted: every fresh picker open always starts single-window,
    // scoped to whichever window it was launched from, regardless of
    // whatever this was left toggled to last time (changed 2026-07-14, at
    // explicit request — it originally persisted across opens via
    // chrome.storage.local). When true, allTabs/visibleTabs hold a
    // flattened mix of real tabs and window-header pseudo-rows (see
    // isHeaderRow()) instead of tabs alone.
    let allWindowsView = false;
    const keyTranslator = setUpKeyTranslator("tabs", gate);
    const K = (name) => boundKey(keyTranslator, name);
    const repeatGuard = makeRepeatGuard(globalThis.VimscopePickerKeymap);
    // " · u undoes" — or nothing, when that action's unbound.
    const keyHint = (name, what) => {
      const k = K(name);
      return k && k !== "(unbound)" && k !== "?" ? ` · ${k} ${what}` : "";
    };
    let donate = null; // setUpDonate(), once the container's filled
    let jumpHints = null;
    let keymapPanel = null;
    let hintSettings = DEFAULT_HINT_SETTINGS;
    loadHintSettings((settings) => {
      hintSettings = settings;
    });

    let allTabs = [];
    let visibleTabs = [];
    // Tabs asked to close that the browser may still list — kept out of
    // every list until it's done (see closeTargets()).
    let closedBuffer = null; // what x last closed, for p (see pasteClosed())
    const closingIds = new Set();
    let cursor = 0;
    let pendingG = false;
    let pendingGTimer = null;
    // Unified operator+motion state for d/y — dd/yy (whole cursor row),
    // d{n}j/y{n}j and d{n}k/y{n}k (n rows down/up inclusive of cursor), and
    // dgg/ygg (cursor to top inclusive), all share this one pending state
    // instead of parallel per-key mechanisms.
    let pendingOperator = null; // "d" | "y" | null
    let pendingOperatorCount = "";
    let pendingOperatorG = false; // operator + g, waiting for a second g
    let pendingOperatorTimer = null;
    let pendingCount = "";
    let buffer = null; // { kind: "yank" | "cut", items: [{tabId, url, title}], pasted? }
    let pendingCloseTabId = null;
    let flashingTabIds = new Set();
    let keepOpenAfterActivate = false;
    let relativeNumbersEnabled = false;
    let scrolloff = DEFAULT_SCROLLOFF;
    let destroyed = false;
    // A result message ("muted …", ":fresh done", "bookmarked …") that the
    // status line keeps showing for a few seconds, through the list
    // refreshes the action itself sets off — see showNote().
    let statusNote = null;
    let statusNoteTimer = null;
    function showNote(text, ms = 4000) {
      statusNote = text;
      statusEl.textContent = text;
      clearTimeout(statusNoteTimer);
      statusNoteTimer = setTimeout(() => {
        statusNote = null;
        if (!destroyed) renderList();
      }, ms);
    }
    // Same rowEls/relativeSpanEls caching as bookmarks mode — see its
    // comment for the full rationale. Populated once per renderList().
    let rowEls = [];
    let relativeSpanEls = [];
    let searchMode = false;
    let searchKind = "fuzzy"; // "fuzzy" | "regex" — kind of the search bar currently being typed into
    let committedQuery = "";
    let committedKind = "fuzzy"; // kind of the currently-active committed filter
    let matchIds = null; // Set<tabId> of current matches, or null when no filter is active
    let matchRanges = null; // Map<tabId, {title: [[s,e],...], url: [[s,e],...]}> — regex mode only
    let regexError = false;
    let selectedIds = new Set();
    // S — super search: / also searches the text on each open page.
    // pageTexts is { tabId: { key, body, keyL, bodyL } }, read when S turns
    // it on; superHits maps a tab to where its page text matched.
    let superSearch = false;
    // > regex search: mark matches in the full list (default) or show only
    // the matches. Default from the options page; R flips it here.
    let regexNarrow = false;
    const showRegexHint = regexHintTimer(() => {
      if (!destroyed) renderList();
    });
    gate.read(TABS_REGEX_NARROW_KEY).then((result) => {
      regexNarrow = result[TABS_REGEX_NARROW_KEY] === true;
    });
    // :q / :wq close tabs mode (on by default; the options page or :set).
    const TABS_QUIT_COMMANDS = ["q", "q!", "wq", "x"];
    // For the : line's Tab completion; filled once the setting's read.
    const tabsExCommands = [];
    let tabsQuit = true;
    gate.read(TABS_QUIT_KEY).then((result) => {
      tabsQuit = result[TABS_QUIT_KEY] !== false;
      if (tabsQuit) tabsExCommands.push({ name: "q", detail: "close tabs mode" }, { name: "wq", detail: "close tabs mode (there's nothing to save)" });
    });
    let pageTexts = null;
    let pageTextsUnread = 0;
    let superHits = new Map();

    // Shift-V — vim-style linewise visual select. visualModeActive is true
    // only for the "live extending" span, from the moment Shift-V is
    // pressed until the first Escape after it — j/k/etc. grow/shrink the
    // selection to cover [visualAnchor, cursor] while it's true. Once
    // false again, whatever got selected just sits there as an ordinary
    // selectedIds selection (Space can add/remove individual rows from it,
    // or another Shift-V can start a fresh, independent block that adds to
    // it too) — see closeOrClearState()'s own comment for the two-stage
    // Escape semantics, and syncVisualSelection() for the live-extend math.
    // visualRangeLo/Hi track which rows are *currently* selected because of
    // THIS block specifically (reset fresh on every new Shift-V press), so
    // moving the cursor back the other way correctly deselects rows the
    // block no longer covers instead of only ever adding.
    let visualModeActive = false;
    let visualAnchor = -1;
    let visualRangeLo = -1;
    let visualRangeHi = -1;

    // Insert-family (§4 "Insert-family" — i/I/a/A/0/$) reuses the exact same
    // search-bar DOM (searchBarEl/searchPrefixEl/searchInputEl) the fuzzy/
    // regex search modes already use, rather than a second near-identical
    // text-input surface — only the prefix label and what Enter does with
    // the typed text differ, same idea as bookmarks-mode's cmdMode sharing
    // one bar between ":" commands and "i"'s new-folder prompt. Mutually
    // exclusive with searchMode by construction: entering either moves
    // focus to searchInputEl, and container's own handleKey (where the
    // other one's trigger key lives) never fires again until Enter/Escape
    // returns focus there — see handleSearchInputKey's stopPropagation().
    let insertMode = false;
    let insertAction = null; // "i" | "I" | "a" | "A" | "0" | "$"
    let insertJumpAfter = { ...DEFAULT_INSERT_JUMP_AFTER };
    let insertSuggestionsOpenByDefault = false;

    // fzf-style suggestion preview (§4, step 11) — Ctrl-p toggles this panel
    // beneath the INSERT bar, fuzzy-matched against history + bookmarks as
    // you type. suggestionsOpen is independent of insertMode itself (Ctrl-p
    // can be off while typing, e.g. if you already know the exact URL) and
    // is always reset closed on both entry and exit of insert mode so state
    // never leaks between one insert session and the next.
    let suggestionsOpen = false;
    // Set once Ctrl-p is pressed in the current insert session, so the
    // late-loading default above never overrides an explicit toggle.
    let insertSuggestionsToggled = false;
    let suggestions = []; // [{title, url, source: "history" | "bookmark"}], ranked
    let suggestionCursor = -1; // -1: nothing highlighted, Enter falls through to literal text
    // Bumped on every updateSuggestions() call and captured per in-flight
    // request; a response is discarded if a newer request has since started,
    // so a slow reply to an earlier keystroke can't clobber a later one's
    // results (chrome.runtime.sendMessage responses aren't guaranteed to
    // arrive in the order they were sent).
    let suggestionRequestSeq = 0;
    // The bookmarks tree is fetched and flattened once per picker session
    // (first Ctrl-p press), then reused — same "fetch once, filter locally"
    // reasoning bookmarks mode itself uses for chrome.bookmarks.getTree().
    let bookmarksFlatCache = null;

    // True while a D awaits a second D to confirm closing
    // bulkCloseConfirmThreshold or more tabs at once — options-page
    // setting, mirroring bookmarks-mode's own bulkDeleteConfirmThreshold
    // for its D. pendingBulkCloseConfirmCount remembers the count from the
    // first press so the confirmation label in the status line stays
    // accurate even though the underlying list can't change while this is
    // pending (no other action is possible until it resolves or cancels).
    let bulkCloseConfirmThreshold = DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD;
    let pendingBulkCloseConfirm = false;
    let pendingBulkCloseConfirmCount = 0;
    let pendingBulkCloseConfirmTimer = null;

    // o/O tab-activation history navigation (vim-jumplist style — see
    // background.js's chrome.tabs.onActivated listener for how this window's
    // history log is built). Fetched lazily, once per picker session, on the
    // first o/O press — tabHistoryList is null until then. tabHistoryIndex
    // points at whichever entry the cursor is currently "on" within that
    // log; initialized to the last (most recent) entry, which is normally
    // the tab you were on when you opened the picker, so the very first o
    // press correctly lands one step BEFORE that rather than on it.
    let tabHistoryList = null;
    let tabHistoryIndex = -1;

    gate.read(KEEP_OPEN_KEY).then((result) => {
      keepOpenAfterActivate = !!result[KEEP_OPEN_KEY];
    });
    gate.read(INSERT_JUMP_KEY).then((result) => {
      insertJumpAfter = { ...DEFAULT_INSERT_JUMP_AFTER, ...(result[INSERT_JUMP_KEY] || {}) };
    });
    gate.read(INSERT_SUGGESTIONS_OPEN_KEY).then((result) => {
      insertSuggestionsOpenByDefault = !!result[INSERT_SUGGESTIONS_OPEN_KEY];
      // A picker opened straight into insert (startInInsert) can get there
      // before this loads — catch it up, unless Ctrl-p was already used.
      if (insertSuggestionsOpenByDefault && insertMode && !suggestionsOpen && !insertSuggestionsToggled) {
        toggleSuggestions();
      }
    });
    gate.read(BULK_CLOSE_CONFIRM_THRESHOLD_KEY).then((result) => {
      bulkCloseConfirmThreshold =
        Number.isFinite(result[BULK_CLOSE_CONFIRM_THRESHOLD_KEY]) && result[BULK_CLOSE_CONFIRM_THRESHOLD_KEY] > 0
          ? result[BULK_CLOSE_CONFIRM_THRESHOLD_KEY]
          : DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD;
    });
    gate.read(RELATIVE_NUMBERS_KEY).then((result) => {
      relativeNumbersEnabled = !!result[RELATIVE_NUMBERS_KEY];
      renderList();
    });
    gate.read(RELATIVE_NUMBER_COLOR_KEY).then((result) => {
      const color = result[RELATIVE_NUMBER_COLOR_KEY] || DEFAULT_RELATIVE_NUMBER_COLOR;
      container.style.setProperty("--vimscope-relative-number-color", color);
    });
    gate.read(SELECTION_COLOR_KEY).then((result) => {
      const color = result[SELECTION_COLOR_KEY] || DEFAULT_SELECTION_COLOR;
      container.style.setProperty("--vimscope-selection-color", color);
    });
    gate.read(WIDTH_PERCENT_KEY).then((result) => {
      const pct =
        Number.isFinite(result[WIDTH_PERCENT_KEY]) && result[WIDTH_PERCENT_KEY] > 0
          ? result[WIDTH_PERCENT_KEY]
          : DEFAULT_WIDTH_PERCENT;
      container.style.setProperty("--vimscope-picker-width", `${pct}vw`);
    });
    gate.read(HEIGHT_PERCENT_KEY).then((result) => {
      const pct =
        Number.isFinite(result[HEIGHT_PERCENT_KEY]) && result[HEIGHT_PERCENT_KEY] > 0
          ? result[HEIGHT_PERCENT_KEY]
          : DEFAULT_HEIGHT_PERCENT;
      container.style.setProperty("--vimscope-picker-height", `${pct}vh`);
    });
    const cleanupFontSizing = setUpFontSizing(container, gate, initial?.zoom);
    gate.read(SCROLLOFF_KEY).then((result) => {
      scrolloff =
        Number.isFinite(result[SCROLLOFF_KEY]) && result[SCROLLOFF_KEY] >= 0
          ? result[SCROLLOFF_KEY]
          : DEFAULT_SCROLLOFF;
      // Drawn already (Rows first): scrolled with the default, so again
      // with yours.
      if (!destroyed) scrollActiveIntoView();
    });

    setHTML(
      container,
      `
      <div class="status">Vimscope — ${escapeHtml(mode)} — loading…</div>
      <div class="search-bar" style="display:none">
        <span class="search-prefix">/</span>
        <input class="search-input" type="text" autocomplete="off" spellcheck="false" />
        <div class="suggestions-panel" style="display:none"></div>
      </div>
      <div class="list"></div>
      <div class="bm-detail tabs-detail" style="display:flex;align-items:center;gap:10px"><div style="flex:1 1 auto;min-width:0"><div class="bm-detail-text"></div><div class="vimscope-delete-notice" role="status" hidden></div></div></div>
    `
    );
    // The bottom strip, like bookmarks mode's: the cursor row's full title
    // and URL (renderDetail()), and the Ko-fi button at its right end.
    const tabsDetailEl = container.querySelector(".tabs-detail .bm-detail-text");
    donate = setUpDonate(keyTranslator, container.querySelector(".tabs-detail"), undefined, gate);
    const statusEl = container.querySelector(".status");
    const searchBarEl = container.querySelector(".search-bar");
    const searchPrefixEl = container.querySelector(".search-prefix");
    const searchInputEl = container.querySelector(".search-input");
    const suggestionsPanelEl = container.querySelector(".suggestions-panel");
    const listEl = container.querySelector(".list");
    const stopKeepingCursorInView = keepCursorInViewOnResize(listEl, () => !destroyed && scrollActiveIntoView());
    watchTabFavicons(listEl);

    // B's folder-name prompt (see startBookmarkTabs()) — a second bar
    // reusing .search-bar/.search-prefix/.search-input's existing styling,
    // built here (after the querySelector()s above, so none of them can
    // pick it up instead of the real search bar) and placed right under
    // the status line.
    const folderNameBarEl = document.createElement("div");
    folderNameBarEl.className = "search-bar";
    folderNameBarEl.style.display = "none";
    const folderNamePrefixEl = document.createElement("span");
    folderNamePrefixEl.className = "search-prefix";
    folderNamePrefixEl.textContent = "New folder name:";
    const folderNameInputEl = document.createElement("input");
    folderNameInputEl.className = "search-input";
    folderNameInputEl.type = "text";
    folderNameInputEl.autocomplete = "off";
    folderNameInputEl.spellcheck = false;
    folderNameBarEl.append(folderNamePrefixEl, folderNameInputEl);
    statusEl.after(folderNameBarEl);

    // Click (not per-row listeners, which render() would tear down and
    // rebuild every keystroke) — event delegation on the one panel element,
    // which survives across renderSuggestions()'s setHTML calls.
    suggestionsPanelEl.addEventListener("click", (event) => {
      // Real clicks only (see the save dialog's buttons).
      if (!event.isTrusted) return;
      const row = event.target.closest(".row");
      if (!row) return;
      suggestionCursor = Number(row.dataset.suggestionIndex);
      commitInsert();
    });

    // Fuzzy (/) narrows the visible list to matches, fzf-style — re-sorted
    // by score, cursor jumps to the best match. Regex (?) is the vim-style
    // complement: it does NOT narrow anything — the full list stays as-is,
    // matches are just marked (matchIds) so n/N can jump between them and
    // rows can be highlighted, mirroring real vim /pattern search instead
    // of a fuzzy-finder filter.
    function applySearch(query, kind) {
      regexError = false;
      matchRanges = null;
      superHits = new Map();
      if (!query) {
        visibleTabs = allTabs;
        matchIds = null;
        return;
      }

      if (kind === "regex") {
        // Non-narrowing — headers stay visible right alongside everything
        // else, same as any tab that isn't a match; isHeaderRow() skips
        // them from ever being tested/added to matchIds (no title/url of
        // their own to match against anyway).
        visibleTabs = allTabs;
        const testRe = compileRegex(query, "i");
        if (!testRe) {
          regexError = true;
          matchIds = new Set();
          return;
        }
        matchIds = new Set();
        matchRanges = new Map();
        for (const t of allTabs) {
          if (isHeaderRow(t)) continue;
          const title = t.title || "";
          const url = searchUrlOf(t);
          if (!testRe.test(`${title} ${url}`)) continue;
          matchIds.add(t.id);
          matchRanges.set(t.id, {
            title: findMatchRanges(compileRegex(query, "gi"), title),
            url: findMatchRanges(compileRegex(query, "gi"), url)
          });
        }
        if (regexNarrow) {
          // Same as fuzzy's all-windows rebuild: a window header stays only
          // while one of its tabs matches, with its count updated.
          const counts = new Map();
          for (const tab of allTabs) {
            if (!isHeaderRow(tab) && matchIds.has(tab.id)) counts.set(tab.windowId, (counts.get(tab.windowId) || 0) + 1);
          }
          visibleTabs = allTabs
            .filter((row) => (isHeaderRow(row) ? counts.has(row.windowId) : matchIds.has(row.id)))
            .map((row) => (isHeaderRow(row) ? { ...row, tabCount: counts.get(row.windowId) } : row));
        }
        return;
      }

      const scored = [];
      superHits = new Map();
      for (const tab of allTabs) {
        if (isHeaderRow(tab)) continue;
        const haystack = `${tab.title || ""} ${searchUrlOf(tab)}`;
        if (superSearch) {
          const r = superScore(query, haystack, pageTexts && pageTexts[tab.id]);
          if (!r) continue;
          if (r.hit) superHits.set(tab.id, r.hit);
          scored.push({ tab, score: r.score });
          continue;
        }
        const score = fuzzyScore(query, haystack);
        if (score !== null) scored.push({ tab, score });
      }
      scored.sort((a, b) => b.score - a.score);
      const matchedTabs = scored.map((s) => s.tab);
      matchIds = new Set(matchedTabs.map((t) => t.id));

      if (!allWindowsView) {
        visibleTabs = matchedTabs;
        return;
      }
      // All-windows view: a header survives the fuzzy narrow only if its
      // own window still has at least one matching tab underneath it —
      // otherwise every header would just vanish outright (headers never
      // match anything themselves, having no title/url), losing the
      // grouping that's the entire point of this view. Rebuilt in the
      // original window order (launch window first), not reshuffled by
      // score — only the tabs *within* each surviving window are
      // re-sorted best-match-first.
      const matchedByWindow = new Map();
      for (const tab of matchedTabs) {
        if (!matchedByWindow.has(tab.windowId)) matchedByWindow.set(tab.windowId, []);
        matchedByWindow.get(tab.windowId).push(tab);
      }
      const rebuilt = [];
      for (const row of allTabs) {
        if (!isHeaderRow(row)) continue;
        const tabs = matchedByWindow.get(row.windowId);
        if (!tabs || !tabs.length) continue;
        rebuilt.push({ ...row, tabCount: tabs.length });
        rebuilt.push(...tabs);
      }
      visibleTabs = rebuilt;
    }

    // Fuzzy search always wants the cursor on the best (topmost) match —
    // but in all-windows view, index 0 of a freshly-narrowed visibleTabs
    // can be a window header (applySearch() always emits a header
    // immediately followed by its own window's matches, never an empty
    // one), which isn't a real match to land on. Used everywhere a fuzzy
    // filter resets the cursor to "the top."
    function firstNonHeaderIndex() {
      const idx = visibleTabs.findIndex((row) => !isHeaderRow(row));
      return idx >= 0 ? idx : 0;
    }

    // The first tab of the list, or of its window (all windows view).
    // A window's header row counts as its top too, when the tutor's goal
    // says the top counts (goalAfterTop): the very first row, or the
    // header of the window the goal-after tab is in (vt2's window).
    function isTopTabRow(i) {
      const row = visibleTabs[i];
      if (row && isHeaderRow(row)) return tutorHeaderCounts(i);
      return !!row && (i === 0 || isHeaderRow(visibleTabs[i - 1]));
    }
    function tutorHeaderCounts(i) {
      if (!tutorGoal || !tutorGoal.goalAfterTop || !tutorGoal.goalAfter) return false;
      if (i === 0) return true;
      for (let j = i + 1; j < visibleTabs.length && !isHeaderRow(visibleTabs[j]); j++) {
        const t = visibleTabs[j];
        if ((t.target || t.url) === tutorGoal.goalAfter) return true;
      }
      return false;
    }

    function renderList() {
      // The tutor: opened (or moved by a refresh) onto the row its goal
      // waits for.
      const tutorAt = visibleTabs[cursor];
      if (tutorAt) tutorCursorOn(isHeaderRow(tutorAt) ? "" : tutorAt.target || tutorAt.url, isTopTabRow(cursor));
      if (!visibleTabs.length) {
        setHTML(listEl, `<div class="empty">No tabs</div>`);
        rowEls = [];
        relativeSpanEls = [];
      } else {
        // The tutor's marks: how many rows with each address came before.
        const tutorSeen = new Map();
        setHTML(
          listEl,
          visibleTabs
            .map((tab, index) => {
              if (isHeaderRow(tab)) {
                const relativeHtml = relativeNumbersEnabled ? `<span class="rownum relative"></span>` : "";
                const label =
                  (tab.windowNumber != null ? `Window ${tab.windowNumber}` : "Window") +
                  ` — ${tab.tabCount} tab${tab.tabCount === 1 ? "" : "s"}` +
                  (tab.windowName ? ` — ${tab.windowName}` : "");
                // The tutor: HOVER on it, when it counts as the top.
                const headerMark = isTopTabRow(index) ? tutorMarkFor("window-header", 0, false, true) : null;
                return `
                <div class="row window-header${index === cursor ? " active" : ""}${headerMark ? " tutor-mark tutor-" + headerMark.kind : ""}" data-index="${index}">
                  ${relativeHtml}
                  <span class="rownum">${index + 1}</span>
                  ${headerMark ? tutorMarkTag(headerMark) : ""}<span class="window-header-label">${escapeHtml(label)}</span>
                </div>
              `;
              }
              // The site's own icon, or the browser's saved copy when it has
              // none or it's blocked from this page — see tabFaviconSrc().
              // data-page-url: what the fallback is looked up by.
              // NOT loading="lazy" — tried that here too, but it behaved
              // unreliably in this content-script-overlay/Shadow DOM
              // context (favicons intermittently never loading at all,
              // stuck showing the browser's broken-image glyph). Tab
              // counts are typically small enough that eager loading here
              // was never the actual bottleneck anyway — see bookmarks
              // mode's viewport-bounded favicon loader for where that
              // complexity is actually warranted (747-item folders).
              const favicon = `<img class="favicon" src="${escapeHtml(tabFaviconSrc(tab))}" data-page-url="${escapeHtml(tab.url)}" />`;
              // Reflects whichever kind is CURRENTLY active — the kind being typed
              // (searchMode) if a search bar is open, otherwise the committed one.
              // Using committedKind alone here was the bug: it doesn't update until
              // Enter is pressed, so live typing never got highlighted the first time
              // you searched (only once a regex search had already been committed
              // before, from an earlier session in the picker).
              const regexActive = (searchMode ? searchKind : committedKind) === "regex";
              const isMatch = regexActive && matchIds && matchIds.has(tab.id);
              // Dimmed only while it'd close on leaving: once pasted it's
              // kept (still in the buffer, so p can move it again).
              const isCut = buffer?.kind === "cut" && !buffer.pasted && buffer.items.some((i) => i.tabId === tab.id);
              // A pasted cut: kept, but still in the buffer (p/P moves it
              // again) — a dashed teal outline and "in buffer", not the cut dimming.
              const inBuffer = buffer?.kind === "cut" && buffer.pasted && buffer.items.some((i) => i.tabId === tab.id);

              const classes = ["row"];
              if (index === cursor) classes.push("active");
              if (pendingCloseTabId === tab.id) classes.push("pending");
              if (isCut) classes.push("cut");
              if (inBuffer) classes.push("in-buffer");
              if (flashingTabIds.has(tab.id)) classes.push("flash");
              if (tab.active) classes.push("current-tab");
              if (selectedIds.has(tab.id)) classes.push("selected");
              if (isMatch) classes.push("match");
              // Not loaded: a cached placeholder, or asleep — dimmed, with a tag.
              if (tab.load) classes.push("unloaded");
              if (tab.load && unloadedLook.vimscopeDimUnloadedIcons) classes.push("dim-icon");
              if (tab.load && unloadedLook.vimscopeDimUnloadedTitles) classes.push("dim-title");
              const markUrl = tab.target || tab.url;
              const nth = tutorSeen.get(markUrl) || 0;
              tutorSeen.set(markUrl, nth + 1);
              const mark = tutorMarkFor(markUrl, nth, selectedIds.has(tab.id), isTopTabRow(index));
              const goal = mark && mark.kind === "goal";
              if (mark) classes.push("tutor-mark", "tutor-" + mark.kind);

              // Left blank here, filled in by updateRelativeNumbers() (viewport-
              // bounded) right after render — see bookmarks mode's renderRow for
              // the full rationale.
              const relativeHtml = relativeNumbersEnabled ? `<span class="rownum relative"></span>` : "";

              const markers = [];
              if (pendingCloseTabId === tab.id) markers.push(`pending close — pick a replacement, or ${K("pasteAfter")}/${K("pasteBefore")} to move`);
              if (isCut) markers.push("cut");
              if (inBuffer) markers.push(`in buffer — ${K("pasteAfter")}/${K("pasteBefore")} moves it again`);
              const markerHtml = markers.length
                ? `<span class="marker">${escapeHtml(markers.join(" · "))}</span>`
                : "";

              const ranges = isMatch && matchRanges ? matchRanges.get(tab.id) : null;
              // A loaded goal tab says "🎯 GOAL · …" in its own title: the tag
              // says that already.
              const titleText = (mark && tab.title ? tab.title.replace(/^[🎯✖↻☐][^·]*·\s*/u, "") : tab.title) || tab.target || tab.url;
              const titleHtml = ranges
                ? highlightRanges(titleText, tab.title ? ranges.title : ranges.url)
                : escapeHtml(titleText);
              const hit = !ranges && superHits.get(tab.id);
              const urlHtml = hit
                ? snippetHtml(hit)
                : ranges
                ? highlightRanges(searchUrlOf(tab), ranges.url)
                : escapeHtml(tab.shownUrl || tab.target || tab.url);
              const loadHtml = tab.load && unloadedLook.vimscopeUnloadedTag
                ? `<span class="load-tag ${tab.load}" title="${tab.load === "cached" ? "Cached: not loaded yet — loads when you go to it" : "Asleep: unloaded by the browser — reloads when you go to it"}">${tab.load}</span>`
                : "";

              // Chrome's own tab-strip speaker icon — a plain inline SVG
              // (Material Design's "volume_up" glyph) rather than a
              // Unicode/emoji character, so it renders as a crisp,
              // consistently-colored vector at any size instead of
              // depending on the OS's emoji font.
              // Muted wins over playing: Material's "volume_off", tinted.
              const audioHtml = tab.muted
                ? `<svg class="audio-indicator muted" viewBox="0 0 24 24" width="12" height="12" aria-label="muted"><path fill="currentColor" d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>`
                : tab.audible
                ? `<svg class="audio-indicator" viewBox="0 0 24 24" width="12" height="12" aria-label="playing audio"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.26 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`
                : "";

              return `
              <div class="${classes.join(" ")}" data-index="${index}">
                ${relativeHtml}
                <span class="rownum">${index + 1}</span>
                <span class="current-indicator">${tab.active ? "●" : ""}</span>
                ${favicon}
                ${audioHtml}
                ${loadHtml}
                ${mark ? tutorMarkTag(mark) : ""}
                <span class="title">${titleHtml}</span>
                <span class="url${hit ? " page-snippet" : ""}">${urlHtml}</span>
                ${markerHtml}
              </div>
            `;
            })
            .join("")
        );
        rowEls = Array.from(listEl.children);
        // Sized but empty — filled lazily by getRelativeSpan() below, on
        // first actual use, instead of querySelector-ing every row up
        // front (see bookmarks mode's render() for the full rationale).
        relativeSpanEls = relativeNumbersEnabled ? new Array(rowEls.length) : [];
      }

      let filterLabel = "";
      if (searchMode) {
        if (searchKind === "regex" && regexError) {
          filterLabel = " — invalid regex";
        } else {
          const n = matchIds ? matchIds.size : visibleTabs.length;
          filterLabel = ` — ${n} match${n === 1 ? "" : "es"}`;
        }
      } else if (committedQuery) {
        const prefix = searchKeyLabel(keyTranslator, committedKind);
        const n = matchIds ? matchIds.size : visibleTabs.length;
        filterLabel = ` — filter ${prefix}${committedQuery} (${n} match${n === 1 ? "" : "es"})`;
      }
      const regexOn = (searchMode ? searchKind : committedQuery ? committedKind : null) === "regex";
      if (showRegexHint(regexOn ? String(regexNarrow) : null)) {
        filterLabel += regexNarrow ? ` — only matches shown (${K("toggleRegexNarrow")} shows all)` : ` — ${K("toggleRegexNarrow")} shows only matches`;
      }
      const selectionLabel = selectedIds.size > 0 ? ` — ${selectedIds.size} selected` : "";
      const bufferLabel = closedBuffer
        ? ` — buffer: closed (${closedBuffer.before.length + closedBuffer.after.length})`
        : buffer
          ? ` — buffer: ${buffer.kind} (${buffer.items.length})`
          : "";
      const pendingLabel = pendingCloseTabId != null ? ` — pending close (pick a replacement, or ${K("pasteAfter")}/${K("pasteBefore")} to move)` : "";
      const pendingCloseAllLabel = pendingBulkCloseConfirm
        ? ` — press ${K("closeToEnd")} again to close ${pendingBulkCloseConfirmCount} tabs, or any other key to cancel`
        : "";
      // Real tab count only — allTabs.length would otherwise also count
      // window-header rows in all-windows view.
      const realTabCount = allTabs.filter((t) => !isHeaderRow(t)).length;
      const scopeLabel = allWindowsView ? " (all windows)" : "";
      const superLabel = !superSearch
        ? ""
        : !pageTexts
        ? " — reading open pages…"
        : pageTextsUnread
        ? ` — ${pageTextsUnread} page${pageTextsUnread === 1 ? "" : "s"} not read (asleep or browser pages)`
        : "";
      statusEl.textContent = statusNote
        ? statusNote
        : `Vimscope — ${mode}${scopeLabel} — ${realTabCount} tab${
            realTabCount === 1 ? "" : "s"
          }${filterLabel}${superLabel}${selectionLabel}${bufferLabel}${pendingLabel}${pendingCloseAllLabel}`;
      paintVisualIndicator(statusEl, listEl, visualModeActive, { superSearch });
      scrollActiveIntoView();
      updateRelativeNumbers(); // fills in the blank spans left above, viewport-bounded
      renderDetail();
    }

    // Vim-style scrolloff (options-page setting, shared with bookmarks
    // mode's own copy of this same logic) — see computeScrolloffScrollTop()
    // for the actual math, including how a large value degrades into
    // "always centered" on its own. Falls back to a plain
    // scrollIntoView({block:'nearest'}) when scrolloff is 0 (the default),
    // leaving that original behavior completely unchanged.
    function scrollActiveIntoView() {
      const el = rowEls[cursor];
      if (!el) return;
      // Skips straight to scrollIntoView when scrolloff is off (the
      // default) without ever calling measureOffsetTop() — that forces a
      // synchronous layout read, no reason to pay for it on every single
      // cursor move when the result would just be discarded anyway.
      if (scrolloff <= 0) {
        el.scrollIntoView({ block: "nearest" });
        return;
      }
      const rowH = el.offsetHeight;
      const newScrollTop = computeScrolloffScrollTop(
        measureOffsetTop(el, listEl),
        rowH,
        listEl.scrollHeight,
        listEl.clientHeight,
        scrolloff,
        listEl.scrollTop,
        rowH
      );
      if (newScrollTop === null) el.scrollIntoView({ block: "nearest" });
      else listEl.scrollTop = newScrollTop;
    }

    // Lazily resolves and caches a row's relative-number span on first
    // request, instead of every row being queried up front at render time.
    function getRelativeSpan(i) {
      if (relativeSpanEls[i] === undefined) {
        relativeSpanEls[i] = rowEls[i]?.querySelector(".rownum.relative") || null;
      }
      return relativeSpanEls[i];
    }

    // Relative numbers change on every row on every cursor move, but a
    // row's number is only useful while actually visible — so rather than
    // touching all of relativeSpanEls (a cost that still scales with total
    // list size even without any DOM search), only the rows within the
    // current scroll viewport (plus a small buffer for smoothness) get
    // updated. Must run AFTER the scroll happens so the viewport math
    // reflects where the list just scrolled to.
    function updateRelativeNumbers() {
      if (!relativeNumbersEnabled || !relativeSpanEls.length) return;
      const rowH = rowEls[0]?.offsetHeight;
      if (!rowH) return;
      const buffer = 15;
      const startIdx = Math.max(0, Math.floor(listEl.scrollTop / rowH) - buffer);
      const endIdx = Math.min(
        relativeSpanEls.length - 1,
        Math.ceil((listEl.scrollTop + listEl.clientHeight) / rowH) + buffer
      );
      for (let i = startIdx; i <= endIdx; i++) {
        const span = getRelativeSpan(i);
        if (span) span.textContent = Math.abs(i - cursor);
      }
    }

    // Fast path for pure cursor movement: nothing else in a row's markup
    // (favicon, title, url, cut/pending/flash/selected/match styling)
    // depends on `cursor` — only .active and the relative-number text do —
    // so toggling those directly avoids rebuilding every row (and every
    // favicon <img>, which is what was causing the visible flicker/refetch
    // specifically on rows whose favicon had failed to load: recreating the
    // <img> element on every keystroke re-triggered a fresh, and often
    // freshly-failing, image request instead of just reusing the one
    // already sitting in the DOM). Nothing in the status bar depends on
    // cursor either, so it's untouched here. Rows are looked up in the
    // rowEls cache (array index, O(1)) rather than queried from the DOM.
    function updateCursor(prevCursor) {
      if (prevCursor === cursor) return;
      // The tutor: on the row its goal waits for: the goal shows now.
      const tutorHere = visibleTabs[cursor];
      if (tutorHere && tutorCursorOn(isHeaderRow(tutorHere) ? "" : tutorHere.target || tutorHere.url, isTopTabRow(cursor))) return void renderList();
      // A live Shift-V block needs its selection re-synced on every move —
      // syncVisualSelection() calls renderList() itself (the .selected
      // class change means the fast path below isn't enough), which
      // already includes everything the fast path would have done
      // (.active, scroll-into-view, relative numbers), so there's nothing
      // left for the fast path to add here.
      if (visualModeActive) {
        syncVisualSelection();
        return;
      }
      const prevEl = rowEls[prevCursor];
      const nextEl = rowEls[cursor];
      if (prevEl) prevEl.classList.remove("active");
      if (nextEl) nextEl.classList.add("active");
      if (nextEl) scrollActiveIntoView();
      updateRelativeNumbers();
      renderDetail();
    }

    // The bottom strip's text: the hovered tab's full title, and its URL on
    // the line below (a window header: its label and the window's name).
    function renderDetail() {
      const row = visibleTabs[cursor];
      let title = "—";
      let sub = "";
      if (row && isHeaderRow(row)) {
        title = (row.windowNumber != null ? `Window ${row.windowNumber}` : "Window") + ` — ${row.tabCount} tab${row.tabCount === 1 ? "" : "s"}`;
        sub = row.windowName || "";
      } else if (row) {
        title = row.title || row.target || "(untitled)";
        sub = row.target || row.url || "";
        if (row.load === "cached") sub = `cached, not loaded yet · ${sub}`;
        else if (row.load === "asleep") sub = `asleep, reloads when you go to it · ${sub}`;
      }
      setHTML(
        tabsDetailEl,
        `<div class="bm-detail-title">${escapeHtml(title)}</div><div class="bm-detail-url">${escapeHtml(sub) || "&nbsp;"}</div>`
      );
      tabsDetailEl.title = sub ? `${title}\n${sub}` : title;
    }

    function moveCursor(delta) {
      if (!visibleTabs.length) return;
      const prev = cursor;
      cursor = Math.max(0, Math.min(visibleTabs.length - 1, cursor + delta));
      updateCursor(prev);
    }

    function jumpTop() {
      if (!visibleTabs.length) return;
      const prev = cursor;
      cursor = 0;
      updateCursor(prev);
    }

    function jumpBottom() {
      if (!visibleTabs.length) return;
      const prev = cursor;
      cursor = visibleTabs.length - 1;
      updateCursor(prev);
    }

    function jumpToRowNumber(n) {
      if (!visibleTabs.length) return;
      const prev = cursor;
      cursor = Math.max(0, Math.min(visibleTabs.length - 1, n - 1));
      updateCursor(prev);
    }

    function jumpToActiveTab() {
      const idx = visibleTabs.findIndex((t) => t.active);
      if (idx < 0) return;
      const prev = cursor;
      cursor = idx;
      updateCursor(prev);
    }

    // Lazily fetches this window's tab-activation history log (see
    // background.js) once per picker session — o/O just reuse the same
    // in-memory list/pointer on every subsequent press rather than
    // re-fetching, since nothing else can activate a different tab while
    // this modal picker has the keyboard's attention.
    async function ensureTabHistoryLoaded() {
      if (tabHistoryList) return;
      const result = await chrome.storage.session.get(TAB_HISTORY_KEY);
      const all = result[TAB_HISTORY_KEY] || {};
      tabHistoryList = all[String(windowId)] || [];
      tabHistoryIndex = tabHistoryList.length - 1;
    }

    // o (direction -1) steps back to the previous tab you were actually on;
    // O (direction +1) steps forward again — a vim-jumplist-style history,
    // not a jumplist built from moves inside the picker itself. Walks past
    // any logged tab that's since been closed (or is currently filtered out
    // of visibleTabs by an active search) rather than stopping there, since
    // landing the cursor on a row that doesn't exist wouldn't make sense.
    // Deliberately does NOT wrap — running past either end of the log is a
    // no-op, leaving tabHistoryIndex right where it was, so the next press
    // in the opposite direction still resumes from the last real position.
    async function navigateHistory(direction) {
      await ensureTabHistoryLoaded();
      if (destroyed || !tabHistoryList.length) return;
      let i = tabHistoryIndex + direction;
      while (i >= 0 && i < tabHistoryList.length) {
        const idx = visibleTabs.findIndex((t) => t.id === tabHistoryList[i].tabId);
        if (idx >= 0) {
          tabHistoryIndex = i;
          const prev = cursor;
          cursor = idx;
          updateCursor(prev);
          return;
        }
        i += direction;
      }
    }

    // Cycles the cursor among matchIds specifically (skipping non-matching
    // rows), with wraparound — this is what makes n/N meaningfully distinct
    // from j/k, and is essential for regex mode, where the list isn't
    // narrowed at all so most rows aren't matches. Falls back to plain
    // wraparound-cycle-everything when no filter is active.
    function cycleMatch(direction) {
      if (!visibleTabs.length) return;
      const n = visibleTabs.length;
      const prev = cursor;
      if (matchIds && matchIds.size > 0) {
        for (let i = 1; i <= n; i++) {
          const idx = (((cursor + direction * i) % n) + n) % n;
          if (matchIds.has(visibleTabs[idx].id)) {
            cursor = idx;
            updateCursor(prev);
            return;
          }
        }
        return;
      }
      cursor = ((cursor + direction) % n + n) % n;
      updateCursor(prev);
    }

    // Used right after committing a regex (?) search: jump to the nearest
    // match starting from (and including) the current cursor position,
    // mirroring vim's own /pattern<Enter> behavior. Unlike n/N (which always
    // move to the NEXT one), this stays put if the cursor is already sitting
    // on a match. Always a full renderList(), not the updateCursor() fast
    // path — this runs right after matchIds/matchRanges are freshly
    // computed, so every row's .match highlighting needs (re)applying, not
    // just the cursor position.
    function jumpToNearestMatch() {
      if (!visibleTabs.length || !matchIds || matchIds.size === 0) return;
      if (visibleTabs[cursor] && matchIds.has(visibleTabs[cursor].id)) {
        renderList();
        return;
      }
      for (let i = 1; i <= visibleTabs.length; i++) {
        const idx = (cursor + i) % visibleTabs.length;
        if (matchIds.has(visibleTabs[idx].id)) {
          cursor = idx;
          break;
        }
      }
      renderList();
    }

    // Flattens all-windows view's per-window tab lists into one ordered
    // array of header/tab rows — launch window always first (then
    // whatever order chrome.windows.getAll() returned the rest in),
    // header numbers assigned 1-9 in that same order and left unassigned
    // (null — rendered without a jump target) past 9, per §4's "more than
    // 9 windows isn't a realistic case to optimize for."
    function buildAllWindowsRows(windowIds, tabsByWindow, windowNames = {}) {
      const ordered = [launchWindowId, ...windowIds.filter((id) => id !== launchWindowId)];
      const rows = [];
      ordered.forEach((wid, i) => {
        const tabs = tabsByWindow[wid] || [];
        rows.push({
          __header: true,
          windowId: wid,
          windowNumber: i < 9 ? i + 1 : null,
          tabCount: tabs.length,
          windowName: windowNames[String(wid)] || ""
        });
        rows.push(...tabs);
      });
      return rows;
    }

    // Shared fetch used by both initialLoad() and refresh() — branches once
    // on allWindowsView so neither caller has to duplicate the two
    // different vimscope:get_tabs shapes (single window vs. every window
    // at once) or the header-row flattening.
    // seq (refresh()'s): an answer to an older refresh than the latest is
    // dropped — after several quick u's they can come back out of order,
    // and an older one would put back a list from before the last undo.
    // Tabs just pasted from a copy (p / P after y): tab id → the copied
    // row. Until the new tab has its own name and icon, its row shows the
    // copy's; then it's forgotten.
    const pastedLooks = new Map();
    function withPastedLook(t) {
      const look = !isHeaderRow(t) && pastedLooks.get(t.id);
      if (!look) return t;
      if (!t.loading && t.title && t.favIconUrl) {
        pastedLooks.delete(t.id);
        return t;
      }
      return { ...t, title: (!t.loading && t.title) || look.title, favIconUrl: t.favIconUrl || look.favIconUrl, target: t.target || look.target };
    }
    function fetchRows(callback, seq) {
      const message = allWindowsView ? { type: "vimscope:get_tabs", allWindows: true } : { type: "vimscope:get_tabs", windowId };
      chrome.runtime.sendMessage(message, (response) => {
        if (destroyed) return;
        if (seq != null && seq !== refreshSeq) return;
        allTabs = allWindowsView
          ? buildAllWindowsRows(response?.windowIds || [], response?.tabsByWindow || {}, response?.windowNames || {})
          : response?.tabs || [];
        if (undoWatch) allTabs = hideUnanswered(allTabs);
        if (standIns.length) allTabs = withStandIns(allTabs);
        if (closingIds.size) allTabs = allTabs.filter((t) => isHeaderRow(t) || !closingIds.has(t.id));
        if (pastedLooks.size) allTabs = allTabs.map(withPastedLook);
        if (tutorGoal && tutorGoal.disguise) allTabs = allTabs.map((t) => (isHeaderRow(t) ? t : tutorDisguise(t)));
        callback();
      });
    }

    // A prioritized fallback chain, not "pick whichever single option was
    // passed": preferTabId is tried first (the exact tab the cursor was on
    // — used by h/Ctrl-o's toggle in both directions now, §13, so switching
    // between single-window and all-windows view keeps you on the same
    // tab whenever it's still visible in the new view); if that tab isn't
    // found (e.g. it belongs to a different window than the one being
    // switched to), preferHeaderWindowId is tried next (land on a specific
    // header); if that's not found either, resetCursorToTop forces index 0
    // rather than falling through to a plain clamp (used when there's
    // nothing meaningful to preserve — Enter/l's drill-in, and h/Ctrl-o's
    // turn-off when the previously-viewed tab wasn't in the launch window).
    // Plain clamp is the last resort, for refresh() calls with no
    // preference at all (undo/redo, etc.) that just want the cursor to
    // stay in-bounds after the list potentially shrank.
    function refresh(opts = {}) {
      // A refresh means the underlying list may have just changed shape
      // (tabs closed/moved/created — by this very picker's own dd/paste/
      // undo, or externally), so any Shift-V block actively tracking a
      // [visualAnchor, cursor] range against the OLD indices is no longer
      // meaningful — safest to just end it here rather than risk it
      // resyncing against rows that shifted out from under it. Whatever
      // was already selected stays selected; only the "still live-
      // extending" part ends.
      visualModeActive = false;
      const preferHeaderWindowId = opts.preferHeaderWindowId ?? null;
      const resetCursorToTop = !!opts.resetCursorToTop;
      // A tab u brought back is still where the cursor goes even if a later
      // refresh (the browser's "tabs changed", the 400 ms follow-up)
      // replaces this one before it lands: after a quick u u u, those used
      // to win and leave the cursor on an earlier one, or where it was.
      if (opts.preferAnyOf && opts.preferAnyOf.length) pendingPreferAny = opts.preferAnyOf;
      else if ("preferTabId" in opts) pendingPreferAny = null;
      const seq = ++refreshSeq;
      fetchRows(() => {
        // The tab the cursor's on when the answer comes, not when it was
        // asked for: j / k pressed in between (after a u) used to be
        // undone by the answer, putting the cursor back where it was.
        const was = visibleTabs[cursor];
        let preferTabId =
          "preferTabId" in opts
            ? opts.preferTabId
            : was && !isHeaderRow(was)
              ? was.id
              : null;
        // On a stand-in that's now a real tab: that tab.
        if (preferTabId != null && preferTabId < 0 && was && !visibleTabs.some((t) => t.id === preferTabId)) {
          const real = visibleTabs.find((t) => !isHeaderRow(t) && t.id >= 0 && rowUrl(t) === rowUrl(was));
          if (real) preferTabId = real.id;
        }
        const liveIds = new Set(allTabs.filter((t) => !isHeaderRow(t)).map((t) => t.id));
        for (const id of selectedIds) {
          if (!liveIds.has(id)) selectedIds.delete(id);
        }
        applySearch(committedQuery, committedKind);

        let resolved = -1;
        // A tab u just brought back (the option to put the cursor on it).
        if (pendingPreferAny) {
          const want = new Set(pendingPreferAny);
          pendingPreferAny = null;
          resolved = visibleTabs.findIndex((t) => !isHeaderRow(t) && want.has(t.id));
        }
        if (resolved < 0 && preferTabId != null) {
          resolved = visibleTabs.findIndex((t) => !isHeaderRow(t) && t.id === preferTabId);
        }
        if (resolved < 0 && preferHeaderWindowId != null) {
          resolved = visibleTabs.findIndex((row) => isHeaderRow(row) && row.windowId === preferHeaderWindowId);
        }
        if (resolved >= 0) {
          cursor = resolved;
        } else if (resetCursorToTop) {
          cursor = 0;
        } else {
          cursor = Math.min(cursor, Math.max(0, visibleTabs.length - 1));
        }
        renderList();
        if (!historyPending) releaseHistoryHeld();
      }, seq);
    }
    let refreshSeq = 0;
    let pendingPreferAny = null;

    // While a u / Ctrl+r is on its way (the background brings tabs back one
    // at a time, after any closes still going), other keys wait, then run
    // against the list with those tabs in it: j / k / gg after a run of u's
    // used to move over the old list and land somewhere unexpected once it
    // changed. u and Ctrl+r themselves go straight through. Never more
    // than 1.5 s (the background answers every undo now, failures too).
    let historyPending = 0;
    let historyHeld = [];
    let historyHoldTimer = null;
    // vimscopeUndoCursorToRestored, read as u is pressed (well before its
    // answer), so every answer sees it at once and in order.
    let cursorToRestored = false;
    chrome.storage.local.get("vimscopeUndoCursorToRestored").then(
      (r) => (cursorToRestored = r.vimscopeUndoCursorToRestored === true),
      () => {}
    );
    function historyStart(hold = true) {
      if (!hold) return;
      chrome.storage.local.get("vimscopeUndoCursorToRestored").then(
        (r) => (cursorToRestored = r.vimscopeUndoCursorToRestored === true),
        () => {}
      );
      historyPending++;
      clearTimeout(historyHoldTimer);
      historyHoldTimer = setTimeout(() => {
        historyPending = 0;
        releaseHistoryHeld();
      }, 1500);
    }
    function historyEnd() {
      historyPending = Math.max(0, historyPending - 1);
      if (!historyPending) clearTimeout(historyHoldTimer);
    }
    function releaseHistoryHeld() {
      if (destroyed || !historyHeld.length) return;
      const keys = historyHeld;
      historyHeld = [];
      for (const ev of keys) {
        if (destroyed) return;
        handleKey(ev);
        // A held key that started another undo: the rest wait for it.
        if (historyPending) {
          historyHeld = keys.slice(keys.indexOf(ev) + 1).concat(historyHeld);
          return;
        }
      }
    }
    function holdsForHistory(event) {
      if (!historyPending) return false;
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
      if ((plain && event.key === "u") || (event.ctrlKey && event.key === "r")) return false;
      historyHeld.push(event);
      event.preventDefault();
      event.stopPropagation();
      return true;
    }

    // Debounces/defers setUpLiveTabsRefresh()'s two triggers into an actual
    // refresh() call. Deferred (rescheduled, not dropped) while the
    // search/insert bar is actively being typed into — refreshing out from
    // under that would either revert a live, uncommitted filter preview
    // back to the last committed one (applySearch(committedQuery, ...)
    // inside refresh() knows nothing about text not yet committed), or
    // disrupt an in-progress insert — so this just waits for a moment when
    // neither is happening instead of never refreshing at all.
    let liveRefreshTimer = null;
    // live: a "tabs changed" signal: one already waiting isn't pushed back.
    function scheduleLiveRefresh(delay, live = false) {
      if (live && liveRefreshTimer) return;
      clearTimeout(liveRefreshTimer);
      liveRefreshTimer = setTimeout(() => {
        liveRefreshTimer = null;
        if (destroyed) return;
        // visualModeActive: an automatic external refresh mid-drag would
        // cut the Shift-V block short (refresh() itself ends it — see its
        // own comment) — deferred here for the same reason search/insert
        // typing is, so the picker's own in-progress action wins over an
        // unrelated background change.
        if (searchMode || insertMode || visualModeActive) {
          scheduleLiveRefresh(LIVE_REFRESH_RETRY_MS);
          return;
        }
        refresh();
      }, delay);
    }

    function flashRows(tabIds) {
      flashingTabIds = new Set(tabIds);
      renderList();
      setTimeout(() => {
        if (destroyed) return;
        flashingTabIds = new Set();
        renderList();
      }, FLASH_MS);
    }

    function clearPendingOperator() {
      pendingOperator = null;
      pendingOperatorCount = "";
      pendingOperatorG = false;
      clearTimeout(pendingOperatorTimer);
    }

    // On timeout mid-chord: "d" alone never did anything by itself before
    // (it always required a second key), so it just cancels silently. "y"
    // alone previously yanked the cursor row *instantly* — since it now has
    // to wait briefly to see if a motion follows, this timeout is what
    // preserves that behavior for a genuinely bare "y", just delayed by up
    // to CHORD_TIMEOUT_MS instead of firing immediately. In normal fast
    // typing this is never felt: pressing any other real key right after
    // "y" resolves the chord on that keystroke, not the timeout.
    function scheduleOperatorTimeout() {
      clearTimeout(pendingOperatorTimer);
      pendingOperatorTimer = setTimeout(() => {
        const op = pendingOperator;
        clearPendingOperator();
        if (op === "y") handleYank();
      }, CHORD_TIMEOUT_MS);
    }

    // Returns the tabs a single-row action (dd/x/yy) should act on: the
    // current bulk selection if non-empty, otherwise just the cursor row —
    // this is what lets the exact same handlers serve both the single-row
    // and "search, Ctrl-a/Space to select several, then act once" flows.
    function getActionTargets() {
      if (selectedIds.size > 0) {
        // Header rows can never actually be in selectedIds (toggleSelected()
        // no-ops on them), but filtering here too costs nothing and keeps
        // this safe even if that ever changed.
        return visibleTabs.filter((t) => !isHeaderRow(t) && selectedIds.has(t.id));
      }
      const tab = visibleTabs[cursor];
      // Excludes header rows deliberately — x/yy (this function's only
      // callers) both do nothing on a header, per §4's "x does nothing on
      // a window header," extended the same way to yy since yanking "a
      // window" isn't a defined concept either. dd's own header behavior
      // (close the whole window) is handled separately, before it ever
      // reaches this — see handleDD().
      return tab && !isHeaderRow(tab) ? [tab] : [];
    }

    // Removes one tab from the yank/cut buffer without discarding the rest
    // of a bulk buffer — used when that one tab's fate gets resolved through
    // a different path (e.g. the active-tab-of-launch-window exception
    // finalizing via Enter/l elsewhere) while other items in the same
    // buffer are still pending a paste.
    function removeFromBuffer(tabId) {
      if (!buffer) return;
      buffer.items = buffer.items.filter((i) => i.tabId !== tabId);
      if (!buffer.items.length) buffer = null;
    }

    // Closes every unpasted cut tab still sitting in the buffer (a plain
    // dd/x on non-active rows that was never resolved by p/P) before
    // actually invoking onRequestClose, as a single undo entry for the
    // whole batch. A buffer that WAS pasted at least once (buffer.pasted) is
    // left alone — it was successfully relocated, not abandoned. The
    // active-tab-of-launch-window exception resolves its own buffer entry
    // explicitly before ever reaching this (see activateCursor/
    // closeOrClearState), so this never double-handles it. `then` is what
    // runs once that's done — closing the picker, normally, or B's switch
    // to bookmarks mode's folder picker (leaving tabs mode either way).
    function finalizeAndClose(then = onRequestClose) {
      if (buffer?.kind === "cut" && !buffer.pasted && buffer.items.length) {
        const tabIds = buffer.items.map((i) => i.tabId);
        buffer = null;
        chrome.runtime.sendMessage({ type: "vimscope:close_tabs", tabIds }, () => then());
        return;
      }
      then();
    }

    // S: turn super search on (reads every open page; opens the / bar if
    // no search is committed yet) or off (back to titles and URLs). Either
    // way a committed filter stays and is re-run.
    function setSuperSearch(on) {
      superSearch = on;
      if (on) {
        pageTexts = null;
        chrome.runtime.sendMessage({ type: "vimscope:page_texts" }, (response) => {
          if (destroyed || !superSearch) return;
          pageTexts = {};
          for (const [id, t] of Object.entries(response?.texts || {})) {
            pageTexts[id] = { ...t, keyL: t.key.toLowerCase(), bodyL: t.body.toLowerCase() };
          }
          pageTextsUnread = response?.unread || 0;
          rerunSearch();
        });
        // With a search already committed, S just toggles in place; the bar
        // only opens when there's nothing to search yet.
        if (committedQuery === "" && !searchMode) enterSearch("fuzzy");
        else rerunSearch();
        return;
      }
      pageTexts = null;
      rerunSearch();
    }

    function rerunSearch() {
      if (searchMode) applySearch(searchInputEl.value, searchKind);
      else applySearch(committedQuery, committedKind);
      if ((searchMode ? searchKind : committedKind) === "fuzzy") cursor = firstNonHeaderIndex();
      renderList();
    }

    function clearCommittedFilter() {
      const preferTabId = visibleTabs[cursor]?.id ?? null;
      committedQuery = "";
      committedKind = "fuzzy";
      applySearch("", committedKind);
      const idx = preferTabId != null ? visibleTabs.findIndex((t) => t.id === preferTabId) : -1;
      cursor = idx >= 0 ? idx : 0;
      renderList();
    }

    function closeOrClearState() {
      // First Escape after Shift-V: stop live-extending but keep whatever
      // got selected — a second, separate Escape (falling through to the
      // selectedIds branch below, now that this is false) is what actually
      // discards it. Checked first, before even pendingCloseTabId, since
      // it's the most immediate thing the user's in the middle of.
      if (visualModeActive) {
        visualModeActive = false;
        visualAnchor = -1;
        visualRangeLo = -1;
        visualRangeHi = -1;
        renderList();
        return;
      }
      if (pendingCloseTabId != null) {
        removeFromBuffer(pendingCloseTabId);
        pendingCloseTabId = null;
        renderList();
        return;
      }
      if (selectedIds.size > 0 || committedQuery !== "") {
        superSearch = false;
        pageTexts = null;
        clearSelection();
        clearCommittedFilter();
        return;
      }
      if (superSearch) {
        setSuperSearch(false);
        return;
      }
      finalizeAndClose();
    }

    // Jumps the cursor straight to window N's header (Ctrl-1..Ctrl-9) — a
    // fast jump-to-section, not an activate action (that's still Enter/l on
    // the header itself). Only meaningful in all-windows view; a no-op
    // otherwise, and windows past the 9th (windowNumber null) simply have
    // no jump target, per §4's "more than 9 windows isn't a realistic case
    // to optimize for."
    function jumpToWindowHeader(n) {
      if (!allWindowsView) return;
      const idx = visibleTabs.findIndex((row) => isHeaderRow(row) && row.windowNumber === n);
      if (idx < 0) return;
      const prev = cursor;
      cursor = idx;
      updateCursor(prev);
    }

    // h (single-window view only) and Ctrl-o (a true toggle, either
    // direction) both turn all-windows view on/off — see §4's "Drilling
    // into a window" for why these share one boolean/mechanism rather than
    // being two separate concepts. Both directions try to keep the cursor
    // on the exact same tab it was on before the switch, whenever that tab
    // is still visible in the new view (refresh()'s preferTabId, tried
    // first) — falling back to preferHeaderWindowId (turning ON: land on
    // the header of the window you came from) or resetCursorToTop (turning
    // OFF: nothing meaningful to preserve, since the tab you were on in
    // all-windows view might belong to a window other than the one you're
    // switching to) if that tab isn't found.
    function turnOnAllWindowsView() {
      if (allWindowsView) return;
      const priorWindowId = windowId;
      const priorTabId = visibleTabs[cursor] && !isHeaderRow(visibleTabs[cursor]) ? visibleTabs[cursor].id : null;
      allWindowsView = true;
      refresh({ preferTabId: priorTabId, preferHeaderWindowId: priorWindowId });
    }

    // Turning OFF always lands back on the launch window specifically —
    // at explicit request, overriding this project's own earlier design
    // note about remembering "whichever window you were last looking at."
    // If you'd drilled into a different window (Enter/l on a header) and
    // then came back out to all-windows view, windowId would otherwise
    // still be pointing at that other window, not the launch one — turning
    // off here resets it, so h/Ctrl-o's off-direction is always "take me
    // back to where I started," not "remember my last drill-in."
    function turnOffAllWindowsView() {
      if (!allWindowsView) return;
      const priorTabId = visibleTabs[cursor] && !isHeaderRow(visibleTabs[cursor]) ? visibleTabs[cursor].id : null;
      allWindowsView = false;
      windowId = launchWindowId;
      refresh({ preferTabId: priorTabId, resetCursorToTop: true });
    }

    function toggleAllWindowsView() {
      // A live Shift-V block's [visualAnchor, cursor] range is indices
      // into the view being left — single-window and all-windows are
      // different row sets entirely (headers appear/disappear), so it
      // stops meaning anything either direction. Whatever's already
      // selected is untouched.
      visualModeActive = false;
      if (allWindowsView) turnOffAllWindowsView();
      else turnOnAllWindowsView();
    }

    // ? — see openKeymapPanel().
    function openKeysPanel() {
      keymapPanel = openKeysPanelOver(container, "tabs", keyTranslator, () => {
        keymapPanel = null;
      });
    }

    // w — see startJumpHints(). Picking a row is exactly Enter on it:
    // activates the tab, or drills into a window header.
    function startRowHints() {
      jumpHints = startJumpHints({
        listEl,
        settings: hintSettings,
        extras: [donate && donate.hintTarget()],
        onEnd: () => {
          jumpHints = null;
        },
        onPick: (index) => {
          const prev = cursor;
          cursor = index;
          updateCursor(prev);
          activateCursor();
        }
      });
    }

    function activateCursor() {
      const target = visibleTabs[cursor];
      if (!target) return;

      // Enter/l on a window-header row drills into that window's own
      // single-window view instead of activating anything (§4's "Drilling
      // into a window" — reuses bookmarks-mode's ranger l-descends/h-goes-
      // back metaphor, applied to window scope instead of folder depth).
      // Cursor resets to the top per spec, not to that window's active
      // tab — this is a scope change, not a fresh picker-open.
      if (isHeaderRow(target)) {
        windowId = target.windowId;
        allWindowsView = false;
        refresh({ resetCursorToTop: true });
        return;
      }

      // The cut tabs still in the buffer, but this one and (skip) the one
      // the message closes itself: they close along with the switch, in the
      // background, in one go. This page may be one of them, or be gone
      // before it could ask. A cut tab you go to is kept.
      const takeCut = (skip) => {
        if (buffer?.kind !== "cut" || buffer.pasted) return [];
        const ids = buffer.items.map((i) => i.tabId).filter((id) => id !== target.id && id !== skip);
        buffer = null;
        return ids;
      };

      // A pending-close tab can only ever be resolved by picking a
      // replacement from its OWN window (launchWindowId) — the whole
      // point is that a window always needs exactly one active tab
      // internally, and a tab living in some OTHER window doesn't give
      // the launch window a new one. Before all-windows view (§13)
      // existed, every row here was necessarily in the launch window
      // already, so this distinction never had to be made explicit. If
      // the cursor is on a tab from a different window while a
      // pending-close is outstanding, this just falls through to a normal
      // activation of THAT tab below instead — pendingCloseTabId is left
      // untouched, to be resolved later whenever a launch-window row is
      // actually picked.
      if (pendingCloseTabId != null && target.windowId === launchWindowId) {
        const closingId = pendingCloseTabId;

        if (target.id === closingId) {
          // "Only tab left" now means only within the launch window
          // specifically, not visibleTabs.length overall — an all-windows
          // view (or a filter) can make the full list much longer than
          // that without the launch window itself having any other row to
          // offer as a replacement.
          const launchWindowTabCount = visibleTabs.filter(
            (t) => !isHeaderRow(t) && t.windowId === launchWindowId
          ).length;
          if (launchWindowTabCount === 1) {
            chrome.runtime.sendMessage(
              {
                type: "vimscope:finalize_pending_close",
                closeTabId: closingId,
                closeTabIds: takeCut(closingId),
                windowId: launchWindowId,
                replacementTabId: null,
                reopen: keepOpenAfterActivate,
                mode,
                displayType
              },
              () => {
                pendingCloseTabId = null;
                finalizeAndClose();
              }
            );
            return;
          }
          // Re-picked the tab that's already pending-close as its own "replacement" — cancel.
          pendingCloseTabId = null;
          removeFromBuffer(closingId);
          finalizeAndClose();
          return;
        }

        chrome.runtime.sendMessage(
          {
            type: "vimscope:finalize_pending_close",
            closeTabId: closingId,
            closeTabIds: takeCut(closingId),
            windowId: launchWindowId,
            replacementTabId: target.id,
            reopen: keepOpenAfterActivate,
            mode,
            displayType
          },
          () => {
            pendingCloseTabId = null;
            finalizeAndClose();
          }
        );
        return;
      }

      chrome.runtime.sendMessage(
        {
          type: "vimscope:activate_tab",
          tabId: target.id,
          windowId: target.windowId,
          closeTabIds: takeCut(),
          reopen: keepOpenAfterActivate,
          mode,
          displayType
        },
        () => finalizeAndClose()
      );
    }

    // Every place that clears selectedIds routes through here instead of
    // calling .clear() directly, so a Shift-V block in progress can never
    // outlive the selection it was extending (which would otherwise let a
    // later cursor move resurrect rows into a selection that was supposed
    // to already be gone — e.g. right after dd deletes the block itself).
    function clearSelection() {
      selectedIds.clear();
      visualModeActive = false;
      visualAnchor = -1;
      visualRangeLo = -1;
      visualRangeHi = -1;
    }

    function toggleSelected() {
      // Space is reserved for AFTER a Shift-V block stops actively
      // extending (first Escape) — see closeOrClearState() — toggling one
      // row in the middle of a live extend would just get overwritten by
      // the very next j/k's own range resync, which would feel like a bug
      // rather than a feature.
      if (visualModeActive) return;
      const tab = visibleTabs[cursor];
      // No-op on a window-header row, same as x — bulk-selecting "a
      // window" isn't a defined concept, and dd's own header behavior
      // (close the whole window) doesn't go through selection at all.
      if (!tab || isHeaderRow(tab)) return;
      if (selectedIds.has(tab.id)) selectedIds.delete(tab.id);
      else selectedIds.add(tab.id);
      // Advance to the next row after toggling — selecting a run of tabs is
      // the overwhelmingly common case (Space, Space, Space...), so this
      // saves a j after every single toggle; clamps at the list end rather
      // than wrapping. NOT routed through moveCursor()'s fast path — the
      // .selected class and the status bar's selection count both need a
      // full renderList() here anyway, so the cursor advance rides along
      // in that same render instead of a separate, redundant update.
      if (visibleTabs.length) {
        cursor = Math.max(0, Math.min(visibleTabs.length - 1, cursor + 1));
      }
      renderList();
    }

    // Shift-V's entry point — anchors a new block at the cursor and
    // immediately selects that single row, vim-V-style. Doesn't clear any
    // existing selection first (deliberate — repeated Shift-V/Escape pairs
    // are meant to accumulate several disjoint ranges, plus whatever Space
    // added individually, into one exact selection).
    function enterVisualMode() {
      const tab = visibleTabs[cursor];
      if (!tab || isHeaderRow(tab)) return; // nothing sensible to anchor a block to
      visualModeActive = true;
      visualAnchor = cursor;
      visualRangeLo = cursor;
      visualRangeHi = cursor;
      selectedIds.add(tab.id);
      renderList();
    }

    // Called after every cursor move while visualModeActive — grows or
    // shrinks the selection to cover [visualAnchor, cursor] exactly,
    // vim-V-style (the highlighted range tracks the cursor live, it isn't
    // just "mark everything passed over and never unmark it"). Diffs
    // against [visualRangeLo, visualRangeHi] (what THIS block currently
    // has selected) rather than re-deriving the whole range from scratch,
    // so moving back the other way correctly drops rows the block no
    // longer covers. Header rows are skipped both ways, same as Space.
    function syncVisualSelection() {
      const lo = Math.min(visualAnchor, cursor);
      const hi = Math.max(visualAnchor, cursor);
      for (let i = visualRangeLo; i <= visualRangeHi; i++) {
        if (i < lo || i > hi) {
          const row = visibleTabs[i];
          if (row && !isHeaderRow(row)) selectedIds.delete(row.id);
        }
      }
      for (let i = lo; i <= hi; i++) {
        const row = visibleTabs[i];
        if (row && !isHeaderRow(row)) selectedIds.add(row.id);
      }
      visualRangeLo = lo;
      visualRangeHi = hi;
      renderList();
    }

    function clampRange(startIdx, endIdx) {
      const lo = Math.max(0, Math.min(startIdx, endIdx));
      const hi = Math.min(visibleTabs.length - 1, Math.max(startIdx, endIdx));
      return [lo, hi];
    }

    // Shared by yy, y{n}j/k, ygg, and bulk-selection y — yanks a set of
    // tabs into the buffer (duplicate-on-paste semantics, §5).
    function yankTargets(targets) {
      if (!targets.length) return;
      closedBuffer = null;
      buffer = {
        kind: "yank",
        items: targets.map((t) => ({ tabId: t.id, url: t.url, title: t.title, favIconUrl: t.favIconUrl, target: t.target }))
      };
      // Blank line between each URL, not a single newline — matches
      // bookmarks-mode's own yank; more useful for the actual common case of
      // yanking several at once, where stacking them with no visual
      // separation reads as one indistinct block.
      navigator.clipboard?.writeText(targets.map((t) => t.url).join("\n\n")).catch(() => {});
      const tabIds = targets.map((t) => t.id);
      clearSelection();
      flashRows(tabIds);
    }

    // B (at request, 2026-10-28), two behaviors, picked on the options
    // page (BOOKMARK_TABS_MODE_KEY):
    // - "bookmarksBar" (default): straight onto the end of the Bookmarks
    //   bar, without leaving tabs mode. With a bulk selection, prompts for
    //   a folder name first and puts every selected tab in that new
    //   folder; with no selection, bookmarks just the cursor row as a
    //   plain bookmark, immediately, no prompt. Chromium's Bookmarks bar is
    //   always id "1".
    // - "folderPicker": opens bookmarks mode's Ctrl+D folder picker with
    //   the tabs staged — one tab places as a single bookmark (title
    //   prompt), several as a new folder named at the second Enter.
    const BOOKMARKS_BAR_ID = "1";
    let bookmarkTabsMode = "bookmarksBar";
    gate.read(BOOKMARK_TABS_MODE_KEY).then((result) => {
      if (result[BOOKMARK_TABS_MODE_KEY] === "folderPicker") bookmarkTabsMode = "folderPicker";
    });
    let folderNameMode = false;
    // What Enter in the folder-name bar does with the typed name — set by
    // whichever key opened it (B with a selection, or b/Ctrl+B/ZZ with the
    // ask-for-a-name setting on).
    let folderNameSubmit = null;

    // Tabs from more than one window, a group per window: [{ title, tabs }],
    // numbered and named as all-windows view shows them. null: one window.
    function windowGroupsOf(targets) {
      const ids = [...new Set(targets.map((t) => t.windowId))];
      if (ids.length < 2) return null;
      const headers = allTabs.filter(isHeaderRow);
      return headers
        .map((h, i) => ({ title: windowFolderTitle(i + 1, h.windowName), tabs: targets.filter((t) => t.windowId === h.windowId) }))
        .filter((g) => g.tabs.length);
    }

    function startBookmarkTabs() {
      const targets = getActionTargets().filter((t) => t.url);
      if (!targets.length) return;
      // Without an embedder-supplied onOpenMode there's no way to switch
      // modes in place, so the Bookmarks-bar behavior is the fallback.
      if (bookmarkTabsMode === "folderPicker" && onOpenMode) {
        const pages = targets.map((t) => ({ title: t.title || t.url, url: t.url }));
        const bookmarkPage =
          pages.length === 1
            ? pages[0]
            : {
                pages,
                folderTitle: `Tabs ${new Date().toLocaleDateString()}`,
                windows: windowGroupsOf(targets)?.map((g) => ({ title: g.title, pages: g.tabs.map((t) => ({ title: t.title || t.url, url: t.url })) }))
              };
        finalizeAndClose(() => onOpenMode("bookmark-page", { bookmarkPage }));
        return;
      }
      if (selectedIds.size === 0) {
        bookmarkTabs(targets, null);
        return;
      }
      folderNameSubmit = (name) => bookmarkTabs(targets, name);
      folderNameMode = true;
      folderNameInputEl.value = "";
      // The bar sits over the status line (same as every other prompt
      // here), so what's about to happen goes in the placeholder instead.
      const groups = windowGroupsOf(targets);
      folderNameInputEl.placeholder = `${targets.length} tab${targets.length === 1 ? "" : "s"}${
        groups ? ` from ${groups.length} windows` : ""
      } → new folder at the end of the Bookmarks bar · Enter saves · Esc cancels`;
      folderNameBarEl.style.display = "flex";
      folderNameInputEl.focus();
    }

    function exitFolderNameMode() {
      folderNameMode = false;
      folderNameSubmit = null;
      folderNameIsCommandLine = false;
      folderNameAllowsEmpty = false;
      folderNamePrefixEl.textContent = "New folder name:";
      tabsCompleter?.hide();
      folderNameBarEl.style.display = "none";
      container.focus();
    }

    // : — a custom command (keybindings page), or steps typed in directly
    // (`:close-others; new-tab 2`), run by background.js against the tab
    // this picker was opened on. Borrows the folder-name bar, with
    // custom-commands.js's completion dropdown under it. The list updates
    // itself as tabs open and close, so the picker stays open.
    let folderNameIsCommandLine = false;
    let tabsCompleter = null;
    let customCommands = [];
    function startCommandLine() {
      const CC = globalThis.VimscopeCustomCommands;
      if (!CC) return;
      CC.load().then((list) => {
        customCommands = list;
        tabsCompleter?.update();
      });
      if (!tabsCompleter) {
        tabsCompleter = CC.createCompleter({
          input: folderNameInputEl,
          anchor: folderNameBarEl,
          getCommands: () => customCommands,
          extra: tabsExCommands,
          isActive: () => folderNameIsCommandLine
        });
      }
      folderNameIsCommandLine = true;
      folderNameSubmit = (line) => runCommandLine(line);
      folderNameMode = true;
      folderNamePrefixEl.textContent = ":";
      folderNameInputEl.value = "";
      folderNameInputEl.placeholder = "custom command or steps · Tab completes · ↑↓ history · Enter runs · Esc cancels";
      folderNameBarEl.style.display = "flex";
      folderNameInputEl.focus();
      tabsCompleter.update();
    }

    function runCommandLine(line, confirmed = false) {
      if (tabsQuit && TABS_QUIT_COMMANDS.includes(line.trim())) {
        finalizeAndClose();
        return;
      }
      statusEl.textContent = "Vimscope — running :" + line + "…";
      // The selection, for reload / hard-reload / load with no tab numbers.
      const selectedTabIds = selectedIds.size ? [...selectedIds] : undefined;
      chrome.runtime.sendMessage({ type: "vimscope:run_custom_command", line, windowId: launchWindowId, selectedTabIds, confirmed }, (response) => {
        if (destroyed) return;
        if (!response) return;
        if (response.needsConfirm) {
          // reload-all & co.: the warning in the bar, run only on a yes.
          tabsCompleter?.hide();
          folderNameIsCommandLine = false;
          folderNameSubmit = (answer) => {
            if (/^y(es)?$/i.test(answer)) runCommandLine(line, true);
            else showNote("Vimscope — cancelled");
          };
          folderNameMode = true;
          folderNamePrefixEl.textContent = `⚠ ${response.warning} Go ahead? y/n:`;
          folderNameInputEl.value = "";
          folderNameInputEl.placeholder = "y + Enter goes ahead · anything else cancels";
          folderNameBarEl.style.display = "flex";
          folderNameInputEl.focus();
          return;
        }
        showNote(response.ok && response.note
          ? `Vimscope — :${line} — ${response.note}`
          : response.ok
          ? `Vimscope — :${line} done (${response.ran} step${response.ran === 1 ? "" : "s"})`
          : `Vimscope — :${line} failed — ${response.error || "unknown error"}`);
      });
    }

    // m / M — the selection, else the cursor tab, else (on a window
    // header) every tab in that window.
    function mediaTargets() {
      const row = visibleTabs[cursor];
      if (selectedIds.size === 0 && row && isHeaderRow(row)) {
        return visibleTabs.filter((t) => !isHeaderRow(t) && t.windowId === row.windowId);
      }
      return getActionTargets();
    }

    function describeTargets(targets) {
      return targets.length === 1 ? `"${targets[0].title || targets[0].url}"` : `${targets.length} tabs`;
    }

    // m — mute, or unmute if they're all muted already. The row's speaker
    // icon turns into a muted one.
    function toggleMuteTargets() {
      const targets = mediaTargets();
      if (!targets.length) return;
      chrome.runtime.sendMessage({ type: "vimscope:toggle_mute_tabs", tabIds: targets.map((t) => t.id) }, (response) => {
        if (destroyed || !response?.ok) return;
        for (const t of targets) t.muted = response.muted;
        renderList();
        showNote(`Vimscope — ${response.muted ? "muted" : "unmuted"} ${describeTargets(targets)}`);
        refresh();
      });
    }

    // M — play/pause the video/audio in those tabs, from here: background.js
    // reaches into each tab (its frames too) and pauses what's playing, or
    // resumes what it paused.
    function toggleMediaTargets() {
      const targets = mediaTargets();
      if (!targets.length) return;
      chrome.runtime.sendMessage({ type: "vimscope:toggle_media", tabIds: targets.map((t) => t.id) }, (response) => {
        if (destroyed || !response) return;
        if (!response.ok) {
          showNote(`Vimscope — ${response.error}`);
          return;
        }
        const verb = response.action === "pause" ? "paused" : "played";
        showNote(
          response.changed
            ? `Vimscope — ${verb} ${describeTargets(targets)}${response.failed ? ` (${response.failed} couldn't be reached)` : ""}`
            : `Vimscope — nothing to ${response.action === "pause" ? "pause" : "play"} in ${describeTargets(targets)}`
        );
        refresh();
      });
    }

    // i on a window header (all-windows view) — names the window, shown on
    // its header after the tab count. Borrows the folder-name bar,
    // prefilled with the current name; an empty name clears it.
    let folderNameAllowsEmpty = false;
    function startWindowRename(header) {
      folderNameSubmit = (name) => {
        chrome.runtime.sendMessage({ type: "vimscope:set_window_name", windowId: header.windowId, name }, () => {
          if (destroyed) return;
          refresh();
        });
      };
      folderNameAllowsEmpty = true;
      folderNameMode = true;
      folderNamePrefixEl.textContent = "Window name:";
      folderNameInputEl.value = header.windowName || "";
      folderNameInputEl.placeholder = "Enter saves · empty clears the name · Esc cancels";
      folderNameBarEl.style.display = "flex";
      folderNameInputEl.focus();
      folderNameInputEl.select();
    }

    function handleFolderNameKey(event) {
      event.stopPropagation();
      if (folderNameIsCommandLine && tabsCompleter?.handleKey(event)) {
        event.preventDefault();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const name = folderNameInputEl.value.trim();
        if (!name && !folderNameAllowsEmpty) return;
        const submit = folderNameSubmit;
        exitFolderNameMode();
        if (submit) submit(name);
      } else if (event.key === "Escape") {
        event.preventDefault();
        exitFolderNameMode();
        renderList();
      }
    }

    // b / Ctrl+B / ZZ / ZX — bookmark every tab in this window, every tab
    // in every window, every tab here and then start over in a fresh
    // window (ZZ, vim's save-and-quit), or every tab here and then just
    // close this window (ZX). background.js's
    // vimscope:bookmark_session does the work: one new folder (end of the
    // Bookmarks bar by default, or Other bookmarks — an options-page
    // setting), a subfolder per window for Ctrl+B. The folder is named
    // with a sortable local timestamp, straight away — or, with the
    // options page's ask-for-a-name setting, in the folder-name bar first,
    // prefilled with that name.
    let sessionAskName = false;
    gate.read(SESSION_BOOKMARK_ASK_NAME_KEY).then((result) => {
      sessionAskName = !!result[SESSION_BOOKMARK_ASK_NAME_KEY];
    });
    let pendingZ = false;
    let pendingZTimer = null;

    function sessionFolderName(kind) {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return `${kind === "all" ? "All windows" : "Tabs"} ${stamp}`;
    }

    function startSessionBookmark(kind) {
      const name = sessionFolderName(kind);
      if (!sessionAskName) {
        saveSession(kind, name);
        return;
      }
      folderNameSubmit = (typed) => saveSession(kind, typed);
      folderNameMode = true;
      folderNameInputEl.value = name;
      folderNameInputEl.placeholder = "Folder name";
      folderNameBarEl.style.display = "flex";
      folderNameInputEl.focus();
      folderNameInputEl.select();
      statusEl.textContent = {
        window: "Vimscope — name the folder for every tab in this window · Enter saves · Esc cancels",
        all: "Vimscope — name the folder for every tab in every window · Enter saves · Esc cancels",
        restart: "Vimscope — name the folder, then this window closes and a fresh one opens · Enter saves · Esc cancels",
        close: "Vimscope — name the folder, then this window closes · Enter saves · Esc cancels"
      }[kind];
    }

    function saveSession(kind, folderName) {
      const message = {
        type: "vimscope:bookmark_session",
        scope: kind === "all" ? "all" : "window",
        windowId: launchWindowId,
        folderName,
        restart: kind === "restart",
        close: kind === "close"
      };
      statusEl.textContent =
        kind === "restart" ? "Vimscope — bookmarking, then starting fresh…" : kind === "close" ? "Vimscope — bookmarking, then closing…" : "Vimscope — bookmarking…";
      chrome.runtime.sendMessage(message, (response) => {
        if (destroyed) return;
        if (kind === "restart" || kind === "close") {
          // This window is gone (an overlay picker went with it); a popup
          // picker is still open over nothing, so close it too.
          onRequestClose();
          return;
        }
        bookmarksFlatCache = null;
        renderList();
        if (!response || !response.ok) {
          showNote("Vimscope — bookmarking failed");
        } else if (!response.count) {
          showNote("Vimscope — nothing to bookmark (only blank tabs)");
        } else {
          showNote(`Vimscope — bookmarked ${response.count} tab${response.count === 1 ? "" : "s"}${
            response.windows > 1 ? ` from ${response.windows} windows` : ""
          } into "${response.folderTitle}" in ${response.locationName}`);
        }
      });
    }

    // Same apply_bookmark_ops message bookmarks mode's :w uses — a
    // "pending:" tempId on the folder is what lets the bookmarks inside it
    // name it as their parent before it has a real id. No index on the
    // top-level create, so Chrome appends it at the end.
    function bookmarkTabs(targets, folderName) {
      const pages = targets.map((t) => ({ title: t.title || t.url, url: t.url }));
      const groups = windowGroupsOf(targets) || [{ tabs: targets }];
      const ops = folderName
        ? [
            { kind: "create", tempId: "pending:folder", parentId: BOOKMARKS_BAR_ID, title: folderName },
            ...groups.flatMap((g, w) => {
              const parentId = g.title ? `pending:window${w}` : "pending:folder";
              const folder = g.title ? [{ kind: "create", tempId: parentId, parentId: "pending:folder", index: w, title: g.title }] : [];
              return folder.concat(
                g.tabs.map((t, i) => ({ kind: "create", tempId: `pending:${w}-${i}`, parentId, index: i, title: t.title || t.url, url: t.url }))
              );
            })
          ]
        : [{ kind: "create", tempId: "pending:0", parentId: BOOKMARKS_BAR_ID, title: pages[0].title, url: pages[0].url }];
      chrome.runtime.sendMessage({ type: "vimscope:apply_bookmark_ops", ops }, (response) => {
        if (destroyed) return;
        const error = !response ? "no response" : response.errors?.[0]?.error;
        if (!error) {
          // Insert-mode bookmark suggestions should see the new ones.
          bookmarksFlatCache = null;
          if (folderName) clearSelection();
          flashRows(targets.map((t) => t.id));
        } else {
          renderList();
        }
        statusEl.textContent = error
          ? `Vimscope — bookmarking failed: ${error}`
          : folderName
            ? `Vimscope — bookmarked ${pages.length} tab${pages.length === 1 ? "" : "s"} into "${folderName}"${groups.length > 1 ? ` (${groups.length} windows)` : ""} on the Bookmarks bar`
            : `Vimscope — bookmarked "${pages[0].title}" on the Bookmarks bar`;
      });
    }

    // Shared by dd, d{n}j/k, dgg, and bulk-selection dd — cuts a set of
    // tabs into the buffer (move-on-paste, delete-on-exit-if-unpasted, §5).
    // The active-tab-of-launch-window exception stays scoped to just that
    // one tab even within a multi-tab cut: it alone goes pending, the rest
    // just sit in the buffer normally.
    function cutTargets(targets) {
      if (!targets.length) return;
      // t.windowId === launchWindowId matters now that all-windows view
      // (§13) can display tabs from windows other than the launch one —
      // t.active alone can't disambiguate anymore, since every window has
      // its own active tab. Before all-windows view existed, tabs mode
      // only ever showed the launch window's own tabs, so this check was
      // never actually ambiguous — the flagged fix from step 3's own
      // implementation notes.
      const activeTarget = targets.find((t) => t.active && t.windowId === launchWindowId);
      recordCut();
      closedBuffer = null;
      buffer = {
        kind: "cut",
        items: targets.map((t) => ({ tabId: t.id, url: t.url, title: t.title })),
        pasted: false
      };
      if (activeTarget) pendingCloseTabId = activeTarget.id;
      clearSelection();
      renderList();
      const n = targets.length;
      showDeleteFeedback(
        container,
        listEl,
        `Cut ${n} tab${n === 1 ? "" : "s"} · closed when you leave unless pasted${keyHint("undo", "undoes")}`,
        "tabs"
      );
    }

    // Shared by x, D, and bulk-selection x — closes a set of tabs
    // immediately (as one undo entry for the whole batch), except the
    // launch window's own active tab if it's among them, which goes
    // through the pending-close-until-replacement flow instead (and is
    // placed in the cut buffer too, so p/P can resolve it as a move).
    function closeTargets(targets) {
      if (!targets.length) return;
      const n = targets.length;
      showDeleteFeedback(container, listEl, `Closed ${n} tab${n === 1 ? "" : "s"}${keyHint("undo", "undoes")}`, "tabs");
      // Same launch-window-scoping fix as cutTargets() above.
      const activeTarget = targets.find((t) => t.active && t.windowId === launchWindowId);
      const otherTargets = targets.filter((t) => t !== activeTarget);

      // The launch tab goes pending (a cut, for undo); the rest close for
      // real (the background's undo). Recorded in that order, so u
      // reopens the closed ones first.
      if (activeTarget) recordCut();
      if (otherTargets.length) recordBackground(closedRows(otherTargets));
      clearSelection();
      const item = (t) => ({ url: t.url, title: t.title });
      const at = targets.indexOf(activeTarget);
      closedBuffer = otherTargets.length
        ? { before: targets.slice(0, Math.max(0, at)).map(item), after: targets.slice(at + 1).map(item), activeId: activeTarget ? activeTarget.id : null }
        : null;

      if (activeTarget) {
        buffer = {
          kind: "cut",
          items: [{ tabId: activeTarget.id, url: activeTarget.url, title: activeTarget.title }],
          pasted: false
        };
        pendingCloseTabId = activeTarget.id;
      }

      if (otherTargets.length) {
        const tabIds = otherTargets.map((t) => t.id);
        // Gone from the list now, not when the browser's done closing them:
        // a heavy tab (YouTube) takes a while, and an x pressed meanwhile
        // used to land on the same, still-listed tab — and close nothing.
        // The cursor stays put, so it's on the next tab, as it'd be after.
        for (const id of tabIds) closingIds.add(id);
        dropClosing();
        renderList();
        chrome.runtime.sendMessage({ type: "vimscope:close_tabs", tabIds }, () => {
          for (const id of tabIds) closingIds.delete(id);
          refresh(activeTarget ? { preferTabId: activeTarget.id } : {});
        });
      } else {
        renderList();
      }
    }

    function dropClosing() {
      if (!closingIds.size) return;
      const keep = (t) => isHeaderRow(t) || !closingIds.has(t.id);
      // The cursor's row, if it isn't one of them (x on a selection made
      // elsewhere): it stays on that row, wherever the closed ones were.
      const here = visibleTabs[cursor];
      allTabs = allTabs.filter(keep);
      visibleTabs = visibleTabs.filter(keep);
      for (const id of closingIds) selectedIds.delete(id);
      const stay = here && keep(here) ? visibleTabs.indexOf(here) : -1;
      cursor = stay >= 0 ? stay : Math.max(0, Math.min(cursor, visibleTabs.length - 1));
    }

    // The .filter(!isHeaderRow) below is a deliberate simplification, not
    // an oversight: in all-windows view, a ranged operator (dgg/d{n}j/k,
    // ygg/y{n}j/k) whose range happens to cross a window boundary just
    // skips the header itself rather than stopping there — unlike D (see
    // handleRangeClose()), which gets the nicer "stop at the boundary"
    // treatment. Crossing a boundary this way is rare enough, and skipping
    // a header safely (instead of corrupting the buffer/undo entry with a
    // headerless-but-tab-shaped garbage item) is enough for a first pass.
    function yankRange(startIdx, endIdx) {
      if (!visibleTabs.length) return;
      const [lo, hi] = clampRange(startIdx, endIdx);
      yankTargets(visibleTabs.slice(lo, hi + 1).filter((t) => !isHeaderRow(t)));
    }

    function cutRange(startIdx, endIdx) {
      if (!visibleTabs.length) return;
      const [lo, hi] = clampRange(startIdx, endIdx);
      cutTargets(visibleTabs.slice(lo, hi + 1).filter((t) => !isHeaderRow(t)));
    }

    function closeRange(startIdx, endIdx) {
      if (!visibleTabs.length) return;
      const [lo, hi] = clampRange(startIdx, endIdx);
      closeTargets(visibleTabs.slice(lo, hi + 1).filter((t) => !isHeaderRow(t)));
    }

    function handleYank() {
      yankTargets(getActionTargets());
    }

    // dd on a window-header row closes that whole window (§4/§13) — a
    // completely different action from cutting a tab, so it's branched
    // here, before ever reaching getActionTargets() (which deliberately
    // excludes headers — see its own comment). Only takes this path with
    // no active bulk selection; if one exists, dd acts on the selection as
    // usual even if the cursor also happens to be resting on a header.
    function closeWindowAtHeader(headerRow) {
      chrome.runtime.sendMessage({ type: "vimscope:close_window", windowId: headerRow.windowId }, () => {
        refresh({ resetCursorToTop: true });
      });
    }

    function handleDD() {
      const cursorRow = visibleTabs[cursor];
      if (selectedIds.size === 0 && cursorRow && isHeaderRow(cursorRow)) {
        closeWindowAtHeader(cursorRow);
        return;
      }
      cutTargets(getActionTargets());
    }

    function handleX() {
      closeTargets(getActionTargets());
    }

    // D: close the cursor's row through the end of the visible list,
    // inclusive — vim's own delete-to-end-of-line, applied to rows.
    //
    // At or above bulkCloseConfirmThreshold (options-page setting), the
    // first D just arms a confirmation (surfaced via the status line's
    // normal render path — see renderList()) instead of closing anything;
    // a second D within the window actually closes. Any other key cancels
    // the pending confirmation (handled in handleKey), same convention as
    // bookmarks-mode's own D confirmation.
    //
    // In all-windows view (§13): D directly on a window-header row is the
    // same as dd there — closes just that one window, full stop, rather
    // than being interpreted as "range from here to the end" (which would
    // otherwise cascade into every subsequent window's tabs AND headers
    // too). D on a tab row is scoped to the rest of THAT WINDOW's tabs
    // only — it stops just before the next header rather than continuing
    // across a window boundary. Both choices exist so one D press always
    // needs at most one undo entry to fully reverse: mixing a window_close
    // entry with a close_tabs entry in the same keystroke isn't worth the
    // complexity for how rare deliberately spanning a window boundary this
    // way would actually be.
    function handleRangeClose() {
      if (!visibleTabs.length) return;
      const cursorRow = visibleTabs[cursor];
      if (cursorRow && isHeaderRow(cursorRow)) {
        closeWindowAtHeader(cursorRow);
        return;
      }
      let endIdx = visibleTabs.length - 1;
      if (allWindowsView) {
        for (let i = cursor + 1; i < visibleTabs.length; i++) {
          if (isHeaderRow(visibleTabs[i])) {
            endIdx = i - 1;
            break;
          }
        }
      }
      if (pendingBulkCloseConfirm) {
        clearTimeout(pendingBulkCloseConfirmTimer);
        pendingBulkCloseConfirm = false;
        closeRange(cursor, endIdx);
        return;
      }
      const count = endIdx - cursor + 1;
      if (count >= bulkCloseConfirmThreshold) {
        pendingBulkCloseConfirm = true;
        pendingBulkCloseConfirmCount = count;
        renderList();
        pendingBulkCloseConfirmTimer = setTimeout(() => {
          pendingBulkCloseConfirm = false;
          renderList();
        }, CHORD_TIMEOUT_MS * 3);
        return;
      }
      closeRange(cursor, endIdx);
    }

    // Sequentially creates one tab per URL, each landing right after the
    // previous one, so a bulk-yank paste lands as a contiguous, order-
    // preserving block instead of all piling up at the same spot. Must be
    // sequential (not Promise.all) since each index depends on where the
    // previous one actually landed. targetWindowId is whichever window the
    // paste actually targets — the hovered tab's own window (or a hovered
    // header's window) in all-windows view, not necessarily this picker's
    // own single-window `windowId`.
    async function createSequence(items, startIndex, targetWindowId) {
      const ids = [];
      let index = startIndex;
      for (const item of items) {
        const response = await new Promise((resolve) => {
          chrome.runtime.sendMessage(
            { type: "vimscope:create_tab", url: item.url, index, windowId: targetWindowId },
            resolve
          );
        });
        if (response?.tab) {
          ids.push(response.tab.id);
          index = response.tab.index + 1;
        }
      }
      return ids;
    }

    // Sequentially moves each cut tab to land right after the previously-
    // placed one (after the first, which lands relative to the actual
    // cursor target), so a bulk-cut paste also lands as one contiguous,
    // order-preserving block. targetWindowId only actually matters for the
    // very first move in the sequence, when there's no real target tab to
    // anchor to (targetTabId null — pasting directly onto a window header,
    // see handlePaste) — background.js's vimscope:move_tab handler derives
    // the destination window from the target tab's own current window
    // whenever targetTabId is a real tab, ignoring this field entirely in
    // that case, so it's harmless to just always pass it through.
    async function moveSequence(tabIds, targetTabId, placement, targetWindowId) {
      let anchorId = targetTabId;
      let anchorPlacement = placement;
      for (const tabId of tabIds) {
        await new Promise((resolve) => {
          chrome.runtime.sendMessage(
            { type: "vimscope:move_tab", tabId, targetTabId: anchorId, placement: anchorPlacement, windowId: targetWindowId },
            resolve
          );
        });
        anchorId = tabId;
        anchorPlacement = "after";
      }
    }

    // What x (or D) last closed, for p / P to open again: { before, after,
    // activeId }, the tabs on either side of your own tab when that was
    // among them (it's only pending, in the cut buffer, and p keeps it).
    // Newer than `buffer`, which a later dd or yy makes the one again. Kept
    // apart from it so an earlier dd still closes its tabs when you leave.
    async function pasteClosed(placement) {
      const { before, after, activeId } = closedBuffer;
      const cursorRow = visibleTabs[cursor];
      const target = cursorRow && !isHeaderRow(cursorRow) ? cursorRow : null;
      const targetWindowId = cursorRow ? cursorRow.windowId : windowId;
      // Your own tab stays put or goes to the cursor, as any pasted cut.
      const pending = activeId != null && buffer?.kind === "cut" && !buffer.pasted && buffer.items.some((i) => i.tabId === activeId);
      closedBuffer = { before: [], after: [...before, ...after], activeId: null };
      let index = target ? (placement === "before" ? target.index : target.index + 1) : undefined;
      let created = [];
      if (pending) {
        if (target?.id === activeId) markPasted([activeId], false);
        else {
          await moveSequence([activeId], target?.id ?? null, placement, targetWindowId);
          markPasted([activeId], true);
        }
        const { tabs } = await new Promise((resolve) => chrome.runtime.sendMessage({ type: "vimscope:get_tabs", windowId: targetWindowId }, resolve));
        const own = tabs.find((t) => t.id === activeId);
        index = own ? own.index : index;
        created = await createSequence(before, index, targetWindowId);
        created = created.concat(await createSequence(after, index === undefined ? undefined : index + before.length + 1, targetWindowId));
      } else created = await createSequence([...before, ...after], index, targetWindowId);
      if (destroyed) return;
      if (created.length) recordBackground();
      refresh({ preferTabId: created[0] ?? null });
    }

    function handlePaste(placement) {
      if (closedBuffer) return void pasteClosed(placement);
      if (!buffer || !buffer.items.length) return;
      const cursorRow = visibleTabs[cursor];
      // Pasting directly onto a window header: no real tab to anchor
      // to, so the paste targets that window itself instead — a new
      // tab (yank) or a moved tab (cut) lands appended in it, rather
      // than the paste silently doing nothing.
      const targetIsHeader = cursorRow && isHeaderRow(cursorRow);
      const target = targetIsHeader ? null : cursorRow;
      const targetWindowId = targetIsHeader ? cursorRow.windowId : target ? target.windowId : windowId;

      if (buffer.kind === "yank") {
        const index = target ? (placement === "before" ? target.index : target.index + 1) : undefined;
        const items = buffer.items;
        createSequence(items, index, targetWindowId).then((createdIds) => {
          // A copy: its row shows the original's name and icon at once,
          // not a blank row until the new tab has loaded.
          createdIds.forEach((id, i) => items[i] && pastedLooks.set(id, items[i]));
          recordBackground(); // new tabs: the background's to undo
          refresh({ preferTabId: createdIds[0] ?? null });
        });
        return;
      }

      if (buffer.kind === "cut") {
        const tabIds = buffer.items.map((i) => i.tabId);
        const inBuffer = new Set(tabIds);
        // On a row that's in the buffer itself (the cursor stays on it
        // after dd), p and P both keep them where they are (per Kotu) —
        // pasted, so kept, not closed when you leave. (This used to do
        // nothing, so dd p still closed them.) On any other row, p / P
        // go after / before it as always.
        if (target && inBuffer.has(target.id)) {
          markPasted(tabIds, false);
          return;
        }
        moveSequence(tabIds, target?.id ?? null, placement, targetWindowId).then(() => {
          markPasted(tabIds, true);
          refresh({ preferTabId: tabIds[0] });
        });
      }
    }

    // A cut resolved by p/P: kept, not closed on leaving. One undo entry
    // (moved: the background's move is undone along with it).
    function markPasted(tabIds, moved) {
      localUndo.push({ kind: "paste", before: cutState(), moved });
      localRedo = [];
      if (pendingCloseTabId && tabIds.includes(pendingCloseTabId)) pendingCloseTabId = null; // resolved as "moved", not "closed"
      if (buffer) buffer.pasted = true;
      if (!moved) {
        renderList();
        const n = tabIds.length;
        showDeleteFeedback(container, listEl, `Kept ${n} tab${n === 1 ? "" : "s"} where ${n === 1 ? "it is" : "they are"} · ${n === 1 ? "it stays" : "they stay"} open when you leave`, "tabs", { flash: false });
      }
    }

    // u for cuts. A cut tab isn't closed until you leave (unless it's
    // pasted), so the background's undo has nothing to undo for it: this
    // picker keeps its own list. localUndo holds { kind: "cut", before }
    // (buffer, pending launch tab and selection from just before the cut)
    // and { kind: "background" } for what the background recorded (tabs
    // closed for real, a cut pasted as a move), in order. u pops one: a cut
    // goes back to how things were — out of the buffer, so leaving keeps
    // those tabs, and selected again; a background one is the
    // background's undo. Empty (older actions): the background's undo.
    // Ctrl+R mirrors it through localRedo.
    let localUndo = [];
    let localRedo = [];
    function cutState() {
      return {
        buffer: buffer ? { ...buffer, items: [...buffer.items] } : null,
        pendingCloseTabId,
        selected: new Set(selectedIds)
      };
    }
    function restoreCutState(state) {
      buffer = state.buffer ? { ...state.buffer, items: [...state.buffer.items] } : null;
      pendingCloseTabId = state.pendingCloseTabId;
      clearSelection();
      for (const id of state.selected) selectedIds.add(id);
    }
    // A cut over an earlier, unpasted one: u steps back through an empty
    // buffer first, then the earlier cut, then before that.
    function recordCut() {
      const before = cutState();
      localUndo.push({ kind: "cut", before });
      if (before.buffer?.kind === "cut" && before.buffer.items.length && !before.buffer.pasted) {
        localUndo.push({ kind: "cut", before: { buffer: null, pendingCloseTabId: null, selected: new Set(before.selected) } });
      }
      localRedo = [];
    }
    function recordBackground(closed) {
      localUndo.push(closed ? { kind: "background", closed } : { kind: "background" });
      localRedo = [];
    }

    // u and Ctrl+r after x: the rows come back (or go) the moment the key
    // is pressed, not when the browser's done reopening (or closing) the
    // tabs. x keeps the rows it closed and the row each came after; u puts
    // stand-ins for them there (ids below 0) until the real list comes,
    // and Ctrl+r takes them (or the tabs u brought back) out at once.
    let standInSeq = 0;
    let standIns = []; // { row, prevId, windowId, token }
    // While a u is on its way, a tab that wasn't there when it was pressed
    // is (almost surely) one it's bringing back, still without its address
    // or title: hidden behind its stand-in till the answer says which.
    let undoWatch = null; // { pending, base: Set of ids, answered: Set }
    const hideUnanswered = (rows) =>
      undoWatch ? rows.filter((t) => isHeaderRow(t) || t.id < 0 || undoWatch.base.has(t.id) || undoWatch.answered.has(t.id)) : rows;
    function closedRows(targets) {
      const ids = new Set(targets.map((t) => t.id));
      const out = [];
      let prev = null;
      for (const row of allTabs) {
        if (isHeaderRow(row)) {
          prev = null;
          continue;
        }
        if (ids.has(row.id)) out.push({ row: { ...row, active: false }, prevId: prev, windowId: row.windowId });
        else prev = row.id;
      }
      return out;
    }
    const rowUrl = (t) => t.target || t.url;
    // Puts the stand-ins still waiting into a list of rows (a fresh one
    // from the browser too, until their tabs are in it).
    function withStandIns(rows) {
      if (!standIns.length) return rows;
      const out = rows.slice();
      for (const s of standIns) {
        if (out.some((t) => t.id === s.row.id)) continue;
        let at = s.prevId != null ? out.findIndex((t) => !isHeaderRow(t) && t.id === s.prevId) : -1;
        if (at < 0 && s.prevId == null) {
          const header = out.findIndex((t) => isHeaderRow(t) && t.windowId === s.windowId);
          at = header; // -1: the very start
        } else if (at < 0) at = out.length - 1;
        // Its tab already back, in its place: that, not both.
        const there = out[at + 1];
        if (there && !isHeaderRow(there) && there.id >= 0 && rowUrl(there) === rowUrl(s.row)) {
          // Not loaded yet: the old title and icon till it is.
          if (!pastedLooks.has(there.id)) pastedLooks.set(there.id, { title: s.row.title, favIconUrl: s.row.favIconUrl });
          continue;
        }
        out.splice(at + 1, 0, s.row);
      }
      return out;
    }
    function relist(keepRow) {
      applySearch(committedQuery, committedKind);
      const i = keepRow ? visibleTabs.indexOf(keepRow) : -1;
      cursor = i >= 0 ? i : Math.max(0, Math.min(cursor, visibleTabs.length - 1));
      renderList();
    }
    function showRestoring(entry) {
      if (!undoWatch) undoWatch = { pending: 0, base: new Set(allTabs.filter((t) => !isHeaderRow(t) && t.id >= 0).map((t) => t.id)), answered: new Set() };
      undoWatch.pending++;
      const token = {};
      entry.token = token;
      const here = visibleTabs[cursor];
      standIns = standIns.concat(entry.closed.map((c) => ({ row: { ...c.row, id: -++standInSeq, standIn: true }, prevId: c.prevId, windowId: c.windowId, token })));
      allTabs = withStandIns(allTabs);
      relist(here);
      if (cursorToRestored) {
        const first = visibleTabs.findIndex((t) => t.standIn && standIns.some((s) => s.token === token && s.row.id === t.id));
        if (first >= 0) cursor = first;
        renderList();
      }
    }
    function showClosingAgain(entry) {
      // The tabs u brought back, or (not back yet) their stand-ins.
      const ids = entry.restoredIds || standIns.filter((s) => s.token === entry.token).map((s) => s.row.id);
      standIns = standIns.filter((s) => s.token !== entry.token);
      entry.redoing = true;
      for (const id of ids) closingIds.add(id);
      dropClosing();
      renderList();
    }
    // What a cut tab's fate is: in the buffer and not yet pasted.
    const pendingCutIds = () => new Set(buffer?.kind === "cut" && !buffer.pasted ? buffer.items.map((i) => i.tabId) : []);
    // Restores a state and says what changed: "Uncut 3 tabs · they stay
    // open when you leave", "Cut 2 tabs again · …", or both.
    function swapCutState(state) {
      const was = pendingCutIds();
      restoreCutState(state);
      const now = pendingCutIds();
      const off = [...was].filter((id) => !now.has(id)).length;
      const on = [...now].filter((id) => !was.has(id)).length;
      renderList();
      const tabs = (n) => `${n} tab${n === 1 ? "" : "s"}`;
      const parts = [];
      if (off) parts.push(`Uncut ${tabs(off)} · ${off === 1 ? "it stays" : "they stay"} open when you leave`);
      if (on) parts.push(`Cut ${tabs(on)} again · closed when you leave unless pasted`);
      if (!parts.length && !now.size) parts.push("Nothing cut");
      if (parts.length) showDeleteFeedback(container, listEl, parts.join(" · "), "tabs", { flash: false });
    }

    function undo() {
      const entry = localUndo.pop();
      if (entry && entry.kind === "cut") {
        localRedo.push({ kind: "cut", after: cutState() });
        swapCutState(entry.before);
        return;
      }
      if (entry && entry.kind === "paste") {
        localRedo.push({ kind: "paste", after: cutState(), moved: entry.moved });
        swapCutState(entry.before);
        if (entry.moved) backgroundUndo();
        return;
      }
      if (entry && entry.closed) {
        const redoEntry = { kind: "background", closed: entry.closed };
        localRedo.push(redoEntry);
        showRestoring(redoEntry);
        backgroundUndo(redoEntry);
        return;
      }
      if (entry) localRedo.push({ kind: "background" });
      backgroundUndo();
    }

    // Both: the cursor goes to a tab they brought back if that option's on
    // (vimscopeUndoCursorToRestored), else stays on its tab.
    function afterHistory(response, held = true) {
      const restored = (response && response.restored) || [];
      if (held) historyEnd();
      refresh(cursorToRestored && restored.length ? { preferAnyOf: restored } : {});
    }

    // shown: the redo entry whose rows are already on screen (stand-ins);
    // then other keys needn't wait for the answer.
    function backgroundUndo(shown) {
      historyStart(!shown);
      chrome.runtime.sendMessage({ type: "vimscope:undo" }, (response) => {
        if (shown) {
          shown.restoredIds = (response && response.restored) || [];
          if (undoWatch) {
            for (const id of shown.restoredIds) undoWatch.answered.add(id);
            if (--undoWatch.pending <= 0) undoWatch = null;
          }
          // Back, but not loaded yet: the old title and icon till they are
          // (reopened left to right, the order x closed them in).
          shown.restoredIds.forEach((id, i) => {
            const c = shown.closed[i];
            if (c && !pastedLooks.has(id)) pastedLooks.set(id, { title: c.row.title, favIconUrl: c.row.favIconUrl });
          });
          standIns = standIns.filter((s) => s.token !== shown.token);
          // Ctrl+r already pressed: they're closing again.
          if (shown.redoing) for (const id of shown.restoredIds) closingIds.add(id);
        }
        afterHistory(response, !shown);
        // A just-recreated tab's title/favicon aren't populated until its page
        // finishes loading; a short follow-up refresh picks them up without
        // requiring a second manual undo press to "see" it.
        setTimeout(() => {
          if (!destroyed) refresh();
        }, 400);
      });
    }

    function redo() {
      const entry = localRedo.pop();
      if (entry && entry.kind === "cut") {
        localUndo.push({ kind: "cut", before: cutState() });
        swapCutState(entry.after);
        return;
      }
      if (entry && entry.kind === "paste") {
        localUndo.push({ kind: "paste", before: cutState(), moved: entry.moved });
        swapCutState(entry.after);
        if (entry.moved) backgroundRedo();
        return;
      }
      if (entry && entry.closed) {
        localUndo.push({ kind: "background", closed: entry.closed });
        showClosingAgain(entry);
        backgroundRedo(entry);
        return;
      }
      if (entry) localUndo.push({ kind: "background" });
      backgroundRedo();
    }

    function backgroundRedo(shown) {
      historyStart(!shown);
      chrome.runtime.sendMessage({ type: "vimscope:redo" }, (response) => {
        if (shown) {
          // Closed now (or, not back from u yet when it was pressed, never
          // shown): the list from here on is the browser's.
          for (const id of shown.restoredIds || []) closingIds.delete(id);
          for (const id of [...closingIds]) if (id < 0) closingIds.delete(id);
        }
        afterHistory(response, !shown);
        setTimeout(() => {
          if (!destroyed) refresh();
        }, 400);
      });
    }

    function enterSearch(kind) {
      // A live Shift-V block can't meaningfully keep tracking [visualAnchor,
      // cursor] once keystrokes stop being cursor motions at all (typing
      // into the search bar) — whatever's already selected is untouched.
      visualModeActive = false;
      searchMode = true;
      searchKind = kind;
      searchPrefixEl.textContent = searchKeyLabel(keyTranslator, kind);
      searchInputEl.value = committedKind === kind ? committedQuery : "";
      searchBarEl.style.display = "flex";
      applySearch(searchInputEl.value, searchKind);
      if (searchKind === "fuzzy") cursor = firstNonHeaderIndex();
      renderList();
      searchInputEl.focus();
    }

    function exitSearch() {
      searchMode = false;
      searchBarEl.style.display = "none";
      container.focus();
    }

    function onSearchInput() {
      if (insertMode) {
        if (suggestionsOpen) updateSuggestions();
        return;
      }
      applySearch(searchInputEl.value, searchKind);
      if (searchKind === "fuzzy") cursor = firstNonHeaderIndex();
      renderList();
    }

    // Flattens a bookmarks tree (as returned by vimscope:get_bookmarks) down
    // to just its leaf nodes (folders themselves aren't suggestible URLs).
    function flattenBookmarks(node, out) {
      if (node.url) out.push({ title: node.title || node.url, url: node.url });
      (node.children || []).forEach((child) => flattenBookmarks(child, out));
    }

    async function ensureBookmarksFlatCache() {
      if (bookmarksFlatCache) return bookmarksFlatCache;
      const response = await chrome.runtime.sendMessage({ type: "vimscope:get_bookmarks" });
      const out = [];
      (response?.tree || []).forEach((root) => flattenBookmarks(root, out));
      bookmarksFlatCache = out;
      return bookmarksFlatCache;
    }

    function renderSuggestions() {
      if (!suggestionsOpen || !suggestions.length) {
        suggestionsPanelEl.style.display = "none";
        setHTML(suggestionsPanelEl, "");
        return;
      }
      suggestionsPanelEl.style.display = "block";
      setHTML(
        suggestionsPanelEl,
        suggestions
          .map((s, index) => {
            const favicon = `<img class="favicon" src="${escapeHtml(faviconUrlFor(s.url))}" />`;
            const classes = ["row"];
            if (index === suggestionCursor) classes.push("active");
            return `
            <div class="${classes.join(" ")}" data-suggestion-index="${index}">
              ${favicon}
              <span class="title">${escapeHtml(s.title)}</span>
              <span class="url">${escapeHtml(s.url)}</span>
              <span class="marker">${s.source === "bookmark" ? "★ bookmark" : "history"}</span>
            </div>
          `;
          })
          .join("")
      );
    }

    function closeSuggestions() {
      suggestionsOpen = false;
      suggestions = [];
      suggestionCursor = -1;
      renderSuggestions();
    }

    function moveSuggestionCursor(delta) {
      if (!suggestions.length) return;
      suggestionCursor = (suggestionCursor + delta + suggestions.length) % suggestions.length;
      renderSuggestions();
    }

    // Re-fuzzes both corpora against the current input on every keystroke
    // while the panel is open. History is re-fetched from chrome.history.search
    // itself each time (its own text param does the coarse filtering so this
    // never has to hold all of history client-side); bookmarks were already
    // fetched once wholesale, so only the local fuzzyScore pass runs again
    // for those. Empty query deliberately skips bookmarks and shows history
    // alone — chrome.history.search("") already returns recency-ordered
    // results, exactly the "recently visited" default fzf's own Ctrl-r shows
    // before you've typed anything; folding in un-scored bookmarks here
    // would just interleave arbitrary tree order ahead of that.
    async function updateSuggestions() {
      if (!suggestionsOpen) return;
      const query = searchInputEl.value.trim();
      const seq = ++suggestionRequestSeq;

      const [historyResp, bookmarksFlat] = await Promise.all([
        chrome.runtime.sendMessage({ type: "vimscope:search_history", text: query, maxResults: 20 }),
        ensureBookmarksFlatCache()
      ]);
      if (seq !== suggestionRequestSeq) return; // superseded by a later keystroke

      const scoredHistory = [];
      for (const item of historyResp?.items || []) {
        const score = query ? fuzzyScore(query, `${item.title} ${item.url}`) : 0.1;
        if (score === null) continue;
        scoredHistory.push({ title: item.title || item.url, url: item.url, source: "history", score });
      }

      const scoredBookmarks = [];
      if (query) {
        for (const item of bookmarksFlat) {
          const score = fuzzyScore(query, `${item.title} ${item.url}`);
          if (score === null) continue;
          scoredBookmarks.push({ title: item.title, url: item.url, source: "bookmark", score });
        }
      }

      const seenUrls = new Set();
      suggestions = [...scoredBookmarks, ...scoredHistory]
        .sort((a, b) => b.score - a.score)
        .filter((item) => {
          if (seenUrls.has(item.url)) return false;
          seenUrls.add(item.url);
          return true;
        })
        .slice(0, 8);
      suggestionCursor = suggestions.length ? 0 : -1;
      renderSuggestions();
    }

    function toggleSuggestions() {
      insertSuggestionsToggled = true;
      if (suggestionsOpen) {
        closeSuggestions();
      } else {
        suggestionsOpen = true;
        updateSuggestions();
      }
    }

    function commitSearch() {
      committedQuery = searchInputEl.value;
      committedKind = searchKind;
      exitSearch();
      applySearch(committedQuery, committedKind);
      if (committedKind === "regex") {
        jumpToNearestMatch();
      } else {
        cursor = firstNonHeaderIndex();
        renderList();
      }
    }

    function cancelSearch() {
      exitSearch();
      applySearch(committedQuery, committedKind);
      renderList();
    }

    // Insert-family (i/I/a/A/0/$) — opens the same shared bar as / and ?,
    // just with a distinct prefix and no live filtering (see onSearchInput).
    // action records which of the six keys triggered this, read back by
    // commitInsert() once Enter is pressed.
    function enterInsert(action) {
      // Same reasoning as enterSearch()'s own reset.
      visualModeActive = false;
      insertMode = true;
      insertAction = action;
      searchPrefixEl.textContent = ">";
      searchInputEl.value = "";
      searchBarEl.style.display = "flex";
      closeSuggestions();
      insertSuggestionsToggled = false;
      if (insertSuggestionsOpenByDefault) {
        suggestionsOpen = true;
        updateSuggestions();
      }
      searchInputEl.focus();
    }

    function exitInsert() {
      insertMode = false;
      insertAction = null;
      searchBarEl.style.display = "none";
      closeSuggestions();
      container.focus();
    }

    function cancelInsert() {
      exitInsert();
    }


    // Activates the given tab and closes the picker — the "jump straight
    // there" path for insert-family actions whose per-key insertJumpAfter
    // setting is on, sharing the exact same vimscope:activate_tab call and
    // finalizeAndClose() cleanup activateCursor() uses for Enter/l on an
    // existing row, so "keep picker open after activate" and the unpasted-
    // cut-buffer-on-exit handling both compose for free here too.
    function jumpToTab(tabId, tabWindowId) {
      chrome.runtime.sendMessage(
        { type: "vimscope:activate_tab", tabId, windowId: tabWindowId, reopen: keepOpenAfterActivate, mode, displayType },
        () => finalizeAndClose()
      );
    }

    // Enter, while insert-mode's bar is open — dispatches based on which of
    // the six keys opened it. `i` updates the hovered tab in place
    // (vimscope:update_tab_url, new — every other action just reuses
    // vimscope:create_tab with a different index, no new message needed).
    // Whether the result is then jumped to (activate + close, like Enter/l
    // on an existing row) or just left as a background edit to the list
    // (the original behavior) is insertJumpAfter's per-key, options-page
    // setting — independently configurable per action, not one shared
    // on/off switch.
    function commitInsert() {
      const action = insertAction;
      // A highlighted suggestion wins over the literally-typed text — its
      // url is used as-is, bypassing parseInsertInput() entirely (it's
      // already a real URL, not something that needs domain-vs-search
      // sniffing).
      const chosenSuggestion = suggestionsOpen && suggestionCursor >= 0 ? suggestions[suggestionCursor] : null;
      const raw = searchInputEl.value.trim();
      exitInsert();
      if (!chosenSuggestion && !raw) return;
      const url = chosenSuggestion ? chosenSuggestion.url : parseInsertInput(raw);
      const cursorRow = visibleTabs[cursor] || null;
      // A header row is never "hovered" as a tab (nothing to retarget/index
      // relative to) — but its own windowId still gets used below as the
      // insert target, so a new tab lands in whichever window's header you
      // were on rather than silently falling back to launchWindowId.
      const hovered = cursorRow && !isHeaderRow(cursorRow) ? cursorRow : null;
      const insertWindowId = hovered ? hovered.windowId : cursorRow && isHeaderRow(cursorRow) ? cursorRow.windowId : windowId;
      const shouldJump = !!insertJumpAfter[action];

      if (action === "i") {
        if (!hovered) return;
        chrome.runtime.sendMessage({ type: "vimscope:update_tab_url", tabId: hovered.id, url }, () => {
          if (shouldJump) jumpToTab(hovered.id, hovered.windowId);
          else refresh();
        });
        return;
      }

      let index;
      if (action === "I") index = hovered ? hovered.index : undefined;
      else if (action === "a") index = hovered ? hovered.index + 1 : undefined;
      else if (action === "0") index = 0;
      // "A"/"$" (and I/a with nothing hovered) leave index undefined —
      // chrome.tabs.create's own default, appended at the very end.

      chrome.runtime.sendMessage(
        { type: "vimscope:create_tab", url, windowId: insertWindowId, active: false, index },
        (response) => {
          const newTab = response?.tab;
          if (shouldJump && newTab) jumpToTab(newTab.id, newTab.windowId);
          else refresh({ preferTabId: newTab?.id ?? null });
        }
      );
    }

    // In regex mode, matchIds holds exactly the matches (already excludes
    // headers, since a header row is never itself a match) — use it
    // directly. Otherwise (fuzzy mode, where matchIds is never populated,
    // or no filter at all) fall back to whatever's currently in
    // visibleTabs, which already reflects a fuzzy filter's own narrowing
    // (or the full unfiltered list, selecting everything on screen instead
    // of being a no-op) — header rows filtered out explicitly, since
    // (unlike a real tab) they have no .id at all to add to the Set.
    function selectAllVisible() {
      const ids = matchIds || new Set(visibleTabs.filter((t) => !isHeaderRow(t)).map((t) => t.id));
      for (const id of ids) selectedIds.add(id);
      renderList();
    }

    function handleSearchInputKey(event) {
      event.stopPropagation();
      // Ctrl-p/Ctrl-j/Ctrl-k are insert-mode-only, and plain j/k aren't
      // usable for suggestion navigation since they're just characters
      // being typed into the field — same reasoning as the letter-vs-Ctrl
      // choice documented in DESIGN.md §4.
      if (insertMode && event.ctrlKey && event.key === "p") {
        event.preventDefault();
        toggleSuggestions();
        return;
      }
      if (insertMode && suggestionsOpen && event.ctrlKey && event.key === "j") {
        event.preventDefault();
        moveSuggestionCursor(1);
        return;
      }
      if (insertMode && suggestionsOpen && event.ctrlKey && event.key === "k") {
        event.preventDefault();
        moveSuggestionCursor(-1);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        if (insertMode) commitInsert();
        else commitSearch();
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (insertMode) cancelInsert();
        else cancelSearch();
      }
    }

    function handleKey(event) {
      if (globalThis.VimscopeKeysPanel?.takeSummaryKey?.(event)) return;
      if (jumpHints) {
        jumpHints.handleKey(event);
        return;
      }
      if (keymapPanel) {
        keymapPanel.handleKey(event);
        return;
      }
      // Shift, Ctrl, Alt or Meta on its own is half of a key (Shift, then
      // G): never a key, so it mustn't cancel a waiting d / y / g / Z
      // (dG, yG, d5G…) the way any other key does.
      if (MODIFIER_ONLY.has(event.key)) return;
      if (holdsForHistory(event)) return;
      if (donate && donate.handleKey(event)) return;
      if (repeatGuard(event, [K("cut"), K("yank")])) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event = keyTranslator.translate(event, { digitsAreCount: pendingCount !== "" || pendingOperator !== null });
      event.stopPropagation();

      // Any key other than a repeat D cancels a pending bulk-close (D)
      // confirmation — same "an unrelated key cancels the pending state"
      // convention used throughout this file (pendingG, bookmarks-mode's
      // own pendingBulkOpenConfirm/pendingBulkDeleteConfirm).
      if (event.key !== "D" && pendingBulkCloseConfirm) {
        pendingBulkCloseConfirm = false;
        clearTimeout(pendingBulkCloseConfirmTimer);
        renderList();
      }

      if (pendingG) {
        pendingG = false;
        clearTimeout(pendingGTimer);
        if (event.key === "g") {
          event.preventDefault();
          jumpTop();
        }
        return;
      }

      // ZZ — see startSessionBookmark(). Anything but a second Z cancels.
      if (pendingZ) {
        pendingZ = false;
        clearTimeout(pendingZTimer);
        if (event.key === "Z") {
          event.preventDefault();
          startSessionBookmark("restart");
        } else if (event.key === "X") {
          event.preventDefault();
          startSessionBookmark("close");
        } else {
          renderList();
        }
        return;
      }

      // d/y operator+motion: dd/yy (whole cursor row), d{n}j/y{n}j and
      // d{n}k/y{n}k (n rows down/up inclusive of cursor, n defaulting to 1),
      // dgg/ygg (cursor to top inclusive) — mirrors vim's own operator+motion
      // grammar, just applied to rows instead of characters/lines. An
      // unrecognized key while an operator is pending cancels it outright
      // (matching vim: an invalid motion just cancels, it doesn't also fire
      // as if it'd been pressed on its own).
      if (pendingOperator) {
        const op = pendingOperator;

        if (pendingOperatorG) {
          event.preventDefault();
          clearPendingOperator();
          if (event.key === "g") {
            if (op === "d") cutRange(0, cursor);
            else yankRange(0, cursor);
          }
          return;
        }

        if (/^[0-9]$/.test(event.key) && !(pendingOperatorCount === "" && event.key === "0")) {
          event.preventDefault();
          pendingOperatorCount += event.key;
          scheduleOperatorTimeout();
          return;
        }

        if (event.key === op) {
          event.preventDefault();
          clearPendingOperator();
          if (op === "d") handleDD();
          else handleYank();
          return;
        }

        if (event.key === "g") {
          event.preventDefault();
          pendingOperatorG = true;
          scheduleOperatorTimeout();
          return;
        }

        // dG/yG: cursor to the bottom, inclusive — or, with a count
        // (d5G/5dG), cursor to row n, either direction — dgg's mirror image.
        if (event.key === "G") {
          event.preventDefault();
          const last = visibleTabs.length - 1;
          const target =
            pendingOperatorCount === "" ? last : Math.min(last, Math.max(1, parseInt(pendingOperatorCount, 10)) - 1);
          clearPendingOperator();
          if (last < 0) return;
          const [lo, hi] = [Math.min(cursor, target), Math.max(cursor, target)];
          if (op === "d") cutRange(lo, hi);
          else yankRange(lo, hi);
          return;
        }

        if (event.key === "j" || event.key === "k") {
          event.preventDefault();
          const n = pendingOperatorCount === "" ? 1 : Math.max(1, parseInt(pendingOperatorCount, 10));
          clearPendingOperator();
          const [startIdx, endIdx] = event.key === "j" ? [cursor, cursor + n] : [cursor - n, cursor];
          if (op === "d") cutRange(startIdx, endIdx);
          else yankRange(startIdx, endIdx);
          return;
        }

        event.preventDefault();
        clearPendingOperator();
        return;
      }

      // !event.shiftKey on both branches: Shift-1..Shift-9 (window-header
      // jump, below) must not get swallowed as a count-prefix digit first.
      // §4/§13's window-jump binding settled on Shift rather than the
      // originally-considered Ctrl-<N> specifically because Chrome/Brave
      // itself already reserves Ctrl-1..Ctrl-9 as a built-in "switch to
      // tab N" browser shortcut — that would very likely intercept the
      // keystroke at the browser-chrome level before this content script's
      // keydown listener ever saw it, the same way a real accelerator key
      // always wins over page-level JS. Detected via event.code
      // ("Digit1".."Digit9", the physical key) rather than event.key,
      // since Shift remaps event.key to a layout-dependent shifted symbol
      // (e.g. "!" for Shift-1 on a US layout) that isn't portable across
      // keyboard layouts; event.code stays the same physical key
      // regardless of layout or modifiers.
      if ((/^[1-9]$/.test(event.key) && !event.shiftKey) || (pendingCount !== "" && event.key === "0" && !event.shiftKey)) {
        event.preventDefault();
        pendingCount += event.key;
        return;
      }
      const hadExplicitCount = pendingCount !== "";
      const count = hadExplicitCount ? Math.max(1, parseInt(pendingCount, 10)) : 1;
      pendingCount = "";

      if (event.ctrlKey && event.key === "d") {
        event.preventDefault();
        moveCursor(10);
        return;
      }
      if (event.ctrlKey && event.key === "u") {
        event.preventDefault();
        moveCursor(-10);
        return;
      }
      if (event.ctrlKey && event.key === "r") {
        event.preventDefault();
        redo();
        return;
      }
      if (event.ctrlKey && event.key === "a") {
        event.preventDefault();
        selectAllVisible();
        return;
      }
      if (event.ctrlKey && event.key === "o") {
        event.preventDefault();
        toggleAllWindowsView();
        return;
      }
      if (event.ctrlKey && event.key === "b") {
        event.preventDefault();
        startSessionBookmark("all");
        return;
      }
      if (event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
        event.preventDefault();
        jumpToWindowHeader(Number(event.code.slice(5)));
        return;
      }

      switch (event.key) {
        case "j":
          event.preventDefault();
          moveCursor(count);
          break;
        case "k":
          event.preventDefault();
          moveCursor(-count);
          break;
        case "g":
          event.preventDefault();
          if (hadExplicitCount) {
            jumpToRowNumber(count);
          } else {
            pendingG = true;
            pendingGTimer = setTimeout(() => {
              pendingG = false;
            }, CHORD_TIMEOUT_MS);
          }
          break;
        case "G":
          event.preventDefault();
          if (hadExplicitCount) {
            jumpToRowNumber(count);
          } else {
            jumpBottom();
          }
          break;
        case "d":
          event.preventDefault();
          pendingOperator = "d";
          pendingOperatorCount = "";
          pendingOperatorG = false;
          scheduleOperatorTimeout();
          break;
        case "D":
          event.preventDefault();
          handleRangeClose();
          break;
        case "x":
          event.preventDefault();
          handleX();
          break;
        case "y":
          event.preventDefault();
          pendingOperator = "y";
          pendingOperatorCount = "";
          pendingOperatorG = false;
          scheduleOperatorTimeout();
          break;
        case "p":
          event.preventDefault();
          handlePaste("after");
          break;
        case "P":
          event.preventDefault();
          handlePaste("before");
          break;
        case "b":
          event.preventDefault();
          startSessionBookmark("window");
          break;
        case "m":
          event.preventDefault();
          toggleMuteTargets();
          break;
        case "M":
          event.preventDefault();
          toggleMediaTargets();
          break;
        case ":":
          event.preventDefault();
          startCommandLine();
          break;
        case "Z": {
          event.preventDefault();
          pendingZ = true;
          clearTimeout(pendingZTimer);
          pendingZTimer = setTimeout(() => {
            pendingZ = false;
            if (!destroyed) renderList();
          }, CHORD_TIMEOUT_MS * 3);
          const again = keyTranslator.keymap?.saveAndRestart || "Z";
          const closeKey = keyTranslator.keymap?.saveAndClose ?? "X";
          statusEl.textContent = `Vimscope — ${again} again: bookmark every tab here, close this window and start fresh${
            closeKey ? ` · ${closeKey}: bookmark every tab here and close this window` : ""
          } · any other key cancels`;
          break;
        }
        case "B":
          event.preventDefault();
          startBookmarkTabs();
          break;
        case "i":
          event.preventDefault();
          if (isHeaderRow(visibleTabs[cursor])) startWindowRename(visibleTabs[cursor]);
          else enterInsert("i");
          break;
        case "I":
          event.preventDefault();
          enterInsert("I");
          break;
        case "a":
          event.preventDefault();
          enterInsert("a");
          break;
        case "A":
          event.preventDefault();
          enterInsert("A");
          break;
        case "0":
          event.preventDefault();
          enterInsert("0");
          break;
        case "$":
          event.preventDefault();
          enterInsert("$");
          break;
        case "w":
          event.preventDefault();
          startRowHints();
          break;
        case "?":
          event.preventDefault();
          openKeysPanel();
          break;
        case "-":
          event.preventDefault();
          jumpToActiveTab();
          break;
        case "o":
          event.preventDefault();
          navigateHistory(-1);
          break;
        case "O":
          event.preventDefault();
          navigateHistory(1);
          break;
        case " ":
          event.preventDefault();
          toggleSelected();
          break;
        case "V":
          event.preventDefault();
          // A second Shift-V leaves it, like vim's V — same as the first
          // Escape (closeOrClearState()): stops extending, keeps what's
          // selected.
          if (visualModeActive) closeOrClearState();
          else enterVisualMode();
          break;
        case "/":
          event.preventDefault();
          enterSearch("fuzzy");
          break;
        case "S":
          event.preventDefault();
          setSuperSearch(!superSearch);
          break;
        case "R": {
          // Regex search: show only the matches, or every tab with the
          // matches marked (also sets what the next > search does).
          event.preventDefault();
          regexNarrow = !regexNarrow;
          if (committedQuery && committedKind === "regex") {
            const prevId = visibleTabs[cursor]?.id ?? null;
            applySearch(committedQuery, committedKind);
            const idx = prevId != null ? visibleTabs.findIndex((row) => row.id === prevId && !isHeaderRow(row)) : -1;
            cursor = idx >= 0 ? idx : firstNonHeaderIndex();
            renderList();
          } else {
            showNote(
              regexNarrow
                ? `Regex search (${K("searchRegex")}) now shows only matches (${K("toggleRegexNarrow")} shows all)`
                : `Regex search (${K("searchRegex")}) now shows every tab, matches marked (${K("toggleRegexNarrow")} shows only matches)`,
              REGEX_HINT_MS
            );
          }
          break;
        }
        case ">":
          event.preventDefault();
          enterSearch("regex");
          break;
        case "n":
          event.preventDefault();
          cycleMatch(1);
          break;
        case "N":
          event.preventDefault();
          cycleMatch(-1);
          break;
        case "u":
          event.preventDefault();
          undo();
          break;
        case "Enter":
        case "l":
          event.preventDefault();
          activateCursor();
          break;
        case "h":
          // A true toggle, same as Ctrl-o — turns all-windows view on from
          // single-window view (cursor lands on the header you came from),
          // or back off from all-windows view (cursor resets to the top).
          // Unlike bookmarks mode's own h (go up a folder level), tabs
          // mode has no other use for h, so this can't collide with
          // anything else here.
          event.preventDefault();
          toggleAllWindowsView();
          break;
        case "Escape":
          event.preventDefault();
          closeOrClearState();
          break;
        case "q":
          event.preventDefault();
          closeOrClearState();
          break;
      }
    }

    function initialLoad(startOnActive, rows) {
      const fetch = rows
        ? (callback) => {
            allTabs = tutorGoal && tutorGoal.disguise ? rows.map((t) => (isHeaderRow(t) ? t : tutorDisguise(t))) : rows;
            callback();
          }
        : fetchRows;
      fetch(() => {
        applySearch(committedQuery, committedKind);
        // findIndex(t => t.active) naturally skips header rows (they have
        // no .active field at all) and, since the launch window is always
        // first in all-windows view, naturally finds THAT window's active
        // tab first even when other windows' own active tabs also exist
        // further down the list — exactly "the tab you were on when you
        // opened the picker," unchanged from single-window view.
        if (startOnActive) {
          const idx = visibleTabs.findIndex((t) => t.active);
          cursor = idx >= 0 ? idx : 0;
        } else {
          cursor = 0;
        }
        renderList();
        // startInInsert (empty-list fallback landing on blank.html — see
        // background.js's vimscope:finalize_pending_close) wins over
        // startInSearch (Ctrl-/) if somehow both were set; in practice
        // they're mutually exclusive by how each is triggered.
        if (startInInsert) enterInsert("i");
        else if (startInSearch) enterSearch("fuzzy");
        gate.reveal();
        ready = true;
      });
    }
    // Loaded, and in search / insert if it opened that way (see isReady()).
    let ready = false;

    function load() {
      // Sent along to open with (no "loading…", no round trip).
      // A microtask, not now: after the overlay's shown and focused, as an
      // answer would be, but before the page paints.
      if (initial?.tabs) {
        const result = initial.store || {};
        gate.ready().then(() => {
          if (!destroyed) initialLoad(CURSOR_START_KEY in result ? !!result[CURSOR_START_KEY] : true, initial.tabs);
        });
        return;
      }
      Promise.all([chrome.storage.local.get(CURSOR_START_KEY), gate.ready()]).then(([result]) => {
        if (destroyed) return;
        const startOnActive = CURSOR_START_KEY in result ? !!result[CURSOR_START_KEY] : true;
        initialLoad(startOnActive);
      });
    }

    // Real key presses only (ctrl-bracket.js's VimscopeKeys). One wrapper
    // per handler, so destroy() removes the very listener added here.
    const realWrappers = new Map();
    const real = (fn) => {
      if (!realWrappers.has(fn)) realWrappers.set(fn, (event) => globalThis.VimscopeKeys?.isReal(event) !== false && fn(event));
      return realWrappers.get(fn);
    };
    container.addEventListener("keydown", real(handleKey));
    searchInputEl.addEventListener("keydown", real(handleSearchInputKey));
    folderNameInputEl.addEventListener("keydown", real(handleFolderNameKey));
    searchInputEl.addEventListener("input", onSearchInput);
    const cleanupLiveTabsRefresh = setUpLiveTabsRefresh(() => scheduleLiveRefresh(liveRefreshMs, true));
    // The tutor's marks changed (undo done: the junk tabs now want Ctrl+R):
    // fetched again, for a disguise that came or went.
    const onTutorMarks = () => !destroyed && refresh();
    tutorGoalListeners.add(onTutorMarks);
    load();
    // As in bookmarks mode: once the Ko-fi corner and settings are in,
    // the cursor's row back in view.
    gate.settled().then(() => !destroyed && scrollActiveIntoView());

    return {
      focus() {
        // The real DOM-focus target is searchInputEl (a genuine <input>)
        // whenever insert/search mode is active, not container — typed
        // keystrokes only land in the field if it actually holds focus,
        // container's own keydown listener is irrelevant to it. Used for
        // blank.html's repeated post-load refocus attempts (see there),
        // which race against Brave's own "focus the address bar on a
        // fresh new tab" behavior.
        if (folderNameMode) folderNameInputEl.focus();
        else if (insertMode || searchMode) searchInputEl.focus();
        else container.focus();
      },
      // Called directly (not via native dispatch) by global-hotkeys.js's
      // own window-capture listener when the panel's open — see the
      // bookmarks-mode picker's own handleGlobalKeydown() for the full
      // reasoning (same mechanism, same reason). Mirrors focus()'s own
      // insertMode/searchMode check just above, rather than inspecting
      // DOM focus state, to decide which of this mode's two listeners
      // would otherwise have received the event.
      // Keys typed before the tabs have loaded (and search mode has
      // started, for /) are held for it (overlay.js's replay(),
      // global-hotkeys.js) until this says yes.
      isReady: () => ready || destroyed,
      handleGlobalKeydown(event) {
        if (folderNameMode) handleFolderNameKey(event);
        else if (insertMode || searchMode) handleSearchInputKey(event);
        else handleKey(event);
      },
      destroy() {
        destroyed = true;
        stopKeepingCursorInView();
        if (keymapPanel) keymapPanel.close();
        keyTranslator.dispose();
        donate?.dispose();
        clearTimeout(pendingGTimer);
        clearTimeout(pendingOperatorTimer);
        clearTimeout(pendingZTimer);
        clearTimeout(statusNoteTimer);
        clearTimeout(pendingBulkCloseConfirmTimer);
        clearTimeout(liveRefreshTimer);
        cleanupFontSizing();
        cleanupLiveTabsRefresh();
        tutorGoalListeners.delete(onTutorMarks);
        container.removeEventListener("keydown", real(handleKey));
        searchInputEl.removeEventListener("keydown", real(handleSearchInputKey));
        searchInputEl.removeEventListener("input", onSearchInput);
        folderNameInputEl.removeEventListener("keydown", real(handleFolderNameKey));
      }
    };
  }

  return { createPicker, setHTML, fuzzyScore, parseInsertInput };
})();
