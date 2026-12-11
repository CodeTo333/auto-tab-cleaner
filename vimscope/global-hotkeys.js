(function () {
  // The slow loader (background.js) pauses media in tabs it loads; asking
  // as the page starts (document_start, before its own scripts) gets the
  // guards in earliest. Only with that option on, so other pages don't
  // wake the background for nothing.
  if (window === window.top && /^https?:/.test(location.protocol)) {
    try {
      chrome.storage.local.get("vimscopeSlowLoad").then((r) => {
        if (r && r.vimscopeSlowLoad === true) chrome.runtime.sendMessage({ type: "vimscope:slow_load_hello" }).catch(() => {});
      }, () => {});
    } catch {}
  }

  // Experimental (branch: vimscope-content-script-experiment): persistent,
  // always-on listener for bare, unmodified keys, Vimium-style. This is what
  // requires the manifest's content_scripts entry (matches <all_urls>) —
  // there's no user gesture to hang on-demand injection off of when the
  // whole point is "a bare keystroke does something, unprompted, on any
  // page." Deliberately NOT on main: broader upfront permission footprint,
  // a live listener in every tab regardless of whether Vimscope is ever
  // used there, and inherent collision risk with sites that bind these same
  // keys themselves (mitigated below only for the focus-in-a-text-field
  // case, same as Vimium's own convention — not a complete fix).
  //
  // Guarded against double-registration: this file is loaded both by the
  // static content_scripts entry (every page, from load) and, as a
  // backstop, by the on-demand executeScript path the real chrome.commands
  // hotkeys use (background.js's toggleOverlay) — for tabs where the
  // static injection didn't happen (a tab open before the extension was
  // reloaded, or a site like YouTube that navigates via its own in-app
  // routing without a real page load in between).
  if (window.__vimscopeGlobalHotkeysInstalled) return;
  window.__vimscopeGlobalHotkeysInstalled = true;

  const KEY_TABS = "vimscopeGlobalKeyTabs";
  const KEY_SEARCH = "vimscopeGlobalKeySearch";
  const KEY_BOOKMARKS = "vimscopeGlobalKeyBookmarks";
  // Bare-key alternative to the Ctrl+D hotkey (background.js's
  // bookmark-current-page command) — added since Ctrl+D is also Chrome's
  // own built-in bookmark shortcut, which chrome.commands isn't guaranteed
  // to be able to claim (reported live: it didn't, without first freeing
  // it up in Chrome's own shortcut settings). A bare key sidesteps that
  // entirely — it's this content script's own keydown listener, not a
  // browser-level shortcut, so there's nothing for Chrome to be holding
  // onto in the first place.
  const KEY_BOOKMARK_PAGE = "vimscopeGlobalKeyBookmarkPage";
  // A new tab, ready to type where to go (background.js's
  // openNewTabSearch()). With a modifier (default Ctrl+G) it's checked
  // before everything else below — the picker, its ? panel, page-nav's
  // menus and modes, text fields — so it works wherever you are; a bare
  // key is only a trigger like the others.
  const KEY_NEW_TAB = "vimscopeGlobalKeyNewTab";
  // Its variants, unbound by default: storage key → what the new tab's
  // picker opens in (background.js's NEW_TAB_QUERY).
  const NEW_TAB_KINDS = {
    [KEY_NEW_TAB]: "goto",
    vimscopeGlobalKeyNewTabTabs: "tabs",
    vimscopeGlobalKeyNewTabSearch: "search",
    vimscopeGlobalKeyNewTabBookmarks: "bookmarks"
  };

  // Parses a stored binding into {key, ctrl, alt, shift, meta, hasModifiers}
  // — keybindings.html now records these directly off a real keydown (see
  // its own comment) rather than free-typed text, so the format is always
  // either a single bare character ("d", "/", "O") or "Mod+Mod+KEY"
  // ("Ctrl+D", "Ctrl+Shift+D"), the same "+"-joined convention
  // chrome.commands' own suggested_key strings already use elsewhere in
  // this extension (manifest.json). A bare character with no "+" is kept
  // on its own separate, simpler matching path in matchesBinding() below —
  // deliberately still exact-case, zero-modifiers-held, matching every
  // existing bare binding's behavior byte-for-byte, unaffected by any of
  // this. A modifier-qualified spec was added specifically so a hotkey
  // like Ctrl+D (background.js's own chrome.commands binding, which
  // Chrome's own built-in "bookmark this page" shortcut can end up
  // holding onto instead — reported live) has a reliable bare-key-style
  // fallback that doesn't depend on the browser's own shortcut system at
  // all, without losing the plain-single-character case's own established
  // semantics.
  function parseBinding(spec) {
    if (!spec) return null;
    const parts = spec
      .split("+")
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) return null;
    const key = parts[parts.length - 1];
    const mods = parts.slice(0, -1).map((p) => p.toLowerCase());
    return {
      key,
      hasModifiers: mods.length > 0,
      ctrl: mods.includes("ctrl") || mods.includes("control"),
      alt: mods.includes("alt"),
      shift: mods.includes("shift"),
      meta: mods.includes("meta") || mods.includes("cmd") || mods.includes("command")
    };
  }

  function matchesBinding(event, spec) {
    if (!spec) return false;
    if (!spec.hasModifiers) {
      // Exactly the original bare-key check: case-sensitive, and no
      // modifier of any kind held — "O" (Shift+o) was always a distinct
      // binding from "o" this way, never needing an explicit "Shift+"
      // prefix, and that stays true here.
      // Shift itself isn't checked: it's already folded into event.key's
      // case ("B" can only arrive with Shift held, "b" only without), and
      // requiring it to be up made every uppercase or shifted-symbol
      // binding ("B", "?") unmatchable.
      return !event.ctrlKey && !event.altKey && !event.metaKey && event.key === spec.key;
    }
    return (
      event.ctrlKey === spec.ctrl &&
      event.altKey === spec.alt &&
      event.shiftKey === spec.shift &&
      event.metaKey === spec.meta &&
      event.key.toLowerCase() === spec.key.toLowerCase()
    );
  }

  // Configurable via keybindings.html (linked from options.html). Filled in
  // with sane defaults immediately so the listener works correctly even
  // before the storage read below resolves; overwritten if the user's
  // customized them. Kept as already-parsed specs (not raw strings) so
  // matchesBinding() never has to re-parse on every single keydown — this
  // fires on every keystroke, on every page, for as long as the tab's open.
  let keyTabsSpec = parseBinding("o");
  let keySearchSpec = parseBinding("/");
  let keyBookmarksSpec = parseBinding("b");
  // "m" (mark), not "d" or "B": "d" is page-nav.js's Vimium-style
  // half-page-down and "B" its open-bookmark-in-new-tab. A binding the
  // user explicitly recorded is still honored (and wins over page-nav, see
  // the listener below).
  let keyBookmarkPageSpec = parseBinding("m");
  // [{ spec, kind }] for each bound new-tab key.
  let newTabSpecs = [{ spec: parseBinding("Ctrl+G"), kind: "goto" }];

  const TRIGGER_KEYS = [KEY_TABS, KEY_SEARCH, KEY_BOOKMARKS, KEY_BOOKMARK_PAGE, ...Object.keys(NEW_TAB_KINDS)];
  const TRIGGER_DEFAULTS = {
    [KEY_TABS]: "o",
    [KEY_SEARCH]: "/",
    [KEY_BOOKMARKS]: "b",
    [KEY_BOOKMARK_PAGE]: "Ctrl+D",
    ...(globalThis.VimscopePageNavKeymap?.PICKER_TRIGGER_DEFAULTS || { [KEY_NEW_TAB]: "Ctrl+G" })
  };
  function loadTriggers() {
    chrome.storage.local.get(TRIGGER_KEYS).then((result) => {
      const spec = (key) => parseBinding(result[key] || TRIGGER_DEFAULTS[key]);
      keyTabsSpec = spec(KEY_TABS);
      keySearchSpec = spec(KEY_SEARCH);
      keyBookmarksSpec = spec(KEY_BOOKMARKS);
      keyBookmarkPageSpec = spec(KEY_BOOKMARK_PAGE);
      newTabSpecs = Object.entries(NEW_TAB_KINDS)
        .map(([key, kind]) => ({ spec: key in result ? parseBinding(result[key]) : parseBinding(TRIGGER_DEFAULTS[key] || ""), kind }))
        .filter((t) => t.spec);
    });
  }
  loadTriggers();
  // Live: the ? panel's "Opening the picker" keys and keybindings.html
  // both save here, and a rebind should work in already-open tabs.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && TRIGGER_KEYS.some((key) => changes[key])) loadTriggers();
  });

  // Per-site on/off for the bare-key triggers and page-nav.js's Vimium-style
  // keys below (keybindings.html's
  // "Sites" section, or the toolbar popup) — for sites with their own
  // single-key shortcuts that these would otherwise steal (capture phase +
  // stopPropagation wins against the page every time, by design, so there's
  // no milder fallback than just not listening there). Pattern matching and
  // storage keys live in site-match.js. Only the bare-key triggers are
  // gated — the chrome.commands hotkeys (Ctrl+Shift+K/B/F, Ctrl+D) are
  // browser-level, can't collide with a page's own bindings, and stay as
  // the way in on a disabled site; and once the panel is open, it still
  // claims keys as usual, since you opened it on purpose.
  const siteMatch = globalThis.VimscopeSiteMatch;
  let siteListMode = "blocklist";
  let sitePatterns = [];

  // Checked per keystroke (not once at load) so in-app navigation on
  // single-page sites — YouTube, GitHub — is accounted for without having
  // to hook their routing.
  function siteEnabled() {
    return siteMatch.isSiteEnabled(sitePatterns, siteListMode, location);
  }

  chrome.storage.local.get([siteMatch.SITE_LIST_KEY, siteMatch.SITE_LIST_MODE_KEY]).then((result) => {
    sitePatterns = siteMatch.compileSiteList(result[siteMatch.SITE_LIST_KEY]);
    siteListMode = siteMatch.normalizeMode(result[siteMatch.SITE_LIST_MODE_KEY]);
  });

  // Live, unlike the bindings above — adding a site you're currently
  // fighting with should take effect in that tab without a refresh.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[siteMatch.SITE_LIST_KEY]) sitePatterns = siteMatch.compileSiteList(changes[siteMatch.SITE_LIST_KEY].newValue);
    if (changes[siteMatch.SITE_LIST_MODE_KEY]) siteListMode = siteMatch.normalizeMode(changes[siteMatch.SITE_LIST_MODE_KEY].newValue);
  });

  // document.activeElement stops at a shadow host, so a focused <input>
  // inside a web component would otherwise look like "nothing focused" —
  // and bare j/k/d typed into it would scroll the page.
  function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  function isEditable(el) {
    if (!el) return false;
    const tag = el.tagName;
    // Not a checkbox, radio or button: nothing's typed there, and a box
    // ticked with f (which leaves it focused) used to stop every key.
    if (tag === "INPUT") return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/i.test(el.type || "");
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function openVimscope(mode, startInSearch) {
    holdKeys();
    const mine = held;
    Promise.resolve(chrome.runtime.sendMessage({ type: "vimscope:global_open", mode, startInSearch }))
      .then((r) => {
        // Nothing's opening here after all (Ctrl+D's quick bookmark saved
        // it straight away): stop holding.
        if (r && r.opened === false && held === mine) releaseHeld();
      })
      .catch(() => held === mine && releaseHeld());
  }
  function releaseHeld() {
    if (!held) return;
    clearInterval(held.timer);
    held = null;
  }

  // From a picker key (/, the tabs or bookmarks key…) until the picker is
  // open and loaded: every key is held, then played into it in order
  // (overlay.js's replay()). Opening it is a round trip through the
  // background, and on a heavy page (YouTube, still loading) that takes
  // long enough that /ext Enter's e went to the page (the e menu) and
  // Enter after it. Given up after HOLD_MAX_MS if it never opens — those
  // keys are dropped rather than sent to the page late.
  const HOLD_MAX_MS = 3000;
  let held = null; // { until, keys: [], timer }
  function holdKeys() {
    if (held) clearInterval(held.timer);
    held = { until: Date.now() + HOLD_MAX_MS, keys: [], timer: setInterval(flushHeld, 25) };
  }
  // Open and ready: in they go. Too long: dropped.
  function flushHeld() {
    if (!held) return true;
    const overlay = window.__vimscopeOverlay;
    if (overlay && overlay.isReady && overlay.isReady()) {
      const keys = held.keys;
      clearInterval(held.timer);
      held = null;
      if (keys.length) overlay.replay(keys);
      return true;
    }
    if (Date.now() > held.until) {
      clearInterval(held.timer);
      held = null;
      return true;
    }
    return false;
  }
  // overlay.js's frame, the moment it's ready: the held keys now, not on
  // the next tick, so they go in before any typed in the frame itself.
  globalThis.__vimscopeHeld = Object.freeze({ flush: () => flushHeld() });
  // A key while holding: kept for the picker, and nothing else sees it.
  function holdKey(event) {
    if (!held || flushHeld()) return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    if (event.type === "keydown" && !["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"].includes(event.key)) {
      held.keys.push({ key: event.key, code: event.code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey });
    }
    return true;
  }

  // Capture phase, deliberately: many sites (YouTube, LeetCode, ChatGPT,
  // Brave's own search page, MS Paint Online's tool shortcuts, etc.) bind
  // their own "/" or "o" via a normal bubble-phase document listener,
  // registered by their own scripts before ours gets a chance to run
  // otherwise. If we only listened on the bubble phase too, theirs fires
  // first, moves focus into their own search box in reaction to the very
  // same keystroke, and by the time we check document.activeElement it
  // looks like the user was already typing somewhere — so we'd wrongly
  // defer. Capture phase runs before any bubble-phase listener gets the
  // event at all, so we see the TRUE pre-keystroke focus state, and
  // stopPropagation() (once we've decided to act) keeps the page's own
  // handler from running afterward and stealing focus anyway. Paired with
  // running this script at document_start (see manifest) so we're
  // registered before the page's own scripts typically get a chance to run.
  //
  // This does not change how legitimate typing behaves: isEditable() below
  // reflects focus as it was BEFORE this keystroke, so clicking into a real
  // text field and typing "/" or "o" normally is completely unaffected —
  // only the specific race where a page reacts to this same keystroke by
  // moving focus is what capture phase fixes.
  // window, not document: window sits strictly above document in the
  // capture path (it's dispatched to first, unconditionally, for every
  // event, before any document-level listener regardless of registration
  // order), which is what makes the panel-open interception below actually
  // reliable against another extension's own document-level keydown
  // listener — Vimium's hjkl/gg handler, reported live, taking over the
  // page instead of moving the cursor inside the panel. Two listeners on
  // the SAME node fire in registration order, which isn't something either
  // extension controls (both typically load at document_start); window,
  // being strictly earlier in the path than document, sidesteps that race
  // entirely rather than trying to win it.
  // The keydown is only half of a keystroke: a page can just as well act
  // on keyup or keypress — YouTube's Space play/pause did, reported live,
  // toggling the video under the picker on every Space (bulk select).
  // So while the picker, or one of page-nav's own overlays, has the
  // keyboard, those never reach the page either. Propagation only, no
  // preventDefault(): keypress's default action is what types characters
  // into the picker's own search/insert fields.
  // custom-commands.js's pressKeysInPage() marks the page while it sends
  // keys, so those reach the page as typed rather than coming back to us.
  function pressedByVimscope() {
    return document.documentElement.hasAttribute("data-vimscope-pressing");
  }
  function vimscopeOwnsKeyboard() {
    if (window.__vimscopeOverlay?.isOpen?.()) return true;
    return !!globalThis.VimscopePageNav?.ownsKeyboard?.();
  }
  // The Vimscope Tutor's setup page (vimscope-tutor/setup.html) can ask for
  // its bookmarks to be put in, or put back as they were for another run:
  // window.postMessage({ type: "vimscope-tutor:bookmarks", tree }). A page
  // can't touch bookmarks itself, and Vimscope doesn't take a page's word
  // for it: this asks you, in a box the page can't reach (a closed shadow
  // root), and only a real key press answers (event.isTrusted). The
  // background then checks every bookmark points back at the page's own
  // site, and only replaces a "Vimscope Tutor" folder that's all that site.
  // The page hears back: { type: "vimscope-tutor:done", ok, count, error }.
  //
  // Only on the tutor's own pages run on this computer: localhost (or
  // 127.0.0.1 / [::1]) with <meta name="vimscope-tutor">. Anywhere else
  // none of this exists: no box, no keys told. (A hosted copy of the tutor
  // would be added to TUTOR_HOSTS.) The background checks the address too.
  const TUTOR_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
  const onTutorPage = () =>
    location.protocol === "http:" && TUTOR_HOSTS.includes(location.hostname) && !!document.querySelector('meta[name="vimscope-tutor"]');
  let tutorSeenListening = false;
  let tutorAsk = null; // { host, tree }
  const tutorReply = (data) => window.postMessage({ type: "vimscope-tutor:done", ...data }, location.origin);
  // So the course can show which key comes next, and tick each off: every
  // key you press there, even ones Vimscope keeps from the page (in tabs or
  // bookmarks mode), as { type: "vimscope-tutor:key", key } ("j", "G",
  // "Ctrl+D", "Enter").
  // When you last pressed a key or clicked on the page (a skip in the
  // course sets up its next step only right after you did something).
  let tutorActedAt = 0;
  window.addEventListener("pointerdown", (event) => event.isTrusted && (tutorActedAt = Date.now()), true);
  function tellTutor(event) {
    if (event.isTrusted) tellTutorKey(event);
  }
  // A real key press, as { key, ctrlKey, altKey, metaKey } — from this
  // page, or from tabs or bookmarks mode's frame (overlay.js), where keys
  // never reach the page itself.
  function tellTutorKey(k) {
    tutorActedAt = Date.now();
    if (!k || typeof k.key !== "string" || ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"].includes(k.key) || !onTutorPage()) return;
    const mods = [k.ctrlKey && "Ctrl", k.altKey && "Alt", k.metaKey && "Meta"].filter(Boolean);
    const key = k.key === " " ? "Space" : k.key;
    window.postMessage({ type: "vimscope-tutor:key", key: mods.length ? `${mods.join("+")}+${key.length === 1 ? key.toUpperCase() : key}` : key }, location.origin);
  }
  globalThis.__vimscopeTutor = Object.freeze({ on: () => onTutorPage(), tell: tellTutorKey });
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin || !onTutorPage()) return;
    // A step set up: the course tabs it needs, and the one to be on. Only
    // the tutor's own pages, only just after you pressed or clicked
    // something there, and the background opens only this address's pages.
    // The course's goal tab right now (or none): tabs and bookmarks mode
    // mark it. Only a page of this tutor's, only its own address.
    if (event.data && event.data.type === "vimscope-tutor:goal") {
      // From now on, the rows tabs mode's cursor has been on that the goal
      // waits for (picker.js tutorCursorOn), passed to this page.
      if (!tutorSeenListening) {
        tutorSeenListening = true;
        chrome.storage.onChanged.addListener((changes, area) => {
          const v = area === "local" && changes.vimscopeTutorSeen && changes.vimscopeTutorSeen.newValue;
          if (v && onTutorPage()) window.postMessage({ type: "vimscope-tutor:seen", url: String(v.url), at: Number(v.at) || 0 }, location.origin);
        });
      }
      const { url, label, labels, marks, disguise, goalAfter, goalAfterTop, cached, preload } = event.data;
      chrome.runtime.sendMessage({ type: "vimscope:tutor_goal", url: typeof url === "string" ? url : null, label: String(label || "GOAL").slice(0, 40), labels, marks, disguise, goalAfter, goalAfterTop: goalAfterTop === true, cached, preload }).catch(() => {});
      return;
    }
    if (event.data && event.data.type === "vimscope-tutor:setup") {
      if (Date.now() - tutorActedAt > 3000) return void window.postMessage({ type: "vimscope-tutor:setup-done", ok: false, error: "no key or click just now" }, location.origin);
      const { tabs, window: win, go, from } = event.data;
      chrome.runtime.sendMessage({ type: "vimscope:tutor_setup", tabs, window: win, go, from }).then(
        (r) => window.postMessage({ type: "vimscope-tutor:setup-done", ok: !!(r && r.ok), error: r && r.error }, location.origin),
        () => window.postMessage({ type: "vimscope-tutor:setup-done", ok: false, error: "Vimscope didn't answer" }, location.origin)
      );
      return;
    }
    const data = event.data;
    if (!data || data.type !== "vimscope-tutor:bookmarks" || !(data.tree || data.closeTabs) || tutorAsk) return;
    const host = document.createElement("div");
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; background: rgba(0,0,0,.45)";
    const shadow = host.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.style.cssText = "max-width: 30em; padding: 18px 22px; border-radius: 10px; background: #1e1e2e; color: #cdd6f4; border: 1px solid #cba6f7; font: 15px/1.5 ui-monospace, Menlo, Consolas, monospace";
    const title = document.createElement("div");
    title.style.cssText = "color: #cba6f7; font-weight: bold; margin-bottom: 6px";
    title.textContent = "Vimscope";
    const text = document.createElement("div");
    const closing = data.closeTabs ? "Close every other tab, in every window, so only this one is left? (u in tabs mode brings them back.)" : "";
    text.textContent = !data.tree
      ? closing
      : (closing ? closing + " And put" : "Put") +
        ` the Vimscope Tutor bookmarks from ${location.host} on your Bookmarks bar? This replaces the ones you have from it, so the course starts fresh.` +
        (data.reset ? " It also clears the moments you saved on its practice video." : "");
    const keys = document.createElement("div");
    keys.style.cssText = "margin-top: 10px; color: #f9e2af";
    keys.textContent = "y or Enter: yes · n or Esc: no";
    box.append(title, text, keys);
    shadow.append(box);
    document.documentElement.append(host);
    tutorAsk = { host, tree: data.tree || null, reset: !!data.reset, closeTabs: !!data.closeTabs };
  });
  // → true if the key was the box's.
  function tutorKey(event) {
    if (!tutorAsk) return false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (event.type !== "keydown" || !event.isTrusted) return true;
    const yes = event.key === "y" || event.key === "Enter";
    const no = event.key === "n" || event.key === "Escape";
    if (!yes && !no) return true;
    const { host, tree, reset, closeTabs } = tutorAsk;
    tutorAsk = null;
    host.remove();
    if (no) tutorReply({ ok: false, error: "cancelled" });
    else {
      chrome.runtime.sendMessage({ type: "vimscope:tutor_bookmarks", tree, reset, closeTabs }).then(
        (r) => tutorReply(r && r.ok ? { ok: true, count: r.count, stamps: r.stamps || 0, closed: r.closed || 0 } : { ok: false, error: (r && r.error) || "failed" }),
        () => tutorReply({ ok: false, error: "Vimscope didn't answer" })
      );
    }
    return true;
  }

  // A key that opens Vimscope (o, /, b and the like): the page doesn't
  // get it at all — not its press (stopImmediatePropagation: a listener
  // of the page's own on window too), and not its release (keyup), so a
  // site never learns you opened Vimscope. Its keypress never comes
  // (preventDefault).
  const swallowedUp = new Set();
  function swallow(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    swallowedUp.add(event.code || event.key);
  }

  for (const type of ["keyup", "keypress"]) {
    window.addEventListener(
      type,
      (event) => {
        if (!globalThis.VimscopeKeys.isReal(event)) return; // a page's own made-up key
        if (type === "keyup" && swallowedUp.delete(event.code || event.key)) {
          event.stopPropagation();
          event.stopImmediatePropagation();
          return;
        }
        if (pressedByVimscope()) return;
        if (tutorKey(event)) return;
        if (holdKey(event)) return;
        if (!vimscopeOwnsKeyboard()) return;
        event.stopPropagation();
        event.stopImmediatePropagation();
      },
      true
    );
  }

  // Every key Vimscope uses (j, k, f, gg…, not only the opening keys):
  // the page gets neither its press nor its release, as with Vimium. A
  // keydown Vimscope stopped (cancelBubble: this is the first listener on
  // window that stops anything) marks its keyup to be swallowed; a key it
  // let through, or leaving the window, unmarks it, so a release never
  // goes missing for a press the page did get. Vimscope's own keyup
  // listeners (page-nav.js, ctrl-bracket.js) are added before this file's
  // and still hear it.
  window.addEventListener("blur", (event) => {
    if (event.target === window) swallowedUp.clear();
  });

  window.addEventListener(
    "keydown",
    (event) => {
      onKeydown(event);
      if (!globalThis.VimscopeKeys.isReal(event)) return;
      const id = event.code || event.key;
      if (event.cancelBubble) swallowedUp.add(id);
      else swallowedUp.delete(id);
    },
    true
  );
  function onKeydown(event) {
    // A key event a page made up (dispatchEvent) never works Vimscope.
    if (!globalThis.VimscopeKeys.isReal(event)) return;
    tellTutor(event);
    if (tutorKey(event)) return;
    if (event.defaultPrevented) return;
    // A custom command's press-key, sending the page its own shortcut.
    if (pressedByVimscope()) return;
    // A picker on its way: this key is for it (see holdKeys()).
    if (holdKey(event)) return;
    // The new-tab key, if it has a modifier: before anything else, so
    // it works in every mode — unless a ? panel is recording a key
    // (then it's what's being recorded).
    const newTab = newTabSpecs.find((t) => t.spec.hasModifiers && matchesBinding(event, t.spec));
    if (newTab && !event.repeat && !globalThis.VimscopeKeysPanel?.isRecording?.()) {
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      chrome.runtime.sendMessage({ type: "vimscope:new_tab_search", kind: newTab.kind });
      return;
    }
    // The ? panel's "what you changed" note: q / Esc dismiss it first.
    if (globalThis.VimscopeKeysPanel?.takeSummaryKey?.(event)) return;

    // Panel already open: claim this keystroke outright, before Vimium
    // (or anything else listening on document or lower) ever sees it —
    // see this listener's own top-level comment for why window is what
    // makes that reliable. stopPropagation() here also means the panel's
    // own container/cmdInputEl/searchInputEl keydown listeners, reached
    // via normal bubbling in the exact same dispatch, never fire either;
    // overlay.js's handleKeydown() reaches them directly instead, calling
    // the very same handler functions bubbling would have — so their own
    // selective preventDefault() (leaving Ctrl-C, typing into a real
    // <input>, etc. alone) behaves identically either way, nothing here
    // blanket-prevents the default action for keys the panel itself
    // doesn't recognize.
    if (window.__vimscopeOverlay && window.__vimscopeOverlay.isOpen && window.__vimscopeOverlay.isOpen()) {
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      if (window.__vimscopeOverlay.handleKeydown) window.__vimscopeOverlay.handleKeydown(event);
      return;
    }

    // Order from here on: page-nav's own modes (link hints, insert mode)
    // own the keyboard outright once entered; then the editable-field
    // and site-list bail-outs; then a multi-key page-nav sequence
    // already in progress ("g" waiting for its second "g"); then the
    // picker triggers; then page-nav's normal keys. Triggers ahead of
    // page-nav means a collision between the two (e.g. a trigger rebound
    // to "j") resolves in the picker's favor.
    const pageNav = globalThis.VimscopePageNav;
    if (pageNav && pageNav.handleModalKey(event)) return;

    if (isEditable(deepActiveElement())) {
      if (pageNav) pageNav.handleEditableEscape(event);
      return;
    }
    if (!siteEnabled()) return;

    if (pageNav && pageNav.hasPending() && pageNav.handleKey(event)) return;

    // No more blanket "any modifier held → bail" gate here — that used
    // to be correct when every binding was necessarily a bare key, but
    // now a binding can legitimately require a modifier itself (e.g.
    // Ctrl+D), so whether modifiers matter is decided per-binding, inside
    // matchesBinding(), not once for all four up front.
    if (matchesBinding(event, keySearchSpec)) {
      swallow(event);
      openVimscope("tabs", true);
    } else if (matchesBinding(event, keyTabsSpec)) {
      swallow(event);
      openVimscope("tabs", false);
    } else if (matchesBinding(event, keyBookmarksSpec)) {
      swallow(event);
      openVimscope("bookmarks", false);
    } else if (matchesBinding(event, keyBookmarkPageSpec)) {
      swallow(event);
      openVimscope("bookmark-page", false);
    } else if (newTabSpecs.some((t) => !t.spec.hasModifiers && matchesBinding(event, t.spec))) {
      swallow(event);
      const t = newTabSpecs.find((x) => !x.spec.hasModifiers && matchesBinding(event, x.spec));
      chrome.runtime.sendMessage({ type: "vimscope:new_tab_search", kind: t.kind });
    } else if (pageNav) {
      pageNav.handleKey(event);
    }
  }
})();
