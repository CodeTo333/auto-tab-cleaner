(function () {
  // Vimium-style page navigation (page-nav.js) — the action list, default
  // bindings and storage keys, shared by the content script and
  // keybindings.html's "Page navigation" section. Loaded both as a content
  // script (manifest + background.js's executeScript backstop, so it can
  // run twice in one tab — hence the guard) and as a plain <script> there.
  if (globalThis.VimscopePageNavKeymap) return;

  // Default on. options.html and keybindings.html both show a checkbox for
  // this same key.
  const ENABLED_KEY = "vimscopePageNavEnabled";
  // { actionName: binding } — only actions the user has changed are
  // stored; anything absent falls back to ACTIONS' default. An empty string
  // means "deliberately unbound".
  const KEYMAP_KEY = "vimscopePageNavKeymap";
  const SCROLL_STEP_KEY = "vimscopePageNavScrollStep";
  const DEFAULT_SCROLL_STEP = 60;
  const SMOOTH_SCROLL_KEY = "vimscopePageNavSmoothScroll";
  const HINT_CHARS_KEY = "vimscopePageNavHintChars";
  // Whether bare 0 / $ also jump to the first / last tab, alongside g0 /
  // g$. Default on; off takes those two bindings out of play without
  // touching what they're bound to.
  const BARE_TAB_JUMPS_KEY = "vimscopePageNavBareTabJumps";
  const BARE_TAB_JUMP_ACTIONS = ["firstTabBare", "lastTabBare"];
  const DEFAULT_HINT_CHARS = "sadfjklewcmpgh";
  // Vimscope style's default (HINT_STYLE_KEY): without the moving keys
  // (j k h l d u g) or o b x, which keep their jobs while f's labels are
  // up. Vimium style keeps Vimium's above; characters you set are used
  // either way.
  const DEFAULT_VIMSCOPE_HINT_CHARS = "safewqrcmptyivn";
  // Multi-follow (g f)'s labels: lower-case letters and symbols. While it's
  // on these are label keys and nothing else; every key not in it does
  // what it always does. The default leaves out the moving keys (j k h l
  // d u g) and the picker's (o b) and x; capitals are never labels, so G
  // J K X… always work.
  // f / F / yf's labels: "vimscope" — in the hint characters' own order
  // (the first label the first things, the last ones start two-key
  // labels), and any other key closes them and does its usual job; or
  // "vimium" — Vimium's order, other keys ignored.
  const HINT_STYLE_KEY = "vimscopeHintStyle";
  const HINT_STYLES = ["vimscope", "vimium"];
  const STICKY_HINT_CHARS_KEY = "vimscopeStickyHintChars";
  // f / F / g f / g F (Vimscope style) while the page moves: by default
  // the labels ride along with what they're on; with this on they hide
  // while it moves (what ; switches to) and come back when you let go of
  // the key, or after HINTS_RETURN_MS_KEY without movement.
  const HINTS_HIDE_KEY = "vimscopeHintsHideWhileMoving";
  // Sites (one pattern a line, as the Sites list) that do the opposite of
  // HINTS_HIDE_KEY.
  const HINTS_HIDE_SITES_KEY = "vimscopeHintsHideSites";
  const HINTS_RETURN_MS_KEY = "vimscopeHintsReturnMs";
  const DEFAULT_HINTS_RETURN_MS = 200;
  // The marks list (` / ' on a page) opens with preview on.
  const MARKS_PREVIEW_KEY = "vimscopeMarksPreviewDefault";
  // g f / g F: Shift held while typing a label (a letter) opens it the way
  // Shift switched links to, instead of that capital doing its own job.
  // On by default.
  const STICKY_SHIFT_PICK_KEY = "vimscopeStickyShiftPick";
  // The same for f / F / yf and your hint modes (Vimscope style; Vimium
  // style always picks with Shift held). On by default.
  const HINT_SHIFT_PICK_KEY = "vimscopeHintShiftPick";
  // Where link hint labels are drawn on a website. Closed (on by default):
  // in the page, in a closed shadow root, so its scripts can't read the
  // labels. In a frame (off by default): Vimscope's own (ui.html), out of
  // the page entirely, but the labels trail the page a little while it
  // scrolls. README, "Frames by default".
  const HINTS_CLOSED_KEY = "vimscopeHintsClosed";
  const HINTS_IN_FRAME_KEY = "vimscopeHintsInFrame";
  // (; isn't in it: it's hintFollowToggle's key.)
  const DEFAULT_STICKY_HINT_CHARS = "saweqrtyipcvnmz,.";
  // Lower-case, no digits or spaces, each once (fewer than 2 → "").
  const cleanStickyChars = (text) => {
    const chars = [...new Set(String(text || "").toLowerCase().replace(/[\s0-9]/g, ""))].join("");
    return chars.length >= 2 ? chars : "";
  };
  // Link hint colours: links that open in this tab (f, and F after Shift),
  // links that open in a new tab (F, and f after Shift), blocks of text,
  // and scrollable areas.
  const HINT_COLOR_KEY = "vimscopeHintColor";
  const HINT_COLOR_NEW_TAB_KEY = "vimscopeHintColorNewTab";
  const HINT_COLOR_TEXT_KEY = "vimscopeHintColorText";
  const HINT_COLOR_SCROLL_KEY = "vimscopeHintColorScroll";
  const HINT_COLOR_DEFAULTS = {
    [HINT_COLOR_KEY]: "#f9e2af",
    [HINT_COLOR_NEW_TAB_KEY]: "#89dceb",
    [HINT_COLOR_TEXT_KEY]: "#a6e3a1",
    [HINT_COLOR_SCROLL_KEY]: "#fab387"
  };
  // Link hint modes: which kinds of thing a hint key labels. The built-in
  // ones are actions below (f, F, textHints, allHints); the user's own are
  // stored as HINT_MODES_KEY: [{ name, key, kinds: [kind, ...], newTab }]
  // and bound as "hints:<index>" (page-nav.js's rebuildBindings()).
  const HINT_MODES_KEY = "vimscopeHintModes";
  const HINT_KINDS = [
    { id: "links", label: "Links" },
    { id: "buttons", label: "Buttons, checkboxes, tabs, menus" },
    { id: "inputs", label: "Input boxes" },
    { id: "scroll", label: "Scrollable areas" },
    { id: "text", label: "Blocks of text" }
  ];
  const CLICK_KINDS = ["links", "buttons", "inputs", "scroll"];
  const BUILTIN_HINT_MODES = {
    linkHints: { kinds: CLICK_KINDS, newTab: false },
    linkHintsNewTab: { kinds: CLICK_KINDS, newTab: true },
    textHints: { kinds: ["text"], newTab: false },
    allHints: { kinds: [...CLICK_KINDS, "text"], newTab: false }
  };
  function cleanHintMode(m) {
    const kinds = Array.isArray(m && m.kinds) ? HINT_KINDS.map((k) => k.id).filter((id) => m.kinds.includes(id)) : ["links"];
    return {
      name: String((m && m.name) || "").slice(0, 60),
      key: String((m && m.key) || "").trim(),
      kinds,
      newTab: !!(m && m.newTab)
    };
  }
  function normalizeHintModes(v) {
    return Array.isArray(v) ? v.map(cleanHintMode) : [];
  }
  // Visual mode's scrolloff, in lines, as vim's: keep the cursor line at
  // least this far from the top / bottom; 999 keeps it centred. 0 (the
  // default) scrolls only when it goes off screen.
  const SCROLLOFF_KEY = "vimscopeVisualScrolloff";
  // Line numbers beside a comment's text in its cursor / visual mode (a
  // site mode's i, v, V): "off", "number", "relative", or "both" (the two
  // columns side by side, as tabs mode shows them).
  const LINE_NUMBERS_KEY = "vimscopeTextLineNumbers";
  const LINE_NUMBER_STYLES = ["off", "number", "relative", "both"];
  // f / t / F / T there: false (default) = the cursor's line only, as
  // vim; true = on through the rest of the text.
  const FIND_ACROSS_LINES_KEY = "vimscopeTextFindAcrossLines";
  // Tabs mode's relative-number colour (picker.js), shared.
  const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor";
  // Marks (m{key} sets, "{key} jumps back). MARKS_SCOPE_KEY: "page" (the
  // default — every page has its own set, kept in MARKS_KEY as
  // { pageUrl: { key: position } }) or "shared" (one set for every page,
  // SHARED_MARKS_KEY as { key: { url, title, position } }; "a takes you to
  // whichever page holds a, switching tabs or opening it).
  const MARKS_SCOPE_KEY = "vimscopeMarksScope";
  // How long (seconds) going to an element mark or element bookmark keeps
  // scrolling and looking for an element that hasn't loaded yet.
  const ELEMENT_SEARCH_SECONDS_KEY = "vimscopeElementSearchSeconds";
  const ELEMENT_SEARCH_SECONDS_DEFAULT = 12;
  const MARKS_SCOPES = ["page", "shared"];
  const MARKS_KEY = "vimscopeMarks";
  const SHARED_MARKS_KEY = "vimscopeSharedMarks";
  // The M marks list (marks-list.js): default sort ("pos" | "alpha" |
  // "ascii" | "time"; default "pos"), line numbers (LINE_NUMBER_STYLES;
  // default "both"), default dock ({ x, w, y, h } — marks-list.js's
  // cleanDock), reopen where last left (default off), and that last dock.
  const MARKS_DEFAULT_SORT_KEY = "vimscopeMarksDefaultSort";
  const MARKS_LINE_NUMBERS_KEY = "vimscopeMarksLineNumbers";
  const MARKS_DEFAULT_DOCK_KEY = "vimscopeMarksDefaultDock";
  const MARKS_REMEMBER_DOCK_KEY = "vimscopeMarksRememberDock";
  const MARKS_DOCK_KEY = "vimscopeMarksDock";

  // Same order keybindings.html lists them in. Defaults are Vimium's own.
  // A binding is a space-separated sequence of keys, each in the same
  // format global-hotkeys.js's bindings use — a bare character ("j", "G")
  // or "Mod+KEY" ("Ctrl+E") — so "g g" is gg and "z H" is zH.
  const ACTIONS = [
    { group: "Scrolling", name: "scrollDown", label: "Scroll down", key: "j" },
    { group: "Scrolling", name: "scrollUp", label: "Scroll up", key: "k" },
    { group: "Scrolling", name: "scrollLeft", label: "Scroll left", key: "h" },
    { group: "Scrolling", name: "scrollRight", label: "Scroll right", key: "l" },
    { group: "Scrolling", name: "scrollHalfDown", label: "Scroll half a page down", key: "d" },
    { group: "Scrolling", name: "scrollHalfUp", label: "Scroll half a page up", key: "u" },
    { group: "Scrolling", name: "scrollToTop", label: "Scroll to top", key: "g g" },
    { group: "Scrolling", name: "scrollToBottom", label: "Scroll to bottom", key: "G" },
    { group: "Scrolling", name: "scrollFarLeft", label: "Scroll all the way left", key: "z H" },
    { group: "Scrolling", name: "scrollFarRight", label: "Scroll all the way right", key: "z L" },
    { group: "Links", name: "linkHints", label: "Follow a link (hints) — also labels scrollable areas; Shift switches to opening in a new tab", key: "f" },
    { group: "Links", name: "linkHintsNewTab", label: "Open a link in a new background tab (hints) — Shift switches to this tab", key: "F" },
    { group: "Links", name: "multiFollow", label: "Multi-follow: hints that stay up while you scroll, click and go to other pages (labels on keys that don't move you); Esc or this again ends it", key: "g f" },
    { group: "Links", name: "multiFollowNewTab", label: "Multi-follow, opening links in new tabs (Shift switches to this tab); Esc or this again ends it", key: "g F" },
    { group: "Links", name: "hintFollowToggle", label: "While hints are up (f, F, g f, g F): switch between labels moving with the page and hiding while it moves", key: ";" },
    { group: "Links", name: "textHints", label: "Hints for blocks of text — pick one to move a cursor in it, select (v / V / Ctrl+V) and copy", key: "" },
    { group: "Links", name: "allHints", label: "Hints for everything: links, buttons, inputs, scrollable areas and blocks of text", key: "" },
    { group: "Links", name: "browseElements", label: "List the page's links, media, buttons and inputs — Tab cycles All / Links / Media / Buttons / Inputs", key: "e" },
    { group: "Links", name: "browseAll", label: "List everything on the page (links, media, buttons, inputs) — no cycling", key: "" },
    { group: "Links", name: "browseLinks", label: "List just the page's links", key: "" },
    { group: "Links", name: "browseMedia", label: "List just the page's videos, audio and images", key: "" },
    { group: "Links", name: "browseButtons", label: "List just the page's buttons", key: "" },
    { group: "Links", name: "browseText", label: "List just the page's blocks of text — Enter selects one (then v / y), S makes sections", key: "" },
    { group: "Links", name: "browseInputs", label: "List just the page's input boxes — Enter puts the cursor in one", key: "I" },
    { group: "Links", name: "walkInputs", label: "Walk the page's input boxes one by one, no list (outlined on the page) — Enter puts the cursor in one", key: "" },
    { group: "Links", name: "mediaMenu", label: "Settings for the video or audio on the page — speed, captions, quality, volume, the player's own buttons (lf-style columns)", key: "g m" },
    { group: "Links", name: "copyLinkUrl", label: "Copy a link's URL (hints)", key: "y f" },
    { group: "Links", name: "openClipboard", label: "Open the clipboard's URL (or search for its text)", key: "p" },
    { group: "Links", name: "openClipboardNewTab", label: "Open the clipboard's URL in a new tab", key: "P" },
    { group: "Links", name: "prevPage", label: "Follow the page's \"previous\" link", key: "[ [" },
    { group: "Links", name: "nextPage", label: "Follow the page's \"next\" link", key: "] ]" },
    { group: "Tabs", name: "prevTab", label: "Switch to the tab on the left (wraps around)", key: "J" },
    { group: "Tabs", name: "nextTab", label: "Switch to the tab on the right (wraps around)", key: "K" },
    { group: "Tabs", name: "firstTab", label: "Go to the first tab", key: "g 0" },
    { group: "Tabs", name: "lastTab", label: "Go to the last tab", key: "g $" },
    { group: "Tabs", name: "firstTabBare", label: "Go to the first tab (bare key — can be turned off in settings)", key: "0" },
    { group: "Tabs", name: "lastTabBare", label: "Go to the last tab (bare key — can be turned off in settings)", key: "$" },
    { group: "Tabs", name: "previousTab", label: "Go to the previously visited tab", key: "^" },
    { group: "Tabs", name: "tabHistoryBack", label: "Back through the tabs you've been on (3 first: three back)", key: "Ctrl+O" },
    { group: "Tabs", name: "tabHistoryForward", label: "Forward again through the tabs you've been on", key: "Ctrl+I" },
    { group: "Tabs", name: "moveTabLeft", label: "Move this tab left (3 first: three places)", key: "< <" },
    { group: "Tabs", name: "moveTabRight", label: "Move this tab right", key: "> >" },
    { group: "Tabs", name: "newTab", label: "Open a new tab (on the go-to bar, as Ctrl+G)", key: "t" },
    { group: "Tabs", name: "duplicateTab", label: "Duplicate this tab", key: "y t" },
    { group: "Tabs", name: "closeTab", label: "Close this tab", key: "x" },
    { group: "Tabs", name: "restoreTab", label: "Restore the last closed tab", key: "X" },
    { group: "Tabs", name: "toggleMute", label: "Mute / unmute this tab", key: "Ctrl+M" },
    { group: "Tabs", name: "pauseOtherMedia", label: "Pause what's playing in other tabs, or resume them if nothing is", key: "g p" },
    { group: "Tabs", name: "searchTabs", label: "Search open tabs (vomnibar)", key: "T" },
    { group: "Tabs", name: "saveAndRestart", label: "ZZ: bookmark every tab in this window, then close it and start fresh", key: "Z Z" },
    { group: "Tabs", name: "saveAndClose", label: "ZX: bookmark every tab in this window, then close it", key: "Z X" },
    { group: "Tabs", name: "bookmarkAllWindows", label: "Bookmark every tab in every window", key: "Ctrl+B" },
    { group: "Tabs", name: "bookmarkWindow", label: "Bookmark every tab in this window", key: "" },
    { group: "Vomnibar", name: "openUrlNewTab", label: "Open a URL, bookmark or history entry in a new tab", key: "O" },
    { group: "Vomnibar", name: "openBookmarkNewTab", label: "Open a bookmark in a new tab", key: "B" },
    { group: "Vomnibar", name: "searchHistory", label: "Search browsing history (opens in a new tab)", key: "S" },
    { group: "Vomnibar", name: "editUrl", label: "Edit this page's URL", key: "g e" },
    { group: "Vomnibar", name: "editUrlNewTab", label: "Edit this page's URL, open in a new tab", key: "g E" },
    { group: "Find & visual", name: "find", label: "Find on the page", key: "s" },
    { group: "Find & visual", name: "findBack", label: "Find on the page, backwards (up from where you are)", key: "\\" },
    { group: "Find & visual", name: "findNext", label: "Next find match (the way the search goes)", key: "n" },
    { group: "Find & visual", name: "findPrev", label: "Previous find match (the other way)", key: "N" },
    { group: "Find & visual", name: "visualMode", label: "Visual mode (select text)", key: "v" },
    { group: "Find & visual", name: "visualLineMode", label: "Visual line mode", key: "V" },
    { group: "History & URL", name: "goBack", label: "Go back in history", key: "H" },
    { group: "History & URL", name: "goForward", label: "Go forward in history", key: "L" },
    { group: "History & URL", name: "reload", label: "Reload the page", key: "r" },
    { group: "History & URL", name: "copyUrl", label: "Copy the page's URL", key: "y y" },
    { group: "History & URL", name: "goUp", label: "Go up one level in the URL", key: "g u" },
    { group: "History & URL", name: "goToRoot", label: "Go to the site's root", key: "g U" },
    { group: "Inputs & modes", name: "focusInput", label: "Focus the first text input", key: "g i" },
    { group: "Inputs & modes", name: "insertMode", label: "Insert mode (pass every key to the page until Escape)", key: "i" },
    { group: "Inputs & modes", name: "commandLine", label: "Command line — run a custom command, or steps typed in (Tab completes)", key: ":" },
    { group: "Marks", name: "setMark", label: "Set a mark: this key, then any key — remembers where you are on the page", key: "m" },
    { group: "Marks", name: "jumpMark", label: "Go to a mark: this key, then the mark's key (this key twice goes back to where you were before)", key: "\"" },
    { group: "Marks", name: "listMarks", label: "List your marks — browse them like tabs mode, go to one, preview, sort, delete (its keys: ? inside it)", key: "M" },
    { group: "Video", name: "addTimestamp", label: "Bookmark the video at this moment (a timestamp) — then type a label, or just Enter", key: "g t" },
    { group: "Video", name: "addSection", label: "Bookmark a section of the video: press at its start, again at its end, then label it", key: "g r" },
    { group: "Video", name: "videoTimestamps", label: "This video's timestamps — a list or a timeline; moving shows the frame, Enter or Space plays / pauses (its keys: ? inside it)", key: "g T" },
    { group: "Page sections", name: "addPageSection", label: "Mark a section of the page: press with its start at the top of the view, again with its end at the bottom, then label it (S on elements in the e menu, or on selected text in visual mode, too)", key: "g s" },
    { group: "Page sections", name: "pageSections", label: "This page's sections — a list or a map of the page; moving scrolls there and shows it, Enter goes there (its keys: ? inside it)", key: "g S" },
    { group: "Inputs & modes", name: "openSettings", label: "Open Vimscope's settings page (or go to it, if it's open)", key: "g o" },
    { group: "Inputs & modes", name: "toggleSupporterCard", label: "Hide / show the Ko-fi card on Vimscope's settings pages (kept)", key: "", supporter: "all" },
    { group: "Inputs & modes", name: "keymapPanel", label: "Show and rebind these page-navigation keys", key: "?" }
  ];

  // The bare-key picker triggers (keybindings.html's "Opening the picker"),
  // storage key → default. global-hotkeys.js checks these before page
  // navigation, so a page-nav binding starting with one never fires —
  // keymapWarnings() needs them to say so.
  const PICKER_TRIGGER_DEFAULTS = {
    vimscopeGlobalKeyTabs: "o",
    vimscopeGlobalKeySearch: "/",
    vimscopeGlobalKeyBookmarks: "b",
    // Ctrl+D rather than a bare key, which leaves m for marks.
    vimscopeGlobalKeyBookmarkPage: "Ctrl+D",
    // A new tab with the picker's "go to" bar ready to type in
    // (background.js's openNewTabSearch()). Checked first, in every mode,
    // even with the picker or a page menu open, when it has a modifier.
    vimscopeGlobalKeyNewTab: "Ctrl+G",
    // The same, straight into tabs mode, its fuzzy search, or bookmarks
    // mode. Unbound by default ("" — OPTIONAL_TRIGGERS can be unbound).
    vimscopeGlobalKeyNewTabTabs: "",
    vimscopeGlobalKeyNewTabSearch: "",
    vimscopeGlobalKeyNewTabBookmarks: ""
  };
  const OPTIONAL_TRIGGERS = ["vimscopeGlobalKeyNewTabTabs", "vimscopeGlobalKeyNewTabSearch", "vimscopeGlobalKeyNewTabBookmarks"];

  function defaultKeymap() {
    return Object.fromEntries(ACTIONS.map((a) => [a.name, a.key]));
  }

  // Stored overrides layered over the defaults.
  function resolveKeymap(stored) {
    return { ...defaultKeymap(), ...(stored || {}) };
  }

  // One keydown → one token, the same "Ctrl+Alt+Shift+Meta+KEY" convention
  // keybindings.js's formatBinding() records. A bare key keeps its exact
  // case (Shift+g is "G", not "Shift+G"); with a modifier the key is
  // uppercased. Space is spelled out so it survives the space-separated
  // sequence format.
  function tokenFromEvent(event) {
    const parts = [];
    if (event.ctrlKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey && (parts.length || event.metaKey)) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");
    const key = event.key === " " ? "Space" : event.key;
    parts.push(parts.length ? key.toUpperCase() : key);
    return parts.join("+");
  }

  function splitBinding(binding) {
    return (binding || "").split(" ").filter(Boolean);
  }

  // Bindings that can never fire as things stand: an exact duplicate, one
  // shadowed by a shorter binding it starts with (page-nav.js runs the
  // shorter one the moment it's typed — there's no timeout), or one whose
  // first key is a picker trigger (those are checked first). → [{ text,
  // names }], names being the actions involved. Shared by keybindings.html
  // and page-nav.js's ? panel.
  function keymapWarnings(keymap, triggerValues) {
    const warnings = [];
    const labelOf = Object.fromEntries(ACTIONS.map((a) => [a.name, a.label]));
    const triggers = new Set(triggerValues.filter(Boolean));
    const entries = Object.entries(keymap)
      .map(([name, binding]) => ({ name, binding, tokens: splitBinding(binding) }))
      .filter((e) => e.tokens.length);

    for (const a of entries) {
      if (triggers.has(a.tokens[0])) {
        warnings.push({
          text: `"${labelOf[a.name]}" (${a.binding}) starts with ${a.tokens[0]}, which opens the picker instead.`,
          names: [a.name]
        });
      }
      for (const b of entries) {
        if (a === b || b.tokens.length > a.tokens.length) continue;
        const prefix = b.tokens.every((t, i) => t === a.tokens[i]);
        if (!prefix) continue;
        if (b.tokens.length === a.tokens.length) {
          if (a.name < b.name) {
            warnings.push({
              text: `"${labelOf[a.name]}" and "${labelOf[b.name]}" are both bound to ${a.binding}.`,
              names: [a.name, b.name]
            });
          }
        } else {
          warnings.push({
            text: `"${labelOf[a.name]}" (${a.binding}) can't be reached — ${b.binding} ("${labelOf[b.name]}") fires first.`,
            names: [a.name, b.name]
          });
        }
      }
    }
    return warnings;
  }

  // Stores only what differs from the defaults (see KEYMAP_KEY).
  function saveKeymap(keymap) {
    const defaults = defaultKeymap();
    const overrides = {};
    for (const [name, binding] of Object.entries(keymap)) {
      if (binding !== defaults[name]) overrides[name] = binding;
    }
    return chrome.storage.local.set({ [KEYMAP_KEY]: overrides });
  }

  globalThis.VimscopePageNavKeymap = {
    ENABLED_KEY,
    KEYMAP_KEY,
    SCROLL_STEP_KEY,
    DEFAULT_SCROLL_STEP,
    SMOOTH_SCROLL_KEY,
    HINT_CHARS_KEY,
    STICKY_HINT_CHARS_KEY,
    HINTS_HIDE_KEY,
    HINTS_HIDE_SITES_KEY,
    HINTS_RETURN_MS_KEY,
    DEFAULT_HINTS_RETURN_MS,
    MARKS_PREVIEW_KEY,
    STICKY_SHIFT_PICK_KEY,
    HINT_SHIFT_PICK_KEY,
    HINTS_CLOSED_KEY,
    HINTS_IN_FRAME_KEY,
    DEFAULT_STICKY_HINT_CHARS,
    HINT_STYLE_KEY,
    HINT_STYLES,
    cleanStickyChars,
    BARE_TAB_JUMPS_KEY,
    BARE_TAB_JUMP_ACTIONS,
    DEFAULT_HINT_CHARS,
    DEFAULT_VIMSCOPE_HINT_CHARS,
    HINT_COLOR_KEY,
    HINT_COLOR_NEW_TAB_KEY,
    HINT_COLOR_TEXT_KEY,
    HINT_COLOR_SCROLL_KEY,
    HINT_COLOR_DEFAULTS,
    HINT_MODES_KEY,
    HINT_KINDS,
    BUILTIN_HINT_MODES,
    cleanHintMode,
    normalizeHintModes,
    SCROLLOFF_KEY,
    LINE_NUMBERS_KEY,
    LINE_NUMBER_STYLES,
    MARKS_DEFAULT_SORT_KEY,
    MARKS_LINE_NUMBERS_KEY,
    MARKS_DEFAULT_DOCK_KEY,
    MARKS_REMEMBER_DOCK_KEY,
    MARKS_DOCK_KEY,
    FIND_ACROSS_LINES_KEY,
    RELATIVE_NUMBER_COLOR_KEY,
    MARKS_SCOPE_KEY,
    ELEMENT_SEARCH_SECONDS_KEY,
    ELEMENT_SEARCH_SECONDS_DEFAULT,
    MARKS_SCOPES,
    MARKS_KEY,
    SHARED_MARKS_KEY,
    ACTIONS,
    defaultKeymap,
    resolveKeymap,
    PICKER_TRIGGER_DEFAULTS,
    OPTIONAL_TRIGGERS,
    tokenFromEvent,
    splitBinding,
    keymapWarnings,
    saveKeymap
  };
})();
