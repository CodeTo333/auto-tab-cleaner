(function () {
  // Vimium-style page navigation while the picker ISN'T open: hjkl/d/u/gg/G
  // scrolling, f/F link hints, H/L history, yy/yf, gi, [[/]], insert mode,
  // etc. — see page-nav-keymap.js for the full action list and defaults.
  // Doesn't register a keydown listener of its own: global-hotkeys.js's
  // single window-capture listener calls into this (see its ordering
  // comment), so the picker-open check, the editable-field check, the
  // site blocklist/allowlist and the picker's own trigger keys all apply
  // in exactly one place, in one well-defined order.
  if (globalThis.VimscopePageNav) return;

  const km = globalThis.VimscopePageNavKeymap;

  let enabled = true;
  let scrollStep = km.DEFAULT_SCROLL_STEP;
  let smoothScroll = true;
  let hintChars = km.DEFAULT_VIMSCOPE_HINT_CHARS;
  let hintCharsSaved = ""; // yours, or "" for the style's default
  let stickyChars = km.DEFAULT_STICKY_HINT_CHARS;
  let hintStyle = "vimscope";
  // Labels while the page moves: hide (HINTS_HIDE_KEY), except on the
  // sites in HINTS_HIDE_SITES_KEY, which do the other; hidden ones come
  // back on letting go of the key, or after hintsReturnMs still.
  let hintsHide = false;
  let hintsHideSites = [];
  let hintsReturnMs = km.DEFAULT_HINTS_RETURN_MS;
  let marksPreviewDefault = false;
  let stickyShiftPick = true;
  let hintShiftPick = true;
  // Link hint labels: closed shadow root (default) / in ui.html's frame.
  let hintsClosed = true;
  let hintsInFrame = false;
  let bareTabJumps = true;
  let scrolloff = 0;
  let lineNumbers = "off";
  let findAcrossLines = false;
  let relativeColor = "#f38ba8";
  let hintColors = { ...km.HINT_COLOR_DEFAULTS };
  // The user's own link hint modes (page-nav-keymap.js's HINT_MODES_KEY),
  // bound as "hints:<index>".
  let hintModes = [];
  let keymap = km.defaultKeymap();
  // [{ name, tokens }] — the resolved keymap, pre-split into key sequences
  // so the per-keystroke lookup below never re-parses. Leaves out bare
  // 0/$ (firstTabBare/lastTabBare) while that setting is off.
  let bindings = [];

  // Custom commands (custom-commands.js) with a key — bound alongside the
  // built-in actions, as "custom:<name>".
  const CC = globalThis.VimscopeCustomCommands;
  let customCommands = [];

  // Site modes (site-modes.js) with a key — bound as "site:<index>", and
  // only on their own sites (lookup() skips the rest), so YouTube's and
  // Reddit's comment modes can both be c.
  const SM = globalThis.VimscopeSiteModes;
  let siteModes = [];

  function rebuildBindings() {
    bindings = Object.entries(keymap)
      .filter(([name]) => bareTabJumps || !km.BARE_TAB_JUMP_ACTIONS.includes(name))
      .map(([name, binding]) => ({ name, tokens: km.splitBinding(binding) }))
      .concat(customCommands.map((c) => ({ name: "custom:" + c.name, tokens: km.splitBinding(c.key) })))
      .concat(siteModes.map((m, i) => ({ name: "site:" + i, tokens: km.splitBinding(m.key) })))
      .concat(hintModes.map((m, i) => ({ name: "hints:" + i, tokens: km.splitBinding(m.key) })))
      .filter((b) => b.tokens.length);
  }

  // Escape always leaves a text box (options page, off by default), even
  // on sites that use Escape themselves to keep you in it (claude.ai's
  // prompt box).
  const ESCAPE_ALWAYS_KEY = "vimscopeEscapeAlwaysLeaves";
  let escapeAlwaysLeaves = false;

  function applySettings(result) {
    if (ESCAPE_ALWAYS_KEY in result) escapeAlwaysLeaves = result[ESCAPE_ALWAYS_KEY] === true;
    if (km.ENABLED_KEY in result) enabled = result[km.ENABLED_KEY] !== false;
    if (km.KEYMAP_KEY in result) keymap = km.resolveKeymap(result[km.KEYMAP_KEY]);
    if (km.BARE_TAB_JUMPS_KEY in result) bareTabJumps = result[km.BARE_TAB_JUMPS_KEY] !== false;
    if (CC && CC.STORAGE_KEY in result) customCommands = CC.normalize(result[CC.STORAGE_KEY]);
    if (SM && SM.STORAGE_KEY in result) siteModes = SM.normalize(result[SM.STORAGE_KEY]);
    if (km.HINT_MODES_KEY in result) hintModes = km.normalizeHintModes(result[km.HINT_MODES_KEY]);
    for (const k of Object.keys(km.HINT_COLOR_DEFAULTS)) {
      if (k in result) hintColors[k] = /^#[0-9a-f]{6}$/i.test(result[k] || "") ? result[k] : km.HINT_COLOR_DEFAULTS[k];
    }
    if (
      km.HINT_MODES_KEY in result ||
      km.KEYMAP_KEY in result ||
      km.BARE_TAB_JUMPS_KEY in result ||
      (CC && CC.STORAGE_KEY in result) ||
      (SM && SM.STORAGE_KEY in result)
    ) {
      rebuildBindings();
    }
    if (Number.isFinite(result[km.SCROLL_STEP_KEY]) && result[km.SCROLL_STEP_KEY] > 0) {
      scrollStep = result[km.SCROLL_STEP_KEY];
    }
    if (km.SCROLLOFF_KEY in result) {
      const so = parseInt(result[km.SCROLLOFF_KEY], 10);
      scrolloff = Number.isFinite(so) && so > 0 ? so : 0;
    }
    if (km.LINE_NUMBERS_KEY in result) {
      lineNumbers = km.LINE_NUMBER_STYLES.includes(result[km.LINE_NUMBERS_KEY]) ? result[km.LINE_NUMBERS_KEY] : "off";
    }
    if (km.FIND_ACROSS_LINES_KEY in result) findAcrossLines = result[km.FIND_ACROSS_LINES_KEY] === true;
    if (km.RELATIVE_NUMBER_COLOR_KEY in result) relativeColor = result[km.RELATIVE_NUMBER_COLOR_KEY] || "#f38ba8";
    if (km.SMOOTH_SCROLL_KEY in result) smoothScroll = result[km.SMOOTH_SCROLL_KEY] !== false;
    if (km.MARKS_SCOPE_KEY in result) marksScope = result[km.MARKS_SCOPE_KEY] === "shared" ? "shared" : "page";
    if (km.ELEMENT_SEARCH_SECONDS_KEY in result) {
      const secs = Number(result[km.ELEMENT_SEARCH_SECONDS_KEY]);
      elementSearchSeconds = Number.isFinite(secs) && secs >= 0 ? Math.min(secs, 600) : km.ELEMENT_SEARCH_SECONDS_DEFAULT;
    }
    if (km.HINT_STYLE_KEY in result) hintStyle = result[km.HINT_STYLE_KEY] === "vimium" ? "vimium" : "vimscope";
    if (km.HINT_CHARS_KEY in result) {
      // Deduped, lowercase; fewer than 2 distinct characters can't form a
      // hint alphabet at all, so that falls back to the default.
      const chars = [...new Set(String(result[km.HINT_CHARS_KEY] || "").toLowerCase().replace(/\s/g, ""))].join("");
      hintCharsSaved = chars.length >= 2 ? chars : "";
    }
    if (km.HINT_CHARS_KEY in result || km.HINT_STYLE_KEY in result) {
      hintChars = hintCharsSaved || (hintStyle === "vimium" ? km.DEFAULT_HINT_CHARS : km.DEFAULT_VIMSCOPE_HINT_CHARS);
    }
    if (km.HINTS_HIDE_KEY in result) hintsHide = result[km.HINTS_HIDE_KEY] === true;
    if (km.HINTS_HIDE_SITES_KEY in result) {
      const SiteMatch = globalThis.VimscopeSiteMatch;
      hintsHideSites = SiteMatch ? SiteMatch.compileSiteList(SiteMatch.parseSiteList(result[km.HINTS_HIDE_SITES_KEY])) : [];
    }
    if (km.HINTS_RETURN_MS_KEY in result) {
      const ms = Number(result[km.HINTS_RETURN_MS_KEY]);
      hintsReturnMs = Number.isFinite(ms) && ms >= 0 ? Math.min(3000, ms) : km.DEFAULT_HINTS_RETURN_MS;
    }
    if (km.MARKS_PREVIEW_KEY in result) marksPreviewDefault = result[km.MARKS_PREVIEW_KEY] === true;
    if (km.STICKY_SHIFT_PICK_KEY in result) stickyShiftPick = result[km.STICKY_SHIFT_PICK_KEY] !== false;
    if (km.HINT_SHIFT_PICK_KEY in result) hintShiftPick = result[km.HINT_SHIFT_PICK_KEY] !== false;
    if (km.HINTS_CLOSED_KEY in result) hintsClosed = result[km.HINTS_CLOSED_KEY] !== false;
    if (km.HINTS_IN_FRAME_KEY in result) hintsInFrame = result[km.HINTS_IN_FRAME_KEY] === true;
    if (km.STICKY_HINT_CHARS_KEY in result) {
      stickyChars = km.cleanStickyChars(result[km.STICKY_HINT_CHARS_KEY]) || km.DEFAULT_STICKY_HINT_CHARS;
      if (sticky) markStickyDirty(false);
    }
  }

  applySettings({ [km.KEYMAP_KEY]: undefined, ...(SM ? { [SM.STORAGE_KEY]: undefined } : {}) });
  const SETTINGS_KEYS = [
    km.ENABLED_KEY,
    km.KEYMAP_KEY,
    km.SCROLL_STEP_KEY,
    km.SMOOTH_SCROLL_KEY,
    km.HINT_CHARS_KEY,
    km.STICKY_HINT_CHARS_KEY,
    km.HINT_STYLE_KEY,
    km.HINTS_HIDE_KEY,
    km.HINTS_HIDE_SITES_KEY,
    km.HINTS_RETURN_MS_KEY,
    km.MARKS_PREVIEW_KEY,
    km.STICKY_SHIFT_PICK_KEY,
    km.HINT_SHIFT_PICK_KEY,
    km.HINTS_CLOSED_KEY,
    km.HINTS_IN_FRAME_KEY,
    km.HINT_MODES_KEY,
    ...Object.keys(km.HINT_COLOR_DEFAULTS),
    km.BARE_TAB_JUMPS_KEY,
    km.SCROLLOFF_KEY,
    km.LINE_NUMBERS_KEY,
    km.FIND_ACROSS_LINES_KEY,
    km.RELATIVE_NUMBER_COLOR_KEY,
    km.MARKS_SCOPE_KEY,
    km.ELEMENT_SEARCH_SECONDS_KEY,
    ESCAPE_ALWAYS_KEY,
    ...(CC ? [CC.STORAGE_KEY] : []),
    ...(SM ? [SM.STORAGE_KEY] : [])
  ];
  chrome.storage.local
    .get(SETTINGS_KEYS)
    .then((result) =>
      applySettings({ [km.KEYMAP_KEY]: undefined, ...(SM ? { [SM.STORAGE_KEY]: result[SM.STORAGE_KEY] } : {}), ...result })
    );
  // Live, same as the site list — toggling this off or rebinding a key
  // shouldn't need every open tab refreshed.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const update = {};
    for (const key of SETTINGS_KEYS) if (changes[key]) update[key] = changes[key].newValue;
    if (Object.keys(update).length) applySettings(update);
  });

  // ---------------------------------------------------------------------
  // HUD — a small status line in the bottom-right corner ("-- INSERT --",
  // "Copied …", "No links found"). Own shadow host, same isolation
  // approach as overlay.js's picker host.

  let hudHost = null;
  let hudText = null;
  let hudTimer = null;

  function ensureHud() {
    if (hudHost && hudHost.isConnected) return;
    hudHost = document.createElement("div");
    hudHost.style.all = "initial";
    hudHost.style.position = "fixed";
    hudHost.style.right = "12px";
    hudHost.style.bottom = "12px";
    hudHost.style.zIndex = "2147483647";
    hudHost.style.pointerEvents = "none";
    const shadow = hudHost.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      .hud {
        font: 12px ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        color: #cdd6f4;
        background: #1e1e2e;
        border: 1px solid #45475a;
        border-radius: 4px;
        padding: 4px 10px;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
        max-width: 60vw;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `;
    hudText = document.createElement("div");
    hudText.className = "hud";
    shadow.append(style, hudText);
    document.documentElement.append(hudHost);
  }

  // sticky: stays until hideHud() (insert mode, hint mode); otherwise
  // fades after a couple of seconds.
  // On a website the HUD is in Vimscope's own frame (ui-frame.js): it can
  // show find's query, marks and what you copied, which the page mustn't
  // read. In the page (a closed shadow root) only where that can't load,
  // and on Vimscope's own pages.
  function showHud(text, sticky) {
    clearTimeout(hudTimer);
    if (!globalThis.VimscopeUiFrame?.hud(text)) {
      ensureHud();
      hudText.textContent = text;
      hudHost.style.display = "block";
    }
    if (!sticky) hudTimer = setTimeout(hideHud, 2000);
  }

  function hideHud() {
    clearTimeout(hudTimer);
    globalThis.VimscopeUiFrame?.hud("");
    if (hudHost) hudHost.style.display = "none";
  }

  // ---------------------------------------------------------------------
  // Scrolling. Many sites (Gmail, Slack, most "app shell" layouts) never
  // scroll the window itself — an inner element does — so the target is
  // whatever scrollable element contains the last thing you clicked (or
  // focused), else the document, else the largest scrollable element on
  // the page. Same heuristic Vimium uses.

  let lastClicked = null;
  window.addEventListener("mousedown", (event) => (lastClicked = event.composedPath()[0] || event.target), true);

  function scrollProp(axis) {
    return axis === "y" ? "scrollTop" : "scrollLeft";
  }

  // Probes with a real 1px instant scroll (then undoes it) rather than
  // comparing scrollHeight/clientHeight alone — the document can be
  // taller than the viewport and still not scroll (body { overflow:
  // hidden } app shells), and an element at the very end of its range
  // has to be probed the other way.
  function probeScroll(el, axis) {
    const prop = scrollProp(axis);
    const before = el[prop];
    const key = axis === "y" ? "top" : "left";
    el.scrollTo({ [key]: before + 1, behavior: "instant" });
    let moved = el[prop] !== before;
    if (!moved) {
      el.scrollTo({ [key]: before - 1, behavior: "instant" });
      moved = el[prop] !== before;
    }
    el.scrollTo({ [key]: before, behavior: "instant" });
    // Its scroll events (they come a moment later) aren't anyone moving:
    // see probeEcho().
    probed.set(el, { top: el.scrollTop, left: el.scrollLeft, at: Date.now() });
    return moved;
  }

  // Where probeScroll() left each element it nudged, and when.
  const probed = new WeakMap();
  // A scroll event that's just probeScroll()'s nudge-and-back: el is
  // where the probe left it, a moment ago.
  function probeEcho(el) {
    const p = el && probed.get(el);
    return !!p && Date.now() - p.at < 1000 && el.scrollTop === p.top && el.scrollLeft === p.left;
  }

  function isScrollableElement(el, axis) {
    const style = getComputedStyle(el);
    const overflow = axis === "y" ? style.overflowY : style.overflowX;
    if (!/(auto|scroll|overlay)/.test(overflow)) return false;
    const size = axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    return size > 1 && probeScroll(el, axis);
  }

  // The document's own scrollbar. overflow: hidden on <html> (or on
  // <body>, which propagates to the viewport when <html> is left visible)
  // still allows scripted scrolling, so the probe alone would happily
  // scroll an app shell's locked, invisible root instead of its real
  // content pane.
  function isRootScrollable(axis) {
    const prop = axis === "y" ? "overflowY" : "overflowX";
    const htmlOverflow = getComputedStyle(document.documentElement)[prop];
    const overflow =
      htmlOverflow === "visible" && document.body ? getComputedStyle(document.body)[prop] : htmlOverflow;
    if (overflow === "hidden" || overflow === "clip") return false;
    return probeScroll(document.scrollingElement || document.documentElement, axis);
  }

  function parentAcrossShadow(el) {
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  }

  // Cached: finding it means a getComputedStyle() over every element on
  // the page, too slow to repeat per keystroke (holding j fires ~30/s).
  let largestScrollableCache = { y: null, x: null };

  function findLargestScrollable(axis) {
    const cached = largestScrollableCache[axis];
    if (cached && cached.isConnected && isScrollableElement(cached, axis)) return cached;
    let best = null;
    let bestArea = 0;
    for (const el of document.querySelectorAll("body *")) {
      const area = el.clientWidth * el.clientHeight;
      if (area <= bestArea) continue;
      if (isScrollableElement(el, axis)) {
        best = el;
        bestArea = area;
      }
    }
    largestScrollableCache[axis] = best;
    return best;
  }

  function findScrollTarget(axis) {
    const root = document.scrollingElement || document.documentElement;
    let el = lastClicked && lastClicked.isConnected ? lastClicked : document.activeElement;
    if (el && el.nodeType !== Node.ELEMENT_NODE) el = el.parentElement;
    for (; el && el !== document.body && el !== document.documentElement; el = parentAcrossShadow(el)) {
      if (isScrollableElement(el, axis)) return el;
    }
    if (isRootScrollable(axis)) return root;
    return findLargestScrollable(axis) || root;
  }

  function viewportSize(target, axis) {
    const root = document.scrollingElement || document.documentElement;
    if (target === root) return axis === "y" ? window.innerHeight : window.innerWidth;
    return axis === "y" ? target.clientHeight : target.clientWidth;
  }

  // Two scrolling styles (options page, SMOOTH_SCROLL_KEY):
  //
  // Smooth (default) — a port of Vimium's own scroller
  // (content_scripts/scroller.js), constants and all, so it moves at the
  // same speed Vimium does: each press animates its distance linearly
  // over max(100, 20·ln(distance)) ms via requestAnimationFrame; while
  // the key is still held it keeps going past that, with a per-frame
  // "calibration" multiplier nudging a held scroll toward ~150px per
  // step's worth of time (so a held j/k speeds up to ~1.6×, a held d/u
  // eases back toward 0.5×); on release it finishes the step it was on
  // and stops. Auto-repeat keydowns never start a new animation (the
  // original one is already handling the hold) — firing a fresh one per
  // repeat is what made the old native-"smooth" approach stutter. Each
  // press is its own independent animation, so quick taps simply add up.
  //
  // Instant — every press and every auto-repeat jumps straight there.
  const MIN_CALIBRATION = 0.5;
  const MAX_CALIBRATION = 1.6;
  const CALIBRATION_BOUNDARY = 150;

  // Vimium's "is my key still down" bookkeeping: `time` ticks on every
  // fresh keydown, every matching keyup, window blur, and every new
  // animation, so an animation's key counts as held only while nothing
  // else has happened since it started.
  let keyTime = 0;
  let keyDownCode = null;
  // Bumped to cancel every running animation (wheel, mousedown) —
  // handing control back to the user.
  let cancelGeneration = 0;

  window.addEventListener(
    "keydown",
    (event) => {
      if (!globalThis.VimscopeKeys.isReal(event)) return;
      keyDownCode = event.code;
      if (!event.repeat) keyTime++;
    },
    true
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (!globalThis.VimscopeKeys.isReal(event)) return;
      if (event.code === keyDownCode) {
        keyDownCode = null;
        keyTime++;
      }
    },
    true
  );
  window.addEventListener("blur", (event) => {
    if (event.target === window) keyTime++;
  });
  const cancelAnimations = () => cancelGeneration++;
  window.addEventListener("wheel", cancelAnimations, { capture: true, passive: true });
  window.addEventListener("mousedown", cancelAnimations, true);

  // Your scroll keys win over a page that's still settling. Scrolling by
  // script doesn't count as you scrolling (the wheel does), so two things
  // used to put the page back about half a second after a key:
  //   - the browser, restoring the position it remembers (H, a reload) for
  //     as long as the page is loading: told not to, from your first scroll
  //     key until the page has loaded;
  //   - the site's own script, scrolling to the top or to where you were
  //     once it's ready: undone, before it's painted, if it comes within
  //     SETTLE_HOLD_MS of your last scroll. Only while the page is settling
  //     (not loaded, or SETTLE_MS since it did, or since Back / Forward
  //     within a site), only a few times, and any other input of yours (a
  //     key, click, wheel, touch) ends it, so nothing you asked for is undone.
  const SETTLE_MS = 5000;
  const SETTLE_HOLD_MS = 3000;
  const SETTLE_MAX_UNDOS = 5;
  let settleFrom = Date.now();
  let settleUndos = 0;
  let held = null; // { target, axis, at, href, size, when }: where your keys left it
  let heldFrom = null; // where it was before your first scroll key here
  const settling = () => document.readyState !== "complete" || Date.now() - settleFrom < SETTLE_MS;
  const startSettling = () => {
    settleFrom = Date.now();
    settleUndos = 0;
    held = heldFrom = null;
  };
  let restorationWas = null;
  function allowRestoration() {
    if (restorationWas === null) return;
    try {
      history.scrollRestoration = restorationWas;
    } catch {}
    restorationWas = null;
  }
  const scrollSize = (target, axis) => (axis === "y" ? target.scrollHeight : target.scrollWidth);
  function beforeOwnScroll(target, axis) {
    if (!settling()) return;
    putBack(target, axis);
    if (!heldFrom || heldFrom.target !== target || heldFrom.axis !== axis) heldFrom = { target, axis, at: target[scrollProp(axis)] };
    if (document.readyState !== "complete" && restorationWas === null) {
      try {
        if (history.scrollRestoration === "auto") {
          restorationWas = "auto";
          history.scrollRestoration = "manual";
        }
      } catch {}
    }
  }
  function afterOwnScroll(target, axis) {
    held = settling() ? { target, axis, at: target[scrollProp(axis)], href: location.href, size: scrollSize(target, axis), when: Date.now() } : null;
  }
  // Undoes a jump away from where your keys left it. A page that only grew
  // or shifted under you isn't one (the move is no bigger than the change
  // in its size), unless it went exactly to where you started, or the top.
  function putBack(target, axis) {
    if (!held || held.target !== target || held.axis !== axis) return;
    if (!settling() || Date.now() - held.when > SETTLE_HOLD_MS || location.href !== held.href || settleUndos >= SETTLE_MAX_UNDOS) return void (held = null);
    const now = target[scrollProp(axis)];
    if (Math.abs(now - held.at) < 8) return;
    const home = now === 0 || (heldFrom && Math.abs(now - heldFrom.at) < 8);
    if (!home && Math.abs(now - held.at) <= Math.abs(scrollSize(target, axis) - held.size) + 8) return;
    settleUndos++;
    target.scrollTo({ [axis === "y" ? "top" : "left"]: held.at, behavior: "instant" });
  }
  document.addEventListener(
    "scroll",
    (event) => {
      if (!held) return;
      const root = document.scrollingElement || document.documentElement;
      if ((event.target === document ? root : event.target) === held.target) putBack(held.target, held.axis);
    },
    true
  );
  // Ticks on each key press, click, wheel or touch of yours (goToSpot stops
  // retrying when it does).
  let userInputs = 0;
  const letGo = (event) => {
    if (!event.isTrusted) return;
    if (!event.repeat) userInputs++;
    held = null;
    // Moved by hand: the place you started from is another one now.
    if (event.type !== "keydown") heldFrom = null;
  };
  for (const type of ["keydown", "wheel", "touchstart", "mousedown"]) window.addEventListener(type, letGo, { capture: true, passive: true });
  window.addEventListener("popstate", startSettling, true);
  // Fires after every load too; only a page brought back whole starts over.
  window.addEventListener("pageshow", (event) => event.persisted && startSettling());
  window.addEventListener("load", () => {
    settleFrom = Date.now();
    setTimeout(allowRestoration, 1000);
  });
  window.addEventListener("pagehide", allowRestoration);

  // continuous: whether holding the key keeps scrolling past `distance`
  // (j/k/h/l/d/u); off for jumps to an edge (gg/G/zH/zL).
  function animateScroll(target, axis, distance, continuous) {
    const key = axis === "y" ? "top" : "left";
    const prop = scrollProp(axis);
    const sign = Math.sign(distance);
    const amount = Math.abs(distance);
    if (!amount) {
      // gg already at the top: nothing to move, but that's where you want it.
      beforeOwnScroll(target, axis);
      afterOwnScroll(target, axis);
      return;
    }
    const duration = Math.max(100, 20 * Math.log(amount));
    const activationTime = ++keyTime;
    const generation = cancelGeneration;
    const keyStillDown = () => continuous && keyTime === activationTime && keyDownCode !== null;

    let calibration = 1.0;
    let totalDelta = 0;
    let totalElapsed = 0;
    let previousTimestamp = null;

    function frame(timestamp) {
      if (generation !== cancelGeneration) return;
      if (previousTimestamp === null) {
        previousTimestamp = timestamp;
        requestAnimationFrame(frame);
        return;
      }
      const elapsed = timestamp - previousTimestamp;
      totalElapsed += elapsed;
      previousTimestamp = timestamp;

      if (
        keyStillDown() &&
        totalElapsed >= 75 &&
        calibration >= MIN_CALIBRATION &&
        calibration <= MAX_CALIBRATION
      ) {
        if (1.05 * calibration * amount < CALIBRATION_BOUNDARY) calibration *= 1.05;
        if (CALIBRATION_BOUNDARY < 0.95 * calibration * amount) calibration *= 0.95;
      }

      let delta = Math.ceil(amount * (elapsed / duration) * calibration);
      if (!keyStillDown()) delta = Math.max(0, Math.min(delta, amount - totalDelta));
      // Done — but a frame with no time since the last (a busy page) is
      // a step of 0, not the end: it used to stop there without moving.
      if (!delta) {
        if (!elapsed && totalDelta < amount) requestAnimationFrame(frame);
        return;
      }
      beforeOwnScroll(target, axis);
      const before = target[prop];
      target.scrollBy({ [key]: sign * delta, behavior: "instant" });
      afterOwnScroll(target, axis);
      // Stops once the element can't scroll any further.
      if (target[prop] === before) return;
      totalDelta += delta;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function scrollByAmount(axis, amountFn, event) {
    if (smoothScroll && event.repeat) return;
    const target = findScrollTarget(axis);
    const amount = amountFn(target);
    if (smoothScroll) return animateScroll(target, axis, amount, true);
    beforeOwnScroll(target, axis);
    target.scrollBy({ [axis === "y" ? "top" : "left"]: amount, behavior: "instant" });
    afterOwnScroll(target, axis);
  }

  function scrollToEdge(axis, toEnd, event) {
    const target = findScrollTarget(axis);
    const max = axis === "y" ? target.scrollHeight - target.clientHeight : target.scrollWidth - target.clientWidth;
    const destination = toEnd ? Math.max(0, max) : 0;
    if (smoothScroll) return animateScroll(target, axis, destination - target[scrollProp(axis)], false);
    beforeOwnScroll(target, axis);
    target.scrollTo({ [axis === "y" ? "top" : "left"]: destination, behavior: "instant" });
    afterOwnScroll(target, axis);
  }

  // ---------------------------------------------------------------------
  // Element walking — over open shadow roots too, since plenty of sites'
  // real buttons/links live inside web components.

  const OUR_HOST_IDS = new Set(["vimscope-overlay-host", "vimscope-site-mode-host", "vimscope-elements-host", "vimscope-media-menu-host", "vimscope-text-cursor-host", "vimscope-marks-list-host", "vimscope-stamps-host"]);

  function* walkElements(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (OUR_HOST_IDS.has(node.id) || node === hintHost || node === hudHost || (sticky && node === sticky.host) || globalThis.VimscopeUiFrame?.isHost(node)) continue;
      yield node;
      if (node.shadowRoot) yield* walkElements(node.shadowRoot);
    }
  }

  function isVisibleBox(el) {
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function isTextInput(el) {
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA") return !el.disabled && !el.readOnly;
    if (el.tagName !== "INPUT") return false;
    const type = (el.getAttribute("type") || "text").toLowerCase();
    const textTypes = ["text", "search", "email", "url", "tel", "password", "number", ""];
    return textTypes.includes(type) && !el.disabled && !el.readOnly;
  }

  // ---------------------------------------------------------------------
  // Link hints (f / F / yf).

  const CLICKABLE_SELECTOR = [
    "a[href]",
    "button",
    "input:not([type=hidden])",
    "select",
    "textarea",
    "summary",
    "[contenteditable='']",
    "[contenteditable='true']",
    "[onclick]",
    "[tabindex]:not([tabindex='-1'])",
    ...[
      "button",
      "link",
      "checkbox",
      "radio",
      "tab",
      "menuitem",
      "menuitemcheckbox",
      "menuitemradio",
      "option",
      "switch",
      "treeitem"
    ].map((role) => `[role='${role}']`)
  ].join(",");

  // The part of an element's box that's actually on screen, and only if
  // it isn't covered by something else (a modal, a sticky header) — hit-
  // tested at the visible part's center, then just inside its top-left as
  // a second chance for elements whose center happens to sit under a
  // child overlay.
  function visibleHintRect(el) {
    // Off screen: no (cheap, before the style check below).
    const box = el.getBoundingClientRect();
    if (box.bottom <= 0 || box.right <= 0 || box.top >= window.innerHeight || box.left >= window.innerWidth) return null;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return null;
    const root = el.getRootNode();
    const hitRoot = root.elementFromPoint ? root : document;
    for (const r of el.getClientRects()) {
      const left = Math.max(r.left, 0);
      const top = Math.max(r.top, 0);
      const right = Math.min(r.right, window.innerWidth);
      const bottom = Math.min(r.bottom, window.innerHeight);
      if (right - left < 3 || bottom - top < 3) continue;
      const points = [
        [(left + right) / 2, (top + bottom) / 2],
        [left + 2, top + 2]
      ];
      for (const [x, y] of points) {
        // Past Vimscope's own pop-ups (the key echo in the corner, a
        // fading hint layer): they never count as covering a link.
        const hits = hitRoot.elementsFromPoint ? hitRoot.elementsFromPoint(x, y) : [hitRoot.elementFromPoint(x, y)];
        const hit = hits.find((h) => h && h !== hudHost && h !== hintHost && h !== findHost && !(h.closest && h.closest("[data-vimscope-ui]")));
        if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { left, top, right, bottom };
      }
    }
    return null;
  }

  // What kind of thing a clickable is, for hint modes that only want
  // some kinds (page-nav-keymap.js's HINT_KINDS).
  function clickKind(el) {
    if (el.matches("a[href], [role='link']")) return "links";
    if (isTextInput(el) || el.matches("select, textarea, [contenteditable=''], [contenteditable='true'], [role='textbox'], [role='searchbox'], [role='combobox']")) return "inputs";
    return "buttons";
  }

  // An element of its own that scrolls (not the page itself, whose keys
  // already scroll it). Cheap size checks first: the computed style and
  // the probe only for boxes with more inside than they show.
  function isScrollArea(el) {
    if (el === document.documentElement || el === document.body) return false;
    const y = el.scrollHeight - el.clientHeight > 4 && el.clientHeight > 30;
    const x = el.scrollWidth - el.clientWidth > 4 && el.clientWidth > 30;
    if (!y && !x) return false;
    return (y && isScrollableElement(el, "y")) || (x && isScrollableElement(el, "x"));
  }

  function isTextBlockEl(el) {
    const PE = globalThis.VimscopePageElements;
    return !!(PE && PE.isTextBlock && PE.isTextBlock(el));
  }

  // spec: { kinds: [...HINT_KINDS ids], copy } → [{ el, rect, kind }],
  // kind being "click" (links, buttons, inputs), "scroll" or "text".
  function collectHintTargets(spec) {
    const search = hintTargetSearch(spec);
    let step = search.next();
    while (!step.done) step = search.next();
    return step.value;
  }

  // The search itself, pausing (yield) every so often so that the labels
  // that stay up (g f, f's Vimscope style) can do it in slices between
  // keys: runHintSearch().
  function* hintTargetSearch(spec) {
    const kinds = new Set(spec.copy ? ["links"] : spec.kinds);
    const wantClick = kinds.has("links") || kinds.has("buttons") || kinds.has("inputs");
    const selector = spec.copy ? "a[href]" : CLICKABLE_SELECTOR;
    const targets = [];
    const included = new Set();
    const texts = [];
    let seen = 0;
    for (const el of walkElements(document.documentElement)) {
      if (++seen % 200 === 0) yield;
      let kind = null;
      if (wantClick && el.matches(selector) && !el.disabled && kinds.has(spec.copy ? "links" : clickKind(el))) kind = "click";
      else if (kinds.has("scroll") && isScrollArea(el)) kind = "scroll";
      else if (kinds.has("text") && isTextBlockEl(el)) kind = "text";
      if (!kind) continue;
      const rect = visibleHintRect(el);
      if (!rect) continue;
      if (kind === "text") {
        texts.push({ el, rect, kind });
        continue;
      }
      // A clickable nested inside another one with (near enough) the same
      // box — <a><button>…</button></a>, a role=button div wrapping its
      // own <span tabindex> — is one target on screen; hinting both just
      // stacks two labels on top of each other.
      let ancestor = parentAcrossShadow(el);
      let duplicate = false;
      for (let depth = 0; kind === "click" && ancestor && depth < 4; depth++, ancestor = parentAcrossShadow(ancestor)) {
        if (!included.has(ancestor)) continue;
        const t = targets.find((t) => t.el === ancestor);
        if (t.kind !== "click") break;
        const a = t.rect;
        duplicate =
          Math.abs(a.left - rect.left) < 4 &&
          Math.abs(a.top - rect.top) < 4 &&
          Math.abs(a.right - rect.right) < 4 &&
          Math.abs(a.bottom - rect.bottom) < 4;
        break;
      }
      if (duplicate) continue;
      included.add(el);
      targets.push({ el, rect, kind });
    }
    // Blocks of text: the innermost wins (a paragraph, not the quote or
    // the list item around it), so labels don't stack.
    for (const t of texts) {
      if (texts.some((o) => o !== t && t.el.contains(o.el))) continue;
      targets.push(t);
    }
    return targets;
  }

  // Vimium's own label scheme: prefix-free (no label is the start of
  // another, so a label is complete the moment it's typed — no Enter, no
  // timeout), shortest labels first.
  // ordered: sorted by the alphabet's own order (multi-follow: its first
  // keys label the first things), not by character code.
  // ordered also takes the last keys (multi-follow's symbols) as the
  // first keys of two-key labels, and gives out one-key labels first.
  function hintLabels(count, chars = hintChars, ordered = false) {
    let labels = [""];
    let offset = 0;
    const gen = ordered ? [...chars].reverse() : [...chars];
    while (labels.length - offset < count || labels.length === 1) {
      const label = labels[offset++];
      for (const ch of gen) labels.push(ch + label);
    }
    if (ordered) {
      // Every label left is a complete one; the best count of them, in
      // the alphabet's order as typed.
      const rank = (s) => [...s].map((c) => String.fromCharCode(65 + chars.indexOf(c))).join("");
      return labels
        .slice(offset)
        .map((s) => s.split("").reverse().join(""))
        .sort((a, b) => a.length - b.length || (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0))
        .slice(0, count);
    }
    labels = labels.slice(offset, offset + count);
    return labels.sort().map((s) => s.split("").reverse().join(""));
  }

  let hintHost = null;
  // { spec, newTab, typed, hints: [{ el, kind, label, node }] }. spec:
  // { kinds, newTab, copy, name } — a built-in mode (page-nav-keymap.js's
  // BUILTIN_HINT_MODES), yf's copy, or one of yours. newTab is where links
  // open right now: spec.newTab, flipped by each Shift.
  let hintState = null;

  // Readable text on a hint of colour hex: dark on light, light on dark.
  function hintTextColor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.55 ? "#1e1e2e" : "#f5f5f5";
  }

  function hintColorFor(kind, state = hintState) {
    if (kind === "text") return hintColors[km.HINT_COLOR_TEXT_KEY];
    if (kind === "scroll") return hintColors[km.HINT_COLOR_SCROLL_KEY];
    if (state && state.spec && state.spec.copy) return "#cba6f7";
    return state && state.newTab ? hintColors[km.HINT_COLOR_NEW_TAB_KEY] : hintColors[km.HINT_COLOR_KEY];
  }

  function paintHint(hint, state = hintState) {
    const bg = hintColorFor(hint.kind, state);
    hint.node.style.background = bg;
    hint.node.style.borderColor = `color-mix(in srgb, ${bg} 65%, black)`;
    hint.node.style.color = hintTextColor(bg);
  }

  function hintHud() {
    const { spec, newTab } = hintState;
    const has = (k) => hintState.hints.some((h) => h.kind === k);
    let what;
    if (spec.copy) what = "Copy link URL";
    else if (!has("click")) what = spec.name || (has("text") ? "Pick a block of text" : "Pick an area to scroll");
    else what = `${spec.name ? spec.name + ": " : ""}${newTab ? "open in a new tab" : "open here"}${spec.copy ? "" : " (Shift: " + (newTab ? "here" : "new tab") + ")"}`;
    showHud(`${what} — type a hint, * lists every file on the page to download, Esc to cancel`, true);
  }

  // kindOrSpec: "click" | "newTab" | "copy" (the old names) or a spec.
  function startHints(kindOrSpec) {
    const spec =
      typeof kindOrSpec === "string"
        ? kindOrSpec === "copy"
          ? { kinds: ["links"], copy: true }
          : km.BUILTIN_HINT_MODES[kindOrSpec === "newTab" ? "linkHintsNewTab" : "linkHints"]
        : kindOrSpec;
    const targets = collectHintTargets(spec);
    // Vimscope style (and g f not on): the labels stay up while you move,
    // as g f's do, until you pick one or press Esc.
    const useSticky = hintStyle === "vimscope" && !sticky && window === top;
    if (targets.length && useSticky) {
      startSticky(false, spec);
      return;
    }
    if (!targets.length) {
      const only = spec.kinds.length === 1 ? spec.kinds[0] : "";
      showHud(spec.copy ? "No links found" : only === "text" ? "No blocks of text on screen" : only === "scroll" ? "Nothing to scroll here" : "Nothing to click here");
      return;
    }
    const labels = hintLabels(targets.length, hintChars, hintStyle === "vimscope");
    let shadow;
    ({ host: hintHost, shadow } = makeHintLayer());

    hintState = { spec, newTab: !!spec.newTab, typed: "", hints: [] };
    hintState.hints = targets.map(({ el, rect, kind }, i) => ({ el, kind, label: labels[i], node: placeHint(shadow, rect, kind) }));
    hintState.hints.forEach((h) => paintHint(h));
    renderHints();
    attachHintLayer(hintHost, shadow, false);

    hintHud();
    window.addEventListener("wheel", exitHints, { capture: true, passive: true });
    window.addEventListener("resize", exitHints);
    window.addEventListener("blur", exitHints);
  }

  // Where a layer of labels goes. Normally on the page (its shadow root
  // closed unless that setting's off). With "Link hints in Vimscope's own
  // frame" on (a website, ui-frame.js loaded), the layer is never put on
  // the page: it's built as usual, off the page, and each frame while
  // labels are up, what it shows (each label's place, colours and text)
  // is copied to ui.html, which draws it. pageCoords: the sticky / f
  // layer, placed on the page (position: absolute), whose labels are
  // turned into window places as they're copied — which is why they trail
  // the page while it scrolls (the cost, and why it's off by default).
  const mirroredLayers = new Set(); // { host, shadow, pageCoords }
  let mirrorFrame = 0;
  let mirrorLast = "";
  function attachHintLayer(host, shadow, pageCoords) {
    if (hintsInFrame && globalThis.VimscopeUiFrame) {
      mirroredLayers.add({ host, shadow, pageCoords });
      if (!mirrorFrame) mirrorFrame = requestAnimationFrame(mirrorHints);
      return;
    }
    document.documentElement.append(host);
  }
  function detachHintLayer(host) {
    for (const layer of mirroredLayers) if (layer.host === host) mirroredLayers.delete(layer);
    host.remove();
    if (!mirroredLayers.size) {
      cancelAnimationFrame(mirrorFrame);
      mirrorFrame = 0;
      mirrorLast = "";
      globalThis.VimscopeUiFrame?.hints(null);
    }
  }
  const px = (v) => parseFloat(v) || 0;
  function mirrorHints() {
    mirrorFrame = 0;
    if (!mirroredLayers.size) return;
    const items = [];
    for (const { host, shadow, pageCoords } of mirroredLayers) {
      if (host.style.display === "none") continue;
      const dx = pageCoords ? window.scrollX : 0;
      const dy = pageCoords ? window.scrollY : 0;
      for (const node of shadow.children) {
        if (!node.classList || !node.classList.contains("hint") || node.style.display === "none") continue;
        const st = node.style;
        const typed = node.firstChild && node.firstChild.nodeType === 1 ? node.firstChild.textContent : "";
        items.push({
          c: node.className,
          top: px(st.top) - dy,
          left: st.left ? px(st.left) - dx : null,
          right: st.right ? px(st.right) : null,
          tx: st.transform || "",
          bg: st.background,
          bc: st.borderColor,
          fg: st.color,
          typed,
          rest: node.textContent.slice(typed.length)
        });
      }
    }
    const json = JSON.stringify(items);
    if (json !== mirrorLast) {
      mirrorLast = json;
      // The frame can't load on this page: the layers go on the page after all.
      if (!globalThis.VimscopeUiFrame.hints(items)) {
        for (const { host } of mirroredLayers) document.documentElement.append(host);
        mirroredLayers.clear();
        return;
      }
    }
    mirrorFrame = requestAnimationFrame(mirrorHints);
  }

  // A full-window layer for hint labels, in its own shadow root.
  function makeHintLayer() {
    const host = document.createElement("div");
    host.setAttribute("data-vimscope-ui", "");
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    host.style.pointerEvents = "none";
    // Closed by default: the page's scripts can't read the labels.
    const shadow = host.attachShadow({ mode: hintsClosed || hintsInFrame ? "closed" : "open" });
    const style = document.createElement("style");
    style.textContent = `
      .hint {
        position: fixed;
        font: bold 11px/1.2 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        text-transform: uppercase;
        border: 1px solid;
        border-radius: 3px;
        padding: 0 3px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
        white-space: nowrap;
      }
      /* Blocks of text and scrollable areas: a corner tag, so they read
         differently from a link's label. */
      .hint.text { border-radius: 3px 3px 3px 0; }
      .hint.scroll { border-radius: 3px 3px 0 3px; }
      .typed { opacity: 0.4; }
    `;
    shadow.append(style);
    return { host, shadow };
  }

  // One label, at rect, in a layer's shadow root.
  function placeHint(shadow, rect, kind) {
    const node = document.createElement("div");
    node.className = `hint ${kind}`;
    node.dataset.kind = kind;
    // A scrollable area's label goes in its top-right corner, clear of
    // the first link inside it.
    if (kind === "scroll") node.style.right = `${Math.max(0, window.innerWidth - rect.right)}px`;
    else node.style.left = `${rect.left}px`;
    node.style.top = `${rect.top}px`;
    shadow.append(node);
    return node;
  }

  function renderHints(state = hintState) {
    const { typed, hints } = state;
    for (const hint of hints) {
      const matches = !hint.off && hint.label.startsWith(typed);
      hint.node.style.display = matches ? "block" : "none";
      if (!matches) continue;
      const done = document.createElement("span");
      done.className = "typed";
      done.textContent = typed;
      hint.node.replaceChildren(done, document.createTextNode(hint.label.slice(typed.length)));
    }
  }

  function exitHints() {
    if (!hintState) return;
    hintState = null;
    if (hintHost) detachHintLayer(hintHost);
    hintHost = null;
    hideHud();
    window.removeEventListener("wheel", exitHints, { capture: true });
    window.removeEventListener("resize", exitHints);
    window.removeEventListener("blur", exitHints);
  }

  function hintPassesThrough(event) {
    const k = event.key;
    if (MODIFIER_KEYS.has(k) || k === "Escape" || k === "Backspace") return false;
    if (k === "*" && !hintChars.includes("*") && !event.ctrlKey && !event.altKey && !event.metaKey) return false;
    return event.ctrlKey || event.altKey || event.metaKey || k.length !== 1 || !hintChars.includes(k);
  }

  function handleHintKey(event) {
    event.preventDefault();
    if (event.key === "Escape") {
      exitHints();
      return;
    }
    if (event.key === "Backspace") {
      hintState.typed = hintState.typed.slice(0, -1);
      renderHints();
      return;
    }
    // Shift: links open the other way (here ⇄ new tab), each press; the
    // labels change colour at once.
    if (event.key === "Shift") {
      if (event.repeat || hintState.spec.copy) return;
      hintState.newTab = !hintState.newTab;
      hintState.hints.forEach((h) => paintHint(h));
      hintHud();
      return;
    }
    // * (f then *): download every file link on the page instead.
    if (event.key === "*" && !hintChars.includes("*") && !event.ctrlKey && !event.altKey && !event.metaKey) {
      exitHints();
      askDownloadAll();
      return;
    }
    const ch = event.key.length === 1 ? event.key.toLowerCase() : "";
    if (!ch || !hintChars.includes(ch) || event.ctrlKey || event.altKey || event.metaKey) return;
    const typed = hintState.typed + ch;
    const remaining = hintState.hints.filter((h) => h.label.startsWith(typed));
    if (!remaining.length) return;
    if (remaining.length === 1 && remaining[0].label === typed) {
      const { spec, newTab } = hintState;
      const hint = remaining[0];
      exitHints();
      if (hint.kind === "scroll") pickScrollArea(hint.el);
      else if (hint.kind === "text") pickTextBlock(hint.el);
      else activateHint(hint.el, spec.copy ? "copy" : newTab ? "newTab" : "click");
      return;
    }
    hintState.typed = typed;
    renderHints();
  }

  // --- Multi-follow (g f) ---
  //
  // f's labels (links, buttons, inputs, scrollable areas) that stay up:
  // pick one and the rest are still there, and so is everything else —
  // the labels use only the keys in STICKY_HINT_CHARS_KEY (which, while
  // it's on, do nothing else), so every other key — j / k / gg / G / d /
  // u by default — does what it always does. While the page moves the
  // labels go; once it's still for STICKY_SETTLE_MS they come back for
  // what's on screen then. Things appearing (a page loading in, a menu
  // opening) bring new labels — checked at most every STICKY_MUTATION_MS.
  // Following a link to another page keeps it on: background.js remembers
  // the tab, and the next page asks when it loads. Shift on its own (not
  // as part of G and the like) switches links between here and a new
  // tab. Out of the way while you type in a box or another mode (f, the
  // keys panel…) is open. Esc, or g f again, ends it. Top frame only.
  const STICKY_SETTLE_MS = 180;
  const STICKY_MUTATION_MS = 500;
  // Following (STICKY_FOLLOW_KEY): while it moves, new things on screen are
  // looked for this often, and the labels move every frame.
  const STICKY_FOLLOW_MS = 150;
  let sticky = null; // { host, shadow, newTab, typed, hints, alphabet, sig, dirty, movedAt, refreshedAt, shown, shiftFlipped, baseNewTab, observer, tick }

  // The label keys: just the setting's.
  const stickyAlphabet = () => (sticky && sticky.once ? hintChars : stickyChars);

  const stickyPaused = () => ownsKeyboard() || insertMode || typingInField() || document.visibilityState === "hidden";

  function showSticky(on) {
    if (!sticky || sticky.shown === on) return;
    sticky.shown = on;
    sticky.host.style.display = on ? "" : "none";
  }

  // moved: the page moved (scroll, resize, a pick) — following, the
  // labels go with it; otherwise hide until it's still.
  function markStickyDirty(moved) {
    if (!sticky) return;
    sticky.dirty = true;
    if (!moved) return;
    // Labels hidden while moving, back on letting go of the key: the
    // page gliding to a stop after that (smooth scrolling) doesn't hide
    // them again — they're on the page, so they glide along.
    if (sticky.released && !sticky.keyDown && Date.now() - sticky.released < 600 && !stickyFollowing()) {
      sticky.glidedAt = Date.now();
      return;
    }
    sticky.released = 0;
    sticky.movedAt = Date.now();
    if (stickyFollowing() && sticky.shown) {
      if (!sticky.frame) sticky.frame = requestAnimationFrame(trackSticky);
      return;
    }
    sticky.typed = "";
    showSticky(false);
    // A search under way is for where the page was: drop it.
    sticky.search = null;
  }

  // Each frame while the page moves: every label to where its element is
  // now; gone off screen (or out of the page), hidden.
  function trackSticky() {
    if (!sticky) return;
    sticky.frame = 0;
    positionStickyHints();
    if (Date.now() - sticky.movedAt < 400) sticky.frame = requestAnimationFrame(trackSticky);
  }
  // The labels are placed on the page (not over the window), so when the
  // page itself scrolls the browser moves them with it, not a frame late;
  // this puts right what doesn't scroll with it (inner scroll boxes,
  // fixed headers, things that moved).
  function positionStickyHints() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const sx = window.scrollX;
    const sy = window.scrollY;
    for (const hint of sticky.hints) {
      const r = hint.el.isConnected ? hint.el.getBoundingClientRect() : null;
      const off = !r || !r.width || r.bottom <= 0 || r.top >= h || r.right <= 0 || r.left >= w;
      if (off !== !!hint.off) {
        hint.off = off;
        hint.node.style.display = !off && hint.label.startsWith(sticky.typed) ? "block" : "none";
      }
      if (off) continue;
      hint.node.style.top = `${Math.max(0, r.top) + sy}px`;
      hint.node.style.right = "";
      if (hint.kind === "scroll") {
        hint.node.style.left = `${Math.min(w, r.right) + sx}px`;
        hint.node.style.transform = "translateX(-100%)";
      } else hint.node.style.left = `${Math.max(0, r.left) + sx}px`;
    }
  }

  // Following: labels stay with their elements; new ones get a label from
  // a pool (the ordered labels for a few more than are on screen) that
  // isn't in use. Only when the pool runs out is everything relabelled.
  function relabelStickyKeeping(targets, alphabet) {
    if (sticky.alphabet !== alphabet || !sticky.pool || sticky.pool.length < targets.length) {
      sticky.pool = hintLabels(Math.max(targets.length + 10, Math.ceil(targets.length * 1.5)), alphabet, true);
      for (const hint of sticky.hints) hint.node.remove();
      sticky.hints = [];
      sticky.typed = "";
    }
    sticky.alphabet = alphabet;
    const had = new Map(sticky.hints.map((hint) => [hint.el, hint]));
    const used = new Set();
    const next = [];
    const fresh = [];
    for (const t of targets) {
      const old = had.get(t.el);
      if (old && old.kind === t.kind && !used.has(old.label)) {
        had.delete(t.el);
        used.add(old.label);
        next.push(old);
      } else fresh.push(t);
    }
    for (const hint of had.values()) hint.node.remove();
    const free = sticky.pool.filter((label) => !used.has(label));
    for (const t of fresh) {
      const hint = { el: t.el, kind: t.kind, label: free.shift(), node: placeHint(sticky.shadow, t.rect, t.kind) };
      paintHint(hint, sticky);
      next.push(hint);
    }
    const changed = fresh.length > 0 || next.length !== sticky.hints.length;
    sticky.hints = next;
    positionStickyHints();
    if (changed) renderHints(sticky);
    return changed;
  }

  // Whether the labels move with the page: g f's setting, or f's.
  // ; (hintFollowToggle) switches it for as long as these labels are up.
  const stickyFollowing = () => !!sticky && (sticky.followOverride ?? !hidesHere());
  // HINTS_HIDE_KEY, flipped on the sites listed for that.
  function hidesHere() {
    const SiteMatch = globalThis.VimscopeSiteMatch;
    const listed = !!SiteMatch && hintsHideSites.length > 0 && SiteMatch.matchingPatterns(hintsHideSites, location).length > 0;
    return hintsHide !== listed;
  }

  // The note at the end of the message: what ; does now.
  function followNote() {
    const key = keymap.hintFollowToggle;
    if (!key) return "";
    return ` · ${key} ${stickyFollowing() ? "hides labels while moving" : "keeps labels moving with the page"}`;
  }

  function toggleHintFollow() {
    if (!sticky) return showHud("Nothing to switch — this is for while f / F / g f / g F labels are up");
    sticky.followOverride = !stickyFollowing();
    sticky.dirty = true;
    stickyHud();
  }

  function stickyHud() {
    if (!sticky) return;
    if (sticky.once) {
      const { spec, newTab } = sticky;
      const has = (k) => sticky.hints.some((h) => h.kind === k);
      let what;
      if (spec.copy) what = "Copy link URL";
      else if (!has("click")) what = spec.name || (has("text") ? "Pick a block of text" : "Pick an area to scroll");
      else what = `${spec.name ? spec.name + ": " : ""}${newTab ? "open in a new tab" : "open here"} (Shift: ${newTab ? "here" : "new tab"})`;
      showHud(`${what} — type a hint, move as usual, * lists every file on the page to download, Esc to cancel${followNote()}`, true);
      return;
    }
    showHud(`Multi-follow: ${sticky.newTab ? "new tab" : "open here"} (Shift: ${sticky.newTab ? "here" : "new tab"}) · move as usual · Esc ends${followNote()}`, true);
  }

  function refreshSticky() {
    if (!sticky) return;
    const now = Date.now();
    if (stickyFollowing() && sticky.shown) {
      // Moving: look for new things every STICKY_FOLLOW_MS; still, only
      // as often as something appearing allows.
      const moving = now - sticky.movedAt < STICKY_SETTLE_MS;
      if (now - sticky.refreshedAt < (moving ? STICKY_FOLLOW_MS : STICKY_MUTATION_MS)) return;
      if (sticky.search) return;
      sticky.dirty = false;
      sticky.refreshedAt = now;
      const s = sticky;
      runHintSearch((targets) => {
        if (sticky === s && relabelStickyKeeping(targets, stickyAlphabet())) stickyHud();
      });
      return;
    }
    // Hidden while moving: back when you let go of the key that moved it
    // (stickyKeyUp), or once it's been still for hintsReturnMs.
    if (!sticky.released && now - sticky.movedAt < hintsReturnMs) return;
    // Something appearing, not you moving: not more than every so often,
    // and not halfway through typing a label. Just after letting go, the
    // page may still glide on a little (smooth scrolling finishing its
    // step): one more look once that's done, without waiting.
    const glided = sticky.glidedAt && now - sticky.glidedAt >= 120;
    if (sticky.shown && ((now - sticky.refreshedAt < STICKY_MUTATION_MS && !glided) || sticky.typed)) return;
    if (glided) sticky.glidedAt = 0;
    if (sticky.search) return;
    sticky.dirty = false;
    sticky.refreshedAt = now;
    const s = sticky;
    const movedAt = s.movedAt;
    runHintSearch((targets) => {
      if (sticky !== s) return;
      // Moved while it looked (labels hidden while moving): look again
      // once it's still.
      if (s.movedAt !== movedAt && !stickyFollowing()) {
        s.dirty = true;
        return;
      }
      applyStickyTargets(targets);
    });
  }

  // On a big page the search takes a while (Reddit-sized: a few hundred
  // ms). In slices of STICKY_SLICE_MS, with the keys handled in between,
  // so j / d / u start moving at once; done(targets) when it's finished —
  // all the labels at once. The first look (f, g f) is done in one go.
  const STICKY_SLICE_MS = 8;
  const sliceChannel = new MessageChannel();
  let sliceNext = null;
  sliceChannel.port1.onmessage = () => sliceNext && sliceNext();
  function runHintSearch(done) {
    const s = sticky;
    const search = hintTargetSearch(s.spec);
    const whole = !s.looked;
    s.looked = true;
    s.search = search;
    const slice = () => {
      if (sticky !== s || s.search !== search) return;
      const end = performance.now() + STICKY_SLICE_MS;
      let step;
      do step = search.next();
      while (!step.done && (whole || performance.now() < end));
      if (!step.done) {
        sliceNext = slice;
        sliceChannel.port2.postMessage(0);
        return;
      }
      s.search = null;
      done(step.value);
    };
    slice();
  }

  function applyStickyTargets(targets) {
    const alphabet = stickyAlphabet();
    const sig = alphabet + "|" + targets.map((t) => `${t.kind}${Math.round(t.rect.left)},${Math.round(t.rect.top)}`).join(";");
    const same = sig === sticky.sig && targets.length === sticky.hints.length && targets.every((t, i) => t.el === sticky.hints[i].el);
    if (stickyFollowing()) {
      if (relabelStickyKeeping(targets, alphabet) || !sticky.shown) stickyHud();
      showSticky(true);
      return;
    }
    if (!same) {
      for (const h of sticky.hints) h.node.remove();
      const labels = hintLabels(targets.length, alphabet, true);
      sticky.alphabet = alphabet;
      sticky.sig = sig;
      sticky.typed = "";
      sticky.hints = targets.map(({ el, rect, kind }, i) => ({ el, kind, label: labels[i], node: placeHint(sticky.shadow, rect, kind) }));
      sticky.hints.forEach((h) => paintHint(h, sticky));
      positionStickyHints();
      renderHints(sticky);
    }
    // Placed again even when nothing changed: the labels sit on the page,
    // so after scrolling, ones on things that don't scroll with it (a
    // fixed header) were left where the page had been.
    else positionStickyHints();
    if (!sticky.shown || !same) stickyHud();
    showSticky(true);
  }

  function tickSticky() {
    if (!sticky) return;
    if (stickyPaused()) {
      if (sticky.shown) {
        showSticky(false);
        sticky.typed = "";
      }
      sticky.dirty = true;
      return;
    }
    if (sticky.dirty || !sticky.shown) refreshSticky();
  }

  // The page moving: the page itself, the wheel, or a big box you scroll
  // around in. A small box scrolling (a carousel going round by itself)
  // isn't you moving — counting it kept labels hidden for good when ; had
  // them hide while moving — just a change to look at again.
  const stickyMoved = (event) => {
    const t = event && event.type === "scroll" ? event.target : null;
    // Vimscope's own check for what can scroll (labelling scroll areas)
    // nudges a box and puts it back: not you moving. Counting it hid
    // the labels again on every look, for good.
    if (t && probeEcho(t === document ? document.scrollingElement || document.documentElement : t)) return;
    if (t && t.nodeType === 1 && t !== document.documentElement && t !== document.body) {
      if (t.clientHeight < window.innerHeight * 0.4 && t.clientWidth < window.innerWidth * 0.6) {
        if (sticky) sticky.dirty = true;
        return;
      }
    }
    markStickyDirty(true);
  };
  // Shift: links open the other way (here ⇄ new tab) the moment it goes
  // down, the labels changing colour at once. If another key goes down
  // while it's held (G, J…), that Shift was for a capital: back again.
  function flipSticky() {
    sticky.newTab = !sticky.newTab;
    sticky.hints.forEach((h) => paintHint(h, sticky));
    stickyHud();
  }
  function stickyKeyDown(event) {
    if (!sticky || !globalThis.VimscopeKeys.isReal(event)) return;
    if (event.key === "Shift") {
      if (event.repeat) return;
      sticky.shiftFlipped = !stickyPaused() && !sticky.spec.copy;
      sticky.shiftPicked = false;
      if (sticky.shiftFlipped) flipSticky();
      return;
    }
    // Shift + a label's letter (STICKY_SHIFT_PICK_KEY on): that's a pick
    // in the switched state, so it stays switched.
    if (sticky.shiftFlipped && stickyShiftLabel(event)) {
      sticky.shiftPicked = true;
      return;
    }
    if (sticky.shiftFlipped && !MODIFIER_KEYS.has(event.key)) {
      sticky.shiftFlipped = false;
      flipSticky();
    }
    // The key that may move the page (j, d, G…), for stickyKeyUp.
    if (!MODIFIER_KEYS.has(event.key) && !event.repeat) {
      sticky.keyDown = event.code || event.key;
      sticky.keyDownAt = Date.now();
      sticky.released = 0;
    }
  }
  // The label character a Shift+letter stands for (g f / g F with
  // STICKY_SHIFT_PICK_KEY on, f / F with HINT_SHIFT_PICK_KEY), or "".
  // Not just letters: Shift + , is "<", so a label like ",s" has to be
  // typed back to its unshifted character — by what was typed (US
  // layout), else by the key's place on the keyboard (event.code). A
  // shifted character that's itself in the alphabet stays as typed.
  const SHIFTED_TO_PLAIN = { "<": ",", ">": ".", ":": ";", "?": "/", '"': "'", "{": "[", "}": "]", "|": "\\", "_": "-", "+": "=", "~": "`",
    "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0" };
  const CODE_TO_PLAIN = { Comma: ",", Period: ".", Semicolon: ";", Slash: "/", Quote: "'", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`" };
  function stickyShiftLabel(event) {
    if (!sticky || !(sticky.once ? hintShiftPick : stickyShiftPick) || !event.shiftKey) return "";
    const key = event.key;
    if (key.length !== 1 || sticky.alphabet.includes(key)) return "";
    const code = event.code || "";
    const ch = /^[A-Z]$/.test(key)
      ? key.toLowerCase()
      : SHIFTED_TO_PLAIN[key] || CODE_TO_PLAIN[code] || (/^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : /^Digit\d$/.test(code) ? code.slice(5) : "");
    return ch && sticky.alphabet.includes(ch) ? ch : "";
  }

  // Letting go of a Shift that was held for Shift + label picks: back to
  // how it was before it went down.
  function stickyKeyUp(event) {
    if (!sticky || !globalThis.VimscopeKeys.isReal(event)) return;
    // Letting go of a key that moved the page with labels hidden while
    // moving: they come back now, not after waiting to see it's still.
    if (sticky.keyDown && (event.code || event.key) === sticky.keyDown) {
      sticky.keyDown = null;
      if (sticky.movedAt >= sticky.keyDownAt && !sticky.shown && !stickyFollowing()) {
        sticky.released = Date.now();
        if (!stickyPaused()) refreshSticky();
      }
    }
    if (event.key !== "Shift") return;
    if (sticky.shiftFlipped && sticky.shiftPicked) flipSticky();
    sticky.shiftFlipped = false;
    sticky.shiftPicked = false;
  }
  // Listened for from the start (page-nav.js loads before
  // global-hotkeys.js), so these come before the key handler that stops
  // G and the rest from going further.
  window.addEventListener("keydown", stickyKeyDown, true);
  window.addEventListener("keyup", stickyKeyUp, true);

  // fromPage: on again after following a link (background.js already knows).
  // onceSpec: f / F / yf / a hint mode's spec — one pick, f's characters,
  // not carried to the next page.
  // newTab: g F — links open in a new tab to start with (and on the next
  // page too).
  function startSticky(fromPage, onceSpec = null, newTab = false) {
    if (sticky || window !== top) return;
    const { host, shadow } = makeHintLayer();
    // On the page, at its top-left corner (see positionStickyHints()).
    host.style.position = "absolute";
    host.style.inset = "auto";
    host.style.left = "0";
    host.style.top = "0";
    host.style.width = "0";
    host.style.height = "0";
    const pageStyle = document.createElement("style");
    pageStyle.textContent = ".hint { position: absolute; }";
    shadow.append(pageStyle);
    sticky = { once: !!onceSpec, spec: onceSpec || km.BUILTIN_HINT_MODES.linkHints, host, shadow, newTab: onceSpec ? !!onceSpec.newTab : !!newTab, typed: "", hints: [], alphabet: "", sig: "", pool: null, frame: 0, dirty: true, movedAt: 0, refreshedAt: 0, shown: true, shiftFlipped: false, baseNewTab: !!newTab, followOverride: null, keyDown: null, keyDownAt: 0, released: 0, glidedAt: 0 };

    showSticky(false);
    attachHintLayer(host, shadow, true);
    sticky.observer = new MutationObserver((records) => {
      if (!sticky) return;
      const ours = (n) => n === sticky.host || n === hudHost || n === hintHost || (n.nodeType === 1 && n.hasAttribute("data-vimscope-ui"));
      if (records.every((r) => r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every(ours))) return;
      sticky.dirty = true;
    });
    sticky.observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "href", "disabled", "aria-hidden", "aria-expanded", "open"] });
    window.addEventListener("scroll", stickyMoved, { capture: true, passive: true });
    window.addEventListener("wheel", stickyMoved, { capture: true, passive: true });
    window.addEventListener("resize", stickyMoved);
    sticky.tick = setInterval(tickSticky, 100);
    if (!fromPage && !onceSpec) send({ type: "vimscope:multi_follow", on: true, newTab: !!newTab });
    // Straight away (f's labels shouldn't wait for the first tick).
    tickSticky();
    if (onceSpec && !sticky.shown) refreshSticky();
  }

  function exitSticky(announce) {
    if (!sticky) return;
    const s = sticky;
    sticky = null;
    clearInterval(s.tick);
    cancelAnimationFrame(s.frame);
    s.observer.disconnect();
    detachHintLayer(s.host);
    window.removeEventListener("scroll", stickyMoved, { capture: true });
    window.removeEventListener("wheel", stickyMoved, { capture: true });
    window.removeEventListener("resize", stickyMoved);
    if (!s.once) send({ type: "vimscope:multi_follow", on: false });
    if (announce && !s.once) showHud("Multi-follow off");
    else hideHud();
  }

  // g f / g F: on; again, off; the other one, switches to it. f's labels
  // up: swapped for these.
  function toggleMultiFollow(newTab) {
    if (sticky && sticky.once) exitSticky(false);
    if (sticky && sticky.baseNewTab === newTab) return exitSticky(true);
    if (sticky) exitSticky(false);
    startSticky(false, null, newTab);
  }

  // From handleModalKey(): true if it was multi-follow's key. Everything
  // else goes on to the normal keys.
  function handleStickyKey(event) {
    if (typingInField() || pending.length || count || event.ctrlKey || event.altKey || event.metaKey) return false;
    if (event.key === "Escape") {
      consume(event);
      if (sticky.typed) {
        sticky.typed = "";
        renderHints(sticky);
      } else exitSticky(true);
      return true;
    }
    if (event.key === "Backspace" && sticky.typed) {
      consume(event);
      sticky.typed = sticky.typed.slice(0, -1);
      renderHints(sticky);
      return true;
    }
    // * (f then *): every file on the page to download instead.
    if (sticky.once && event.key === "*" && !sticky.alphabet.includes("*")) {
      consume(event);
      exitSticky(false);
      askDownloadAll();
      return true;
    }
    const key = stickyShiftLabel(event) || event.key;
    if (key.length !== 1 || !sticky.alphabet.includes(key)) return false;
    consume(event);
    // Labels not up (the page is moving or just changed): wait for them.
    if (!sticky.shown) return true;
    const typed = sticky.typed + key;
    const remaining = sticky.hints.filter((h) => !h.off && h.label.startsWith(typed));
    if (!remaining.length) return true;
    if (remaining.length === 1 && remaining[0].label === typed) {
      const hint = remaining[0];
      sticky.typed = "";
      renderHints(sticky);
      if (sticky.once) {
        const { spec, newTab } = sticky;
        exitSticky(false);
        if (hint.kind === "scroll") pickScrollArea(hint.el);
        else if (hint.kind === "text") pickTextBlock(hint.el);
        else activateHint(hint.el, spec.copy ? "copy" : newTab ? "newTab" : "click");
        return true;
      }
      flashOutline(hint.el, hintColorFor(hint.kind, sticky));
      if (hint.kind === "scroll") pickScrollArea(hint.el);
      else activateHint(hint.el, sticky.newTab ? "newTab" : "click");
      // Whatever that changed gets fresh labels once it settles.
      markStickyDirty(true);
      return true;
    }
    sticky.typed = typed;
    renderHints(sticky);
    return true;
  }

  // The settings pages' Ko-fi card, from any page (as the picker's
  // toggleSupporterCard key): $100 key and up; below that, to the
  // Supporter key section.
  async function toggleSupporterCard() {
    const support = globalThis.VimscopeSupport;
    if (!support) return;
    const saved = await support.loadSaved();
    if (!support.tierAtLeast(saved, "all")) {
      showHud("Needs a $100 supporter key — opening the Supporter key section");
      return support.openSupporterSettings();
    }
    const show = !(await support.loadCardVisible());
    await support.setShowCard(show);
    showHud(show ? "Ko-fi card shown on the settings pages" : "Ko-fi card hidden on the settings pages");
  }

  // A page this tab reached by following a link with multi-follow on.
  if (window === top) {
    send({ type: "vimscope:multi_follow_query" }).then((r) => {
      if (r && r.on && enabled) startSticky(true, null, !!r.newTab);
    });
  }

  // --- Downloads (f then *, and the e list's d / Enter on a selection) ---
  //
  // background.js downloads each URL with chrome.downloads (the options
  // page's "Ask where to save" decides whether each gets a save dialog),
  // telling this tab as each one starts: by default one at a time, each
  // finishing before the next; or, from the list's A then y, all at once,
  // the save dialogs straight after each other. Cancelling a save dialog
  // pauses it (that file dropped), and so does q / Esc here between
  // dialogs: what hadn't started comes back as the download list, paused
  // — Enter resumes, q / Esc stops for good.
  let downloadJob = null; // { jobId, mode, total, started, at, current }
  let downloadList = null; // download-list.js's list, while it's open

  const extOf = (url) => globalThis.VimscopePageElements?.fileExtOf?.(url) || "";
  const fileName = (url) => {
    try {
      return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || url);
    } catch {
      return url;
    }
  };

  // mode: "one" (each file finishes before the next) or "all" (the save
  // dialogs straight after each other) — see background.js.
  async function startDownloads(urls, mode = "one") {
    if (!urls.length) return;
    downloadJob = { jobId: null, mode, total: urls.length, started: 0, at: 0, current: urls[0] };
    paintDownloadHud();
    const response = await send({ type: "vimscope:download", urls, mode });
    if (!response || !response.ok) {
      downloadJob = null;
      return showHud("Couldn't start the downloads");
    }
    if (downloadJob && downloadJob.jobId === null) downloadJob.jobId = response.jobId;
  }

  function paintDownloadHud() {
    if (!downloadJob || window !== top) return;
    const { mode, total, at, current } = downloadJob;
    const where = `${Math.min(total, at + 1)}/${total}${current ? ` — ${fileName(current)}` : ""}`;
    showHud(
      mode === "all"
        ? `All at once: ${where} · cancelling a save dialog pauses`
        : `Downloading ${where} · one at a time · q/Esc or cancelling a save dialog pauses`,
      true
    );
  }

  // background.js, as each file starts and when the job is done.
  function onDownloadProgress(message) {
    if (window !== top) return;
    if (!downloadJob || (downloadJob.jobId !== null && downloadJob.jobId !== message.jobId)) return;
    downloadJob.jobId = message.jobId;
    downloadJob.total = message.total;
    downloadJob.started = message.started;
    // A save dialog was cancelled: that file's dropped, the rest come
    // back as the paused list.
    if (message.paused) {
      downloadJob = null;
      hideHud();
      if (!message.remaining.length) return showHud(`Skipped ${fileName(message.cancelled)} — that was the last one`);
      openDownloadList(
        message.remaining.map((url) => ({ url, ext: extOf(url) })),
        { done: message.done, total: message.total, cancelled: fileName(message.cancelled) }
      );
      return;
    }
    if (message.finished) {
      const { started, total } = message;
      downloadJob = null;
      const missed = total - started;
      showHud(
        total === 1 && !missed
          ? "Downloaded"
          : `Downloaded ${started} of ${total}${missed ? ` (${missed} cancelled or failed)` : ""}`
      );
      return;
    }
    if (message.current) downloadJob.current = message.current;
    if (typeof message.at === "number") downloadJob.at = message.at;
    paintDownloadHud();
  }

  async function pauseDownloads() {
    const job = downloadJob;
    downloadJob = null;
    hideHud();
    const response = job && job.jobId !== null ? await send({ type: "vimscope:download_stop", jobId: job.jobId }) : null;
    if (!response || !response.ok) return showHud("Already finished");
    if (!response.remaining.length) return showHud("Paused — the last one had already started, so nothing's left");
    openDownloadList(
      response.remaining.map((url) => ({ url, ext: extOf(url) })),
      { done: response.done, total: response.total }
    );
  }

  function openDownloadList(items, paused = null) {
    const DL = globalThis.VimscopeDownloadList;
    if (!DL || downloadList) return;
    hideHud();
    const plain = { items, paused, title: "Download from this page" };
    const callbacks = {
      onSettings: () => send({ type: "vimscope:open_download_settings" }),
      onAccept: (list, mode) => {
        downloadList = null;
        startDownloads(list.map((it) => it.url), mode);
      },
      onCancel: (list) => {
        downloadList = null;
        showHud(paused ? `Stopped — ${list.length} not downloaded` : "Not downloading");
      }
    };
    const inPage = () => DL.open({ ...plain, ...callbacks, resolveMove: downloadListMove });
    // On a website, in Vimscope's own frame (ui-frame.js).
    const UI = globalThis.VimscopeUiFrame;
    downloadList = UI ? UI.openList("downloads", plain, { ...callbacks, onGone: () => (downloadList = null) }, [], inPage) : inPage();
  }
  // A key the download list doesn't know itself, through the page keymap
  // (a remapped j/k…). For the frame, worked out here and sent with the key.
  function downloadListMove(event) {
    const result = resolveListMove(event);
    return result && result.close ? null : result;
  }

  // f then *: every link on the page to a file (pdf, pptx, zip… — not
  // pages), the same file once, as the download list.
  function askDownloadAll() {
    const PE = globalThis.VimscopePageElements;
    if (!PE) return;
    const found = new Map(); // url → ext
    for (const el of walkElements(document.documentElement)) {
      const ext = PE.fileLinkExt(el);
      if (!ext) continue;
      const url = el.href.split("#")[0];
      if (!found.has(url)) found.set(url, ext);
    }
    if (!found.size) return showHud("No links to files on this page");
    openDownloadList([...found].map(([url, ext]) => ({ url, ext })));
  }

  // Full pointer/mouse sequence before click(): plenty of sites (menus,
  // React apps) act on mousedown/pointerdown rather than click, and
  // click() on its own never fires those.
  function simulateClick(el) {
    const r = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
      button: 0
    };
    for (const type of ["pointerover", "mouseover", "pointerdown", "mousedown"]) {
      el.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init));
    }
    if (el.focus) el.focus({ preventScroll: true });
    for (const type of ["pointerup", "mouseup"]) {
      el.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init));
    }
    el.click();
  }

  // A scrollable area picked with a hint: the page's scroll keys go to it
  // from now on (as if it had been clicked), with a short outline.
  function pickScrollArea(el) {
    lastClicked = el;
    flashOutline(el, hintColors[km.HINT_COLOR_SCROLL_KEY]);
    showHud("Scrolling this area — j / k / d / u / gg / G move it");
  }

  // A block of text picked with a hint: the text cursor in it (i / v / V /
  // Ctrl+V, y copies, Y copies all of it).
  function pickTextBlock(el) {
    flashOutline(el, hintColors[km.HINT_COLOR_TEXT_KEY]);
    startTextCursor(el, "normal");
  }

  function flashOutline(el, color) {
    const r = el.getBoundingClientRect();
    const box = document.createElement("div");
    box.setAttribute("data-vimscope-ui", "");
    box.style.cssText = `all: initial; position: fixed; left: ${r.left}px; top: ${r.top}px; width: ${r.width}px; height: ${r.height}px; outline: 2px solid ${color}; outline-offset: -2px; border-radius: 3px; z-index: 2147483646; pointer-events: none; transition: opacity 0.5s;`;
    document.documentElement.append(box);
    setTimeout(() => (box.style.opacity = "0"), 600);
    setTimeout(() => box.remove(), 1200);
  }

  function activateHint(el, kind) {
    const link = el.closest ? el.closest("a[href]") : null;
    if (kind === "copy") {
      copyText(link.href, "Copied link URL");
      return;
    }
    // http(s) only (background.js's pageLinkOk() refuses the rest anyway).
    if (kind === "newTab" && link && /^https?:/.test(link.href)) {
      chrome.runtime.sendMessage({ type: "vimscope:open_background_tab", url: link.href });
      return;
    }
    if (isTextInput(el) || el.tagName === "SELECT") {
      el.focus();
      return;
    }
    simulateClick(el);
  }

  // ---------------------------------------------------------------------
  // Everything else.

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Pages that deny the async clipboard API (permissions policy,
      // non-secure http://) — the old execCommand route still works from
      // inside a keydown, which counts as a user gesture.
      const previouslyFocused = document.activeElement;
      // Selecting the textarea drops the page's selection — which may be a
      // visual-mode selection made since: put it back.
      const selection = window.getSelection();
      const ranges = [];
      for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i).cloneRange());
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.documentElement.append(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus({ preventScroll: true });
      selection.removeAllRanges();
      for (const r of ranges) selection.addRange(r);
    }
    showHud(`${message}: ${text}`);
  }

  function focusInput(n) {
    const inputs = [...walkElements(document.documentElement)].filter((el) => isTextInput(el) && isVisibleBox(el));
    if (!inputs.length) {
      showHud("No text inputs on this page");
      return;
    }
    const el = inputs[Math.min(n, inputs.length) - 1];
    el.focus();
    if (el.select) el.select();
  }

  // Vimium's own default patterns, tried in order: a link whose text is
  // exactly one of these wins over a later pattern, and among links
  // matching the same pattern the one with the shortest text wins
  // ("Next" over "Next chapter: …").
  const NEXT_PATTERNS = ["next", "more", "newer", ">", "›", "→", "»", "≫", ">>"];
  const PREV_PATTERNS = ["prev", "previous", "back", "older", "<", "‹", "←", "«", "≪", "<<"];

  function followRelLink(direction) {
    const relLink = document.querySelector(`link[rel~='${direction}'][href], a[rel~='${direction}'][href]`);
    if (relLink) {
      location.href = relLink.href;
      return;
    }
    const patterns = direction === "next" ? NEXT_PATTERNS : PREV_PATTERNS;
    const candidates = [];
    for (const el of walkElements(document.documentElement)) {
      if (!el.matches("a[href], button, [role='link'], [role='button']") || !isVisibleBox(el)) continue;
      const text = (el.innerText || el.getAttribute("aria-label") || el.title || "").trim().toLowerCase();
      if (text && text.length <= 40) candidates.push({ el, text });
    }
    for (const pattern of patterns) {
      const re = /^\w+$/.test(pattern)
        ? new RegExp(`\\b${pattern}\\b`)
        : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const matches = candidates.filter((c) => re.test(c.text)).sort((a, b) => a.text.length - b.text.length);
      if (matches.length) {
        simulateClick(matches[0].el);
        return;
      }
    }
    showHud(`No "${direction}" link found`);
  }

  function goUpUrl(levels) {
    const url = new URL(location.href);
    if (url.hash || url.search) {
      url.hash = "";
      url.search = "";
      levels--;
    }
    let path = url.pathname.replace(/\/+$/, "");
    for (let i = 0; i < levels && path; i++) path = path.slice(0, path.lastIndexOf("/"));
    url.pathname = path || "/";
    if (url.href !== location.href) location.href = url.href;
  }

  // ---------------------------------------------------------------------
  // ? — keys-panel.js's panel over the page, opened on the page-navigation
  // keys (h inside it switches to any other set). Saving goes through
  // chrome.storage, whose onChanged listener above updates `bindings` for
  // this tab and every other one. Moving uses the page bindings themselves
  // (so a remapped j/k/gg/G/d/u moves the cursor, sequences included);
  // the panel key closes it. Owns the keyboard until closed, via
  // handleModalKey().

  let panel = null;
  let panelPending = [];

  // Shared by the ? panel and the element browser (e): a keydown run
  // through the page keymap — so a remapped j/k/gg/G/d/u moves the
  // cursor, sequences included — plus Ctrl+d / Ctrl+u, which move half a
  // screen of rows in tabs and bookmarks mode and so do here too, whatever
  // the page keymap says (half-page scrolling on the page itself is d/u).
  function resolveListMove(event) {
    const token = km.tokenFromEvent(event);
    const seq = [...panelPending, token];
    const match = lookup(seq);
    if (match === "prefix") {
      panelPending = seq;
      return { pending: true };
    }
    panelPending = [];
    const moves = { scrollDown: 1, scrollUp: -1, scrollHalfDown: 10, scrollHalfUp: -10 };
    if (match in moves) return { delta: moves[match] };
    if (match === "scrollToTop") return { to: "top" };
    if (match === "scrollToBottom") return { to: "bottom" };
    if (match === "keymapPanel") return { close: true };
    if (token === "Ctrl+D") return { delta: 10 };
    if (token === "Ctrl+U") return { delta: -10 };
    if (token === "Ctrl+F") return { delta: 20 };
    if (token === "Ctrl+B") return { delta: -20 };
    return null;
  }

  function openKeymapPanel(mode = "page") {
    const panels = globalThis.VimscopeKeysPanel;
    if (panel || !panels) return;
    panelPending = [];
    panel = panels.open({
      parent: document.documentElement,
      fixed: true,
      mode,
      onClose: () => {
        panel = null;
      },
      resolveMove: resolveListMove
    });
  }

  // e — page-elements.js's list of every link, button and video on the
  // page. Owns the keyboard until closed, like the panel.
  let elementBrowser = null;

  // filter: "all" | "link" | "media" | "button" | "input"; locked: the
  // list stays on that one kind (browseLinks & co.) instead of Tab
  // cycling (e). source: a site mode's own items instead (site-modes.js).
  function openElementBrowser(filter = "all", locked = false, source = null) {
    const browser = globalThis.VimscopePageElements;
    if (!browser || (elementBrowser && !source)) return null;
    panelPending = [];
    hideHud();
    const handle = browser.open({
      source,
      filter,
      locked,
      walkElements,
      isVisibleBox,
      simulateClick,
      openMediaMenu: (el) => openMediaMenu(el),
      bookmarkElement,
      markElement,
      sectionElement: (el) => sectionElement(el),
      sectionBinding: () => bindingOf("addPageSection"),
      copyText: (text) => copyText(text, "Copied"),
      send,
      download: (urls) => startDownloads(urls),
      fuzzyScore: (q, h) => {
        const fuzzy = globalThis.VimscopePicker?.fuzzyScore;
        if (fuzzy) return fuzzy(q, h);
        return h.toLowerCase().includes(q.toLowerCase()) ? 1 : null;
      },
      resolveMove: (event) => {
        const result = resolveListMove(event);
        // The ? key is the panel's own close key; here it's just a key.
        return result && result.close ? null : result;
      },
      onClose: () => {
        if (!source) elementBrowser = null;
        source?.onClose();
      }
    });
    if (!source) elementBrowser = handle;
    return handle;
  }

  // A site mode (site-modes.js) — its key, on one of its sites. Owns the
  // keyboard until Esc, like the element browser.
  let siteMode = null;

  // g m / s on a video in the e list: media-menu.js's lf-style settings.
  let mediaMenu = null;
  function openMediaMenu(target = null) {
    const MM = globalThis.VimscopeMediaMenu;
    if (!MM || mediaMenu) return;
    panelPending = [];
    hideHud();
    mediaMenu = MM.open({
      target,
      simulateClick,
      send,
      notify: (text) => showHud(text),
      labelOf: (el) => globalThis.VimscopePageElements?.labelOf(el, "button") || "",
      onClose: () => {
        mediaMenu = null;
      }
    });
  }

  // index: a saved mode, or a mode object (walkInputs' built-in one).
  function startSiteMode(index) {
    const mode = typeof index === "object" ? index : siteModes[index];
    if (!SM || !mode || siteMode) return;
    panelPending = [];
    hideHud();
    siteMode = SM.start(mode, {
      tokenFromEvent: km.tokenFromEvent,
      resolveMove: (event) => {
        const result = resolveListMove(event);
        return result && result.close ? null : result;
      },
      simulateClick,
      copyText: (text) => copyText(text, "Copied"),
      send,
      runCommandLine,
      openList: (source) => openElementBrowser("all", true, source),
      notify: (text) => showHud(text),
      startVisual: (root, kind, onExit) => startTextCursor(root, kind, onExit),
      saveMode:
        typeof index === "number"
          ? async (patch) => {
              const list = await SM.load();
              if (!list[index] || list[index].name !== mode.name) return;
              Object.assign(list[index], patch);
              await chrome.storage.local.set({ [SM.STORAGE_KEY]: list });
            }
          : null,
      onClose: () => {
        siteMode = null;
        textCursor?.close();
      }
    });
  }

  // ---------------------------------------------------------------------
  // Tabs, clipboard and the vomnibar — the work happens in background.js
  // (tab APIs, the offscreen clipboard read) and vomnibar.js.

  function send(message) {
    return chrome.runtime.sendMessage(message).catch(() => null);
  }

  // Ctrl+O / Ctrl+I: the tabs you've been on, as o / O in tabs mode.
  async function tabHistory(dir, count) {
    const r = await send({ type: "vimscope:tab_history", dir, count });
    if (r && !r.ok) showHud(dir < 0 ? "No earlier tab" : "No later tab");
  }

  // p/P: a URL opens as-is, anything else is searched for — the same rule
  // as tabs mode's insert field (picker.js's parseInsertInput()).
  async function openClipboard(newTab) {
    const response = await send({ type: "vimscope:read_clipboard" });
    const text = (response?.text || "").trim();
    if (!text) {
      showHud("Clipboard is empty");
      return;
    }
    const parse = globalThis.VimscopePicker?.parseInsertInput;
    const r = await send({ type: "vimscope:open_url", url: parse ? parse(text) : text, newTab });
    // Refused (background.js's typedUrlOk(): a data: address, say, that a
    // page put on the clipboard): says why.
    if (r && r.error) showHud(r.error);
  }

  async function toggleMute() {
    const response = await send({ type: "vimscope:toggle_mute" });
    if (response?.ok) showHud(response.muted ? "Tab muted" : "Tab unmuted");
  }

  // ZZ / ZX / Ctrl+B (and the unbound "this window" action) — the same
  // vimscope:bookmark_session tabs mode's b / Ctrl+B / ZZ / ZX send, with the
  // same timestamp folder name and the same "ask for the name first"
  // setting (options.html), asked here in the find bar.
  const SESSION_BOOKMARK_ASK_NAME_KEY = "vimscopeSessionBookmarkAskName";

  function sessionFolderName(kind) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `${kind === "all" ? "All windows" : "Tabs"} ${stamp}`;
  }

  async function startSessionBookmark(kind) {
    const name = sessionFolderName(kind);
    const result = await chrome.storage.local.get(SESSION_BOOKMARK_ASK_NAME_KEY);
    if (!result[SESSION_BOOKMARK_ASK_NAME_KEY]) return saveSession(kind, name);
    startPrompt(kind === "restart" ? "folder (then start fresh):" : kind === "close" ? "folder (then close):" : "folder:", name, (typed) => saveSession(kind, typed));
  }

  async function saveSession(kind, folderName) {
    showHud(kind === "restart" ? "Bookmarking, then starting fresh…" : kind === "close" ? "Bookmarking, then closing…" : "Bookmarking…", true);
    const response = await send({
      type: "vimscope:bookmark_session",
      scope: kind === "all" ? "all" : "window",
      folderName,
      restart: kind === "restart",
      close: kind === "close"
    });
    // After a restart this tab is gone along with its window.
    if (!response || !response.ok) showHud("Bookmarking failed");
    else if (!response.count) showHud("Nothing to bookmark (only blank tabs)");
    else
      showHud(
        `Bookmarked ${response.count} tab${response.count === 1 ? "" : "s"}${response.windows > 1 ? ` from ${response.windows} windows` : ""} into "${response.folderTitle}" in ${response.locationName}`
      );
  }

  async function pauseOtherMedia() {
    const response = await send({ type: "vimscope:pause_other_media" });
    if (!response?.ok) return;
    showHud(
      response.action === "pause"
        ? `Paused ${response.count} other tab${response.count === 1 ? "" : "s"} · ${bindingOf("pauseOtherMedia")} again resumes`
        : response.action === "play"
          ? `Resumed ${response.count} tab${response.count === 1 ? "" : "s"}`
          : "Nothing to pause or resume in other tabs"
    );
  }

  function vomnibar(options) {
    globalThis.VimscopeVomnibar?.open(options);
  }

  // ---------------------------------------------------------------------
  // Find mode (s): a bar at the bottom; matches highlight live as you type
  // (CSS Custom Highlight API, so the page's DOM is never touched), Enter
  // keeps them and selects the current one, Escape drops them. n/N then
  // step through the matches, wrapping. Smartcase: an uppercase letter in
  // the query makes it case-sensitive. Matches within a single text node,
  // visible elements only; Escape in normal mode clears the highlights.

  const FIND_ALL = "vimscope-find";
  const FIND_CURRENT = "vimscope-find-current";
  const MAX_FIND_MATCHES = 2000;
  let findHost = null;
  let findInput = null;
  let findCount = null;
  let findBarOpen = false;
  let findPrefix = null;
  // Set while the bar is borrowed as a one-line prompt (ZZ / Ctrl+B's
  // folder name) instead of finding: Enter hands it the text.
  let promptSubmit = null;
  // The : line's completion dropdown (custom-commands.js), made on first
  // use; only active while the bar is the : line.
  let commandCompleter = null;
  let promptIsCommandLine = false;
  let promptAllowEmpty = false;
  let findShadow = null;

  // What you type in the bar stays out of the page's reach, as with
  // Vimium's bar: its shadow root is closed (the page can't read the
  // field), keydown/keyup/keypress are held back by global-hotkeys.js, and
  // the field's own events (input, paste, composition…) bubble out of a
  // shadow root to the page — so on the way down, at window (listened to
  // here at document_start, ahead of any page listener there), they're
  // stopped, and an input/change goes on to the field alone, as a copy
  // that doesn't leave the shadow root (composed: false) — for the bar's
  // own listeners and the : line's dropdown.
  const FIND_FIELD_EVENTS = ["beforeinput", "input", "textInput", "change", "select", "selectionchange",
    "compositionstart", "compositionupdate", "compositionend", "paste", "copy", "cut"];
  for (const type of FIND_FIELD_EVENTS) {
    window.addEventListener(
      type,
      (event) => {
        if (!findHost || !event.isTrusted) return;
        // selectionchange comes from document, not the field: while the
        // field has focus it would only tell the page how many keys went in.
        const fromBar = event.target === findHost || (type === "selectionchange" && findBarOpen && document.activeElement === findHost);
        if (!fromBar) return;
        event.stopImmediatePropagation();
        if (type === "input" || type === "change") {
          const copy =
            type === "input"
              ? new InputEvent("input", { bubbles: true, composed: false, data: event.data, inputType: event.inputType, isComposing: event.isComposing })
              : new Event("change", { bubbles: true, composed: false });
          findInput.dispatchEvent(copy);
        }
      },
      true
    );
  }
  let find = null; // { query, ranges, index }

  function highlightsSupported() {
    return typeof Highlight !== "undefined" && globalThis.CSS && CSS.highlights;
  }

  function ensureFindStyle() {
    if (document.getElementById("vimscope-find-style")) return;
    const style = document.createElement("style");
    style.id = "vimscope-find-style";
    style.textContent = `
      ::highlight(${FIND_ALL}) { background-color: #f9e2af; color: #1e1e2e; }
      ::highlight(${FIND_CURRENT}) { background-color: #fab387; color: #1e1e2e; }
    `;
    (document.head || document.documentElement).append(style);
  }

  function ensureFindBar() {
    if (findHost && findHost.isConnected) return;
    findHost = document.createElement("div");
    findHost.style.all = "initial";
    findHost.style.position = "fixed";
    findHost.style.left = "12px";
    findHost.style.bottom = "12px";
    findHost.style.zIndex = "2147483647";
    const shadow = findHost.attachShadow({ mode: "closed" });
    findShadow = shadow;
    const style = document.createElement("style");
    style.textContent = `
      .bar {
        display: flex; align-items: center; gap: 6px; padding: 4px 10px;
        font: 13px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cdd6f4;
        background: #1e1e2e; border: 1px solid #45475a; border-radius: 4px;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      }
      .prefix { color: #cba6f7; }
      input { font: inherit; color: inherit; background: transparent; border: none; outline: none; width: 22em; }
      .count { opacity: 0.6; font-size: 0.9em; min-width: 4em; text-align: right; }
    `;
    const bar = document.createElement("div");
    bar.className = "bar";
    const prefix = document.createElement("span");
    prefix.className = "prefix";
    prefix.textContent = "find:";
    findPrefix = prefix;
    findInput = document.createElement("input");
    findInput.spellcheck = false;
    findInput.autocomplete = "off";
    findInput.addEventListener("input", () => {
      if (!promptSubmit) scheduleFind();
    });
    findCount = document.createElement("span");
    findCount.className = "count";
    bar.append(prefix, findInput, findCount);
    shadow.append(style, bar);
    document.documentElement.append(findHost);
  }

  // The page's text, indexed once per find (s) and reused for every
  // keystroke. One walk skips script/style subtrees whole; a
  // MutationObserver marks the index stale (rebuilt at most once a second;
  // removed nodes are skipped meanwhile); narrowing — a query that extends
  // the last one only searches the blocks that matched it — and visibility
  // cached per element.
  //
  // What Ctrl+F finds, this finds too (it used to search one text node at a
  // time, outside web components, and skip anything collapsed):
  // - Text is searched per block, so a word split by formatting
  //   (app<b>le</b>) matches. Runs of whitespace count as one space, so a
  //   line break in the page's source doesn't stop "apple pie".
  // - Open shadow roots (web components: Reddit, YouTube…) are walked
  //   where they sit, and watched for changes. Vimscope's own UI is not.
  // - Text in a closed <details> or hidden="until-found" counts, and is
  //   revealed when you land on it, as Ctrl+F does.
  // Still out of reach: iframes, and closed shadow roots.
  const FIND_SKIP = new Set(["script", "style", "noscript", "template", "textarea"]);
  // Tags that don't start a new block. Anything else (custom elements
  // included) does, so a match never runs from one block into the next.
  const FIND_INLINE = new Set([
    "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd",
    "label", "mark", "nobr", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "tt", "u", "var"
  ]);
  let findIndex = null; // { blocks, dirty, builtAt, visible, last }
  let findObserver = null;

  function isOwnFindHost(el) {
    return el === findHost || el === hudHost || el === hintHost || el.hasAttribute("data-vimscope-ui") || el.id.startsWith("vimscope-");
  }

  function buildFindIndex() {
    const blocks = [];
    const roots = [];
    const blockOf = new Map(); // element → the block element it sits in
    const blockElement = (el) => {
      let found = blockOf.get(el);
      if (found === undefined) {
        found = !el || !FIND_INLINE.has(el.localName) ? el : blockElement(el.parentElement);
        blockOf.set(el, found);
      }
      return found;
    };
    let current = null; // { key, nodes }
    const end = () => {
      if (current) blocks.push({ nodes: current.nodes, datas: null, text: null, lower: null });
      current = null;
    };
    const walk = (root) => {
      roots.push(root);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeType === 1) {
            if (FIND_SKIP.has(node.localName) || isOwnFindHost(node)) return NodeFilter.FILTER_REJECT;
            return node.shadowRoot || node.localName === "br" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          return node.data.length && /\S/.test(node.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
      });
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === 1) {
          end();
          if (node.shadowRoot) walk(node.shadowRoot);
          end();
          continue;
        }
        const key = node.parentElement ? blockElement(node.parentElement) : node.parentNode;
        if (!current || current.key !== key) {
          end();
          current = { key, nodes: [] };
        }
        current.nodes.push(node);
      }
      end();
    };
    walk(document.body || document.documentElement);
    findIndex = { blocks, dirty: false, builtAt: performance.now(), visible: new Map(), last: null };
    if (!findObserver) {
      findObserver = new MutationObserver(() => {
        if (findIndex) findIndex.dirty = true;
      });
    }
    findObserver.disconnect();
    for (const root of roots) findObserver.observe(root, { childList: true, subtree: true, characterData: true });
  }

  function dropFindIndex() {
    findObserver?.disconnect();
    findIndex = null;
  }

  // Any whitespace other than single spaces: only then is there folding to do.
  const FOLDABLE = /[\t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]| {2}/;
  // A block's text, whitespace runs folded to one space. Rebuilt only if
  // one of its nodes changed since last time.
  function blockText(block, caseSensitive) {
    const nodes = block.nodes;
    let stale = !block.datas;
    // Text only changes with a mutation, which marks the index dirty.
    if (!stale && findIndex.dirty) for (let i = 0; i < nodes.length; i++) if (nodes[i].data !== block.datas[i]) { stale = true; break; }
    if (stale) {
      block.datas = nodes.length === 1 ? [nodes[0].data] : nodes.map((n) => n.data);
      const joined = nodes.length === 1 ? block.datas[0] : block.datas.join("");
      block.text = FOLDABLE.test(joined) ? joined.replace(/\s+/g, " ") : joined;
      block.lower = null;
    }
    if (caseSensitive) return block.text;
    if (block.lower === null) block.lower = block.text.toLowerCase();
    return block.lower;
  }

  // Where each folded character came from: [node index, offset] pairs,
  // built only for blocks that match. null when nothing was folded or
  // joined (most blocks): a character's offset is then its index.
  const isSpace = (c) =>
    c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
  function blockMap(block) {
    if (block.mapFor === block.text) return block.map;
    block.mapFor = block.text;
    if (block.nodes.length === 1 && block.text.length === block.datas[0].length) return (block.map = null);
    const nodeAt = new Uint32Array(block.text.length);
    const offsetAt = new Uint32Array(block.text.length);
    let k = 0;
    let space = false;
    block.datas.forEach((data, n) => {
      for (let o = 0; o < data.length; o++) {
        const ws = isSpace(data.charCodeAt(o));
        if (ws && space) continue;
        space = ws;
        nodeAt[k] = n;
        offsetAt[k++] = o;
      }
    });
    return (block.map = { nodeAt, offsetAt });
  }

  // Text the page shows, or would show once a closed <details> or a
  // hidden="until-found" around it opens (as Ctrl+F reveals them). The
  // value is true, false, or the outermost element to open.
  function findShown(el) {
    const visible = findIndex.visible;
    let shown = visible.get(el);
    if (shown !== undefined) return shown;
    shown = el.checkVisibility ? el.checkVisibility() : !!el.getClientRects().length;
    if (!shown) {
      let outer = null;
      for (let n = el, child = null; n; child = n, n = n.parentElement || n.getRootNode().host || null) {
        if (n.localName === "details" && !n.open && !(child && child.localName === "summary" && child.parentElement === n)) outer = n;
        else if (n.getAttribute?.("hidden") === "until-found") outer = n;
      }
      const anchor = outer && (outer.localName === "details" ? outer : outer.parentElement);
      if (anchor && (anchor.checkVisibility ? anchor.checkVisibility() : anchor.getClientRects().length)) shown = outer;
    }
    visible.set(el, shown);
    return shown;
  }

  // Ranges inside something collapsed → what to open, and what to measure
  // until then.
  const findHidden = new WeakMap();

  function collectFindRanges(query) {
    if (!findIndex || (findIndex.dirty && performance.now() - findIndex.builtAt > 1000)) buildFindIndex();
    const caseSensitive = /[A-Z]/.test(query);
    const folded = query.replace(/\s+/g, " ");
    const needle = caseSensitive ? folded : folded.toLowerCase();
    const last = findIndex.last;
    // Narrow: every block holding "abc" also held "ab".
    const pool =
      last && last.caseSensitive === caseSensitive && needle.startsWith(last.needle) && last.builtAt === findIndex.builtAt
        ? last.hits
        : findIndex.blocks;
    const hits = [];
    const ranges = [];
    for (const block of pool) {
      if (!block.nodes[0].isConnected) continue;
      const text = blockText(block, caseSensitive);
      let i = text.indexOf(needle);
      if (i < 0) continue;
      hits.push(block);
      if (ranges.length >= MAX_FIND_MATCHES) continue;
      const map = blockMap(block);
      while (i >= 0 && ranges.length < MAX_FIND_MATCHES) {
        const j = i + needle.length - 1;
        const startNode = block.nodes[map ? map.nodeAt[i] : 0];
        const endNode = block.nodes[map ? map.nodeAt[j] : 0];
        const startOffset = map ? map.offsetAt[i] : i;
        const endOffset = (map ? map.offsetAt[j] : j) + 1;
        i = text.indexOf(needle, i + needle.length);
        const el = startNode.parentElement || startNode.parentNode.host;
        const shown = el && findShown(el);
        if (!shown) continue;
        const range = document.createRange();
        try {
          range.setStart(startNode, startOffset);
          range.setEnd(endNode, endOffset);
        } catch {
          continue; // the node changed under us; the next rebuild has it
        }
        if (shown !== true) findHidden.set(range, shown);
        ranges.push(range);
      }
    }
    findIndex.last = { needle, caseSensitive, hits, builtAt: findIndex.builtAt };
    return ranges;
  }

  // Where a match is on screen; a collapsed one is measured by what it's
  // folded into.
  function findRect(range) {
    const outer = findHidden.get(range);
    if (!outer) return range.getBoundingClientRect();
    return (outer.localName === "details" ? outer : outer.parentElement || outer).getBoundingClientRect();
  }

  // Open whatever a match is folded into, as Ctrl+F does: closed
  // <details> are opened, hidden="until-found" gets its beforematch event
  // and loses the attribute.
  function revealFindRange(range) {
    if (!findHidden.has(range)) return;
    findHidden.delete(range);
    const start = range.startContainer;
    for (let n = start.parentElement || start.parentNode?.host; n; n = n.parentElement || n.getRootNode().host || null) {
      if (n.getAttribute?.("hidden") === "until-found") {
        n.dispatchEvent(new Event("beforematch", { bubbles: true }));
        n.removeAttribute("hidden");
      }
    }
    for (let n = start.parentElement || start.parentNode?.host, child = null; n; child = n, n = n.parentElement || n.getRootNode().host || null) {
      if (n.localName === "details" && !n.open && !(child && child.localName === "summary" && child.parentElement === n)) n.open = true;
    }
    findIndex?.visible.clear();
  }

  // The first match whose bottom is below the top of the viewport —
  // matches are in document order, so a binary search mostly works and
  // reads a handful of rects instead of one per match above the fold.
  function firstMatchInView(ranges) {
    let lo = 0;
    let hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (findRect(ranges[mid]).bottom > 0) hi = mid;
      else lo = mid + 1;
    }
    return lo < ranges.length ? lo : 0;
  }

  // Backwards: the last match whose top is above the bottom of the viewport.
  function lastMatchInView(ranges) {
    let lo = 0;
    let hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (findRect(ranges[mid]).top < innerHeight) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? lo - 1 : Math.max(0, ranges.length - 1);
  }

  function paintFind() {
    if (findCount) findCount.textContent = find && find.ranges.length ? `${find.index + 1}/${find.ranges.length}` : find && find.query ? "0/0" : "";
    if (!highlightsSupported()) return;
    if (!find || !find.ranges.length) {
      CSS.highlights.delete(FIND_ALL);
      CSS.highlights.delete(FIND_CURRENT);
      return;
    }
    ensureFindStyle();
    CSS.highlights.set(FIND_ALL, new Highlight(...find.ranges));
    CSS.highlights.set(FIND_CURRENT, new Highlight(find.ranges[find.index]));
  }

  function scrollToRange(range) {
    revealFindRange(range);
    const rect = range.getBoundingClientRect();
    if (rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth) return;
    const start = range.startContainer;
    (start.parentElement || start.parentNode?.host)?.scrollIntoView({ block: "center", inline: "nearest" });
  }

  // Typing never waits on a search: runs are coalesced to one per frame,
  // and one- or two-character queries (which match nearly everything)
  // wait a beat in case more is coming, as the browser's own Ctrl+F does.
  let findTimer = 0;
  function scheduleFind() {
    clearTimeout(findTimer);
    const query = findInput.value;
    const delay = query.length === 1 ? 140 : query.length === 2 ? 70 : 0;
    findTimer = setTimeout(() => {
      findTimer = 0;
      if (findBarOpen && !promptSubmit) runFind(findInput.value);
    }, delay);
  }

  // Run any search still waiting (Enter right after typing).
  function flushFind() {
    if (!findTimer) return;
    clearTimeout(findTimer);
    findTimer = 0;
    runFind(findInput.value);
  }

  // Live, while typing: start from the first match at or below the top of
  // the viewport, so the page doesn't jump back to the top.
  function runFind(query) {
    if (!query) {
      find = { query: "", ranges: [], index: 0, backward: findBackward };
      paintFind();
      return;
    }
    const ranges = collectFindRanges(query);
    const index = findBackward ? lastMatchInView(ranges) : firstMatchInView(ranges);
    find = { query, ranges, index, backward: findBackward };
    paintFind();
    if (ranges.length) scrollToRange(ranges[index]);
  }

  function selectFindMatch() {
    const range = find && find.ranges[find.index];
    if (!range) return;
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range.cloneRange());
  }

  // backward (\): from the bottom of what's on screen, up. n then goes on
  // up and N down, as vim's ? search.
  let findBackward = false;
  function startFind(backward = false) {
    ensureFindBar();
    promptSubmit = null;
    findBackward = backward;
    findPrefix.textContent = backward ? "find back:" : "find:";
    findHost.style.display = "block";
    findBarOpen = true;
    findInput.value = "";
    findCount.textContent = "";
    findInput.focus();
    // Index the text once the bar is up, while you start typing.
    dropFindIndex();
    const build = () => {
      if (findBarOpen && !promptSubmit && !findIndex) buildFindIndex();
    };
    if (globalThis.requestIdleCallback) requestIdleCallback(build, { timeout: 120 });
    else setTimeout(build, 30);
  }

  // allowEmpty: Enter on an empty line still submits ("" — a timestamp
  // with no label); otherwise an empty line counts as cancelling.
  function startPrompt(label, value, onSubmit, isCommandLine = false, allowEmpty = false) {
    ensureFindBar();
    promptSubmit = onSubmit;
    promptAllowEmpty = allowEmpty;
    promptIsCommandLine = isCommandLine;
    commandCompleter?.hide();
    findPrefix.textContent = label;
    findHost.style.display = "block";
    findBarOpen = true;
    findInput.value = value;
    findCount.textContent = isCommandLine ? "Tab completes · ↑↓ history · Enter runs" : "Enter saves · Esc cancels";
    findInput.focus();
    findInput.select();
    if (isCommandLine) {
      if (!commandCompleter && CC) {
        commandCompleter = CC.createCompleter({
          input: findInput,
          anchor: findInput.closest(".bar"),
          below: false,
          getCommands: () => customCommands,
          isActive: () => promptIsCommandLine && findBarOpen
        });
      }
      commandCompleter?.update();
    }
  }

  // : — runs a custom command, or steps typed in directly
  // (`:close-others; new-tab 2`), in background.js.
  function startCommandLine() {
    if (!CC) return;
    startPrompt(":", "", (line) => runCommandLine(line), true);
  }

  async function runCommandLine(line, confirmed = false) {
    const response = await send({ type: "vimscope:run_custom_command", line, confirmed });
    if (!response) return; // this tab closed along the way
    if (response.needsConfirm) {
      // reload-all & co.: say what it'd do, and only run on a yes.
      startPrompt(`⚠ ${response.warning} Go ahead? y/n:`, "", (answer) => {
        if (/^y(es)?$/i.test(answer)) runCommandLine(line, true);
        else showHud("Cancelled");
      });
      return;
    }
    if (!response.ok) showHud(response.error ? "Command failed — " + response.error : "Command failed");
    else if (response.note) showHud(response.note);
  }

  function closeFindBar(keep) {
    if (!promptSubmit && keep) flushFind();
    clearTimeout(findTimer);
    findTimer = 0;
    dropFindIndex();
    commandCompleter?.hide();
    promptIsCommandLine = false;
    findBarOpen = false;
    findHost.style.display = "none";
    findInput.blur();
    if (promptSubmit) {
      const submit = promptSubmit;
      promptSubmit = null;
      const text = findInput.value.trim();
      if (keep && (text || promptAllowEmpty)) submit(text);
      return;
    }
    if (keep && find && find.ranges.length) {
      selectFindMatch();
      // On a link, focus it too, so Enter follows it (as in Vimium).
      const link = find.ranges[find.index].startContainer.parentElement?.closest("a[href]");
      if (link) link.focus({ preventScroll: true });
    } else {
      clearFind();
    }
  }

  function clearFind() {
    find = null;
    paintFind();
  }

  function stepFind(direction, n) {
    if (!find || !find.query) {
      showHud(`No find query — press ${bindingOf("find")} to find`);
      return;
    }
    if (find.backward) direction = -direction;
    // The page changed underneath (matches removed or re-rendered): look
    // again before stepping.
    if (!find.ranges.length || find.ranges.some((r) => !r.startContainer.isConnected)) {
      find.ranges = collectFindRanges(find.query);
      find.index = 0;
      if (!findBarOpen) dropFindIndex();
    }
    const total = find.ranges.length;
    if (!total) {
      paintFind();
      showHud(`No matches for "${find.query}"`);
      return;
    }
    find.index = (((find.index + direction * n) % total) + total) % total;
    paintFind();
    scrollToRange(find.ranges[find.index]);
    selectFindMatch();
    showHud(`${find.index + 1}/${total}: ${find.query}`);
  }

  // Keys while the find bar is open: typing goes to the field (only
  // propagation is stopped), Enter keeps the matches, Escape drops them.
  function handleFindBarKey(event) {
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    if (promptIsCommandLine && commandCompleter?.handleKey(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      closeFindBar(event.key === "Enter");
    } else if (findShadow.activeElement !== findInput) {
      findInput.focus();
    }
  }

  // ---------------------------------------------------------------------
  // Visual mode (v, V): extends the page's own text selection with
  // Selection.modify() — h/l character, j/k line, w/b/e word, 0/$ line
  // start/end, gg/G document start/end, counts work (3w), o swaps ends,
  // y copies and leaves, v/V switch between character and line mode (or
  // leave, pressed in their own mode), Escape leaves. Starts from the
  // current selection (e.g. a find match), else the first character of
  // visible text.

  let visual = null; // { line, count, pendingG }

  function firstVisibleTextRange() {
    const root = document.body || document.documentElement;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.data.search(/\S/);
      if (offset < 0) continue;
      const parent = node.parentElement;
      if (!parent || parent.closest("script, style, noscript, template")) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      const rect = range.getBoundingClientRect();
      if (rect.height && rect.bottom > 0 && rect.top < innerHeight) return range;
    }
    return null;
  }

  function selectionIsForward(selection) {
    if (selection.anchorNode === selection.focusNode) return selection.anchorOffset <= selection.focusOffset;
    return !!(selection.anchorNode.compareDocumentPosition(selection.focusNode) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  // Line mode: anchor at the start of its line, focus at the end of its
  // (or the other way round when selecting upward).
  function expandToLines() {
    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    const forward = selectionIsForward(selection);
    const { focusNode, focusOffset } = selection;
    selection.collapse(selection.anchorNode, selection.anchorOffset);
    selection.modify("move", forward ? "backward" : "forward", "lineboundary");
    const anchor = [selection.focusNode, selection.focusOffset];
    selection.collapse(focusNode, focusOffset);
    selection.modify("move", forward ? "forward" : "backward", "lineboundary");
    selection.setBaseAndExtent(anchor[0], anchor[1], selection.focusNode, selection.focusOffset);
  }

  // The cursor line (the selection's focus end), kept scrolloff lines from
  // the window's edges — 999 keeps it in the middle.
  function scrollSelectionFocusIntoView() {
    const selection = window.getSelection();
    if (!selection.focusNode) return;
    const range = document.createRange();
    range.setStart(selection.focusNode, selection.focusOffset);
    let rect = range.getBoundingClientRect();
    const el = selection.focusNode.nodeType === Node.TEXT_NODE ? selection.focusNode.parentElement : selection.focusNode;
    if (!rect.height && el) {
      const rects = range.getClientRects();
      rect = rects.length ? rects[0] : el.getBoundingClientRect();
    }
    if (!scrolloff) {
      if (rect.top < 0 || rect.bottom > innerHeight) el?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const lineH = rect.height || parseFloat(el ? getComputedStyle(el).lineHeight : "") || 20;
    const margin = Math.min(scrolloff * lineH, (innerHeight - lineH) / 2);
    let by = 0;
    if (rect.top < margin) by = rect.top - margin;
    else if (rect.bottom > innerHeight - margin) by = rect.bottom - (innerHeight - margin);
    if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: "instant" });
    // Inside a scrolling box the window can't bring it: let the box do it.
    const after = range.getBoundingClientRect();
    if (after.height && (after.top < 0 || after.bottom > innerHeight)) {
      el?.scrollIntoView({ block: scrolloff >= 999 ? "center" : "nearest", inline: "nearest" });
    }
  }

  function visualHud() {
    showHud(visual.line ? "-- VISUAL LINE -- (y copies, Esc leaves)" : "-- VISUAL -- (y copies, Esc leaves)", true);
  }

  function startVisual(line) {
    const selection = window.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) {
      const range = firstVisibleTextRange();
      if (!range) {
        showHud("No text on screen to select");
        return;
      }
      selection.removeAllRanges();
      selection.addRange(range);
    }
    visual = { line, count: "", pendingG: false };
    if (line) expandToLines();
    visualHud();
  }

  // A site mode's v / V: text-cursor.js's visual mode inside one item.
  let textCursor = null;
  function startTextCursor(root, kind, onExit) {
    const TC = globalThis.VimscopeTextCursor;
    if (!TC) return false;
    textCursor = TC.start({
      root,
      mode: kind,
      scrolloff: () => scrolloff,
      lineNumbers: () => lineNumbers,
      findAcrossLines: () => findAcrossLines,
      relativeColor: () => relativeColor,
      copyText: (text) => copyText(text, `Copied ${text.length} character${text.length === 1 ? "" : "s"}`),
      hud: (text) => showHud(text, true),
      onExit: () => {
        textCursor = null;
        hideHud();
        onExit?.();
      }
    });
    if (!textCursor) {
      showHud("No text in it to select");
      return false;
    }
    return true;
  }

  function exitVisual(collapse = true) {
    visual = null;
    if (collapse) {
      const selection = window.getSelection();
      if (selection.focusNode) selection.collapse(selection.focusNode, selection.focusOffset);
    }
    hideHud();
  }

  const VISUAL_MOVES = {
    h: ["backward", "character"],
    l: ["forward", "character"],
    j: ["forward", "line"],
    k: ["backward", "line"],
    w: ["forward", "word"],
    e: ["forward", "word"],
    b: ["backward", "word"],
    0: ["backward", "lineboundary"],
    $: ["forward", "lineboundary"],
    G: ["forward", "documentboundary"]
  };

  function handleVisualKey(event) {
    if (MODIFIER_KEYS.has(event.key)) return;
    const selection = window.getSelection();
    const k = event.key;
    if (k === "Escape") return exitVisual();
    if (/^[0-9]$/.test(k) && (visual.count || k !== "0")) {
      visual.count += k;
      return;
    }
    const n = visual.count ? Math.min(parseInt(visual.count, 10), 999) : 1;
    visual.count = "";
    if (visual.pendingG) {
      visual.pendingG = false;
      if (k === "g") selection.modify("extend", "backward", "documentboundary");
    } else if (k === "g") {
      visual.pendingG = true;
      return;
    } else if (k in VISUAL_MOVES && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const [direction, granularity] = VISUAL_MOVES[k];
      for (let i = 0; i < n; i++) selection.modify("extend", direction, granularity);
    } else if (k === "o") {
      selection.setBaseAndExtent(selection.focusNode, selection.focusOffset, selection.anchorNode, selection.anchorOffset);
    } else if (k === "y") {
      const text = selection.toString();
      exitVisual();
      if (text) copyText(text, `Copied ${text.length} character${text.length === 1 ? "" : "s"}`);
      return;
    } else if (k === "S" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // A page section from the selection: its first words to its last.
      const PS = globalThis.VimscopePageSections;
      const got = PS && PS.selectionAnchors(selection);
      exitVisual();
      if (!got) return showHud("Select some text first, then S makes it a page section");
      pendingPageSection = null;
      return promptPageSection(got.a, got.b);
    } else if (k === "v" || k === "V") {
      const line = k === "V";
      if (visual.line === line) return exitVisual();
      visual.line = line;
      visualHud();
    } else {
      return;
    }
    if (visual.line) expandToLines();
    scrollSelectionFocusIntoView();
  }

  const ACTION_HANDLERS = {
    scrollDown: (n, e) => scrollByAmount("y", () => scrollStep * n, e),
    scrollUp: (n, e) => scrollByAmount("y", () => -scrollStep * n, e),
    scrollLeft: (n, e) => scrollByAmount("x", () => -scrollStep * n, e),
    scrollRight: (n, e) => scrollByAmount("x", () => scrollStep * n, e),
    scrollHalfDown: (n, e) => scrollByAmount("y", (t) => Math.round(viewportSize(t, "y") / 2) * n, e),
    scrollHalfUp: (n, e) => scrollByAmount("y", (t) => -Math.round(viewportSize(t, "y") / 2) * n, e),
    scrollToTop: (n, e) => scrollToEdge("y", false, e),
    scrollToBottom: (n, e) => scrollToEdge("y", true, e),
    scrollFarLeft: (n, e) => scrollToEdge("x", false, e),
    scrollFarRight: (n, e) => scrollToEdge("x", true, e),
    openSettings: () => send({ type: "vimscope:open_settings" }),
    toggleSupporterCard: () => toggleSupporterCard(),
    multiFollow: () => toggleMultiFollow(false),
    hintFollowToggle: () => toggleHintFollow(),
    multiFollowNewTab: () => toggleMultiFollow(true),
    linkHints: () => startHints(km.BUILTIN_HINT_MODES.linkHints),
    linkHintsNewTab: () => startHints(km.BUILTIN_HINT_MODES.linkHintsNewTab),
    textHints: () => startHints(km.BUILTIN_HINT_MODES.textHints),
    allHints: () => startHints(km.BUILTIN_HINT_MODES.allHints),
    copyLinkUrl: () => startHints("copy"),
    prevPage: () => followRelLink("prev"),
    nextPage: () => followRelLink("next"),
    prevTab: (n) => send({ type: "vimscope:switch_tab", offset: -n }),
    nextTab: (n) => send({ type: "vimscope:switch_tab", offset: n }),
    firstTab: () => send({ type: "vimscope:select_tab_index", index: 0 }),
    lastTab: () => send({ type: "vimscope:select_tab_index", index: -1 }),
    firstTabBare: () => send({ type: "vimscope:select_tab_index", index: 0 }),
    lastTabBare: () => send({ type: "vimscope:select_tab_index", index: -1 }),
    previousTab: () => send({ type: "vimscope:previous_tab" }),
    tabHistoryBack: (n) => tabHistory(-1, n),
    tabHistoryForward: (n) => tabHistory(1, n),
    moveTabLeft: (n) => send({ type: "vimscope:shift_tab", offset: -n }),
    moveTabRight: (n) => send({ type: "vimscope:shift_tab", offset: n }),
    newTab: () => send({ type: "vimscope:new_tab" }),
    duplicateTab: () => send({ type: "vimscope:duplicate_tab" }),
    closeTab: (n) => send({ type: "vimscope:close_current_tab", count: n }),
    restoreTab: (n) => send({ type: "vimscope:restore_tab", count: n }),
    toggleMute: () => toggleMute(),
    pauseOtherMedia: () => pauseOtherMedia(),
    searchTabs: () => vomnibar({ mode: "tabs" }),
    saveAndRestart: () => startSessionBookmark("restart"),
    saveAndClose: () => startSessionBookmark("close"),
    bookmarkAllWindows: () => startSessionBookmark("all"),
    bookmarkWindow: () => startSessionBookmark("window"),
    openUrlNewTab: () => vomnibar({ mode: "omni", newTab: true }),
    openBookmarkNewTab: () => vomnibar({ mode: "bookmarks", newTab: true }),
    searchHistory: () => vomnibar({ mode: "history", newTab: true }),
    editUrl: () => vomnibar({ mode: "omni", query: location.href }),
    editUrlNewTab: () => vomnibar({ mode: "omni", newTab: true, query: location.href }),
    openClipboard: () => openClipboard(false),
    openClipboardNewTab: () => openClipboard(true),
    find: () => startFind(),
    findBack: () => startFind(true),
    findNext: (n) => stepFind(1, n),
    findPrev: (n) => stepFind(-1, n),
    visualMode: () => startVisual(false),
    visualLineMode: () => startVisual(true),
    goBack: (n) => history.go(-n),
    goForward: (n) => history.go(n),
    reload: () => location.reload(),
    copyUrl: () => copyText(location.href, "Copied URL"),
    goUp: (n) => goUpUrl(n),
    goToRoot: () => (location.href = location.origin + "/"),
    focusInput: (n) => focusInput(n),
    insertMode: () => {
      insertMode = true;
      showHud("-- INSERT -- (Esc to leave)", true);
    },
    keymapPanel: () => openKeymapPanel("page"),
    browseElements: () => openElementBrowser(),
    browseAll: () => openElementBrowser("all", true),
    browseLinks: () => openElementBrowser("link", true),
    browseMedia: () => openElementBrowser("media", true),
    browseButtons: () => openElementBrowser("button", true),
    browseInputs: () => openElementBrowser("input", true),
    browseText: () => openElementBrowser("text", true),
    mediaMenu: () => openMediaMenu(),
    walkInputs: () => SM && startSiteMode(SM.INPUTS_MODE),
    commandLine: () => startCommandLine(),
    setMark: () => startMark("set"),
    jumpMark: () => startMark("jump"),
    listMarks: () => openMarksList(),
    addTimestamp: () => addTimestamp(),
    addSection: () => addSection(),
    videoTimestamps: () => openStampsMenu(),
    addPageSection: () => addPageSection(),
    pageSections: () => openPageSectionsMenu()
  };

  // ---------------------------------------------------------------------
  // Marks — m{key} remembers where you are, "{key} brings you back.
  //
  // A mark is the middle of the view, not its top edge: the scroll
  // position whose centre was there, so going back shows the same view
  // even after the window has been resized. It's taken from whatever j/k
  // scroll (findScrollTarget — the page, or an app's inner scroller, found
  // again by its place in the page). Per page (default), keyed by the URL
  // without its #fragment; shared (options page), one set for all pages,
  // and "a on another page goes to the tab holding a (background.js).
  // "" goes back to where you were before the last jump, as vim's ``.

  let marksScope = "page";
  let elementSearchSeconds = km.ELEMENT_SEARCH_SECONDS_DEFAULT;
  // The element search in progress (goToElementMark), so Esc / q can stop it.
  let elementSearch = null;
  let markPending = null; // "set" | "jump" — waiting for the mark's key
  let beforeJump = null; // the spot "" returns to

  function pageUrl() {
    return location.href.split("#")[0];
  }

  // Where an inner scroller sits in the page: child indices from <html>
  // down (shadow roots aren't followed — those fall back to the default).
  function elementPath(el) {
    const path = [];
    for (; el && el !== document.documentElement; el = el.parentElement) {
      if (!el.parentElement) return null;
      path.unshift([...el.parentElement.children].indexOf(el));
    }
    return path;
  }

  function elementAt(path) {
    let el = document.documentElement;
    for (const i of path || []) {
      el = el && el.children[i];
      if (!el) return null;
    }
    return el;
  }

  function markHere() {
    const root = document.scrollingElement || document.documentElement;
    const target = findScrollTarget("y");
    const inner = target !== root;
    return {
      x: target.scrollLeft + viewportSize(target, "x") / 2,
      y: target.scrollTop + viewportSize(target, "y") / 2,
      path: inner ? elementPath(target) : null
    };
  }

  // What the marks list (M) shows for a mark: how far down the page it
  // is, and a line of the text sitting at the middle of the view.
  function markDetails() {
    const root = document.scrollingElement || document.documentElement;
    const target = findScrollTarget("y");
    const range = target.scrollHeight - viewportSize(target, "y");
    const pct = range > 0 ? Math.min(1, Math.max(0, target.scrollTop / range)) : 0;
    let text = "";
    try {
      const box = target === root ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : target.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      for (const x of [cx, box.left + box.width / 4, box.left + 40]) {
        const el = document.elementFromPoint(x, cy);
        text = (el && el !== document.body && el !== document.documentElement ? el.innerText || el.textContent || "" : "")
          .replace(/\s+/g, " ")
          .trim();
        if (text) break;
      }
    } catch {}
    return { pct, text: text.slice(0, 120) };
  }

  // The spot as background.js needs it to come back here from another tab.
  function spotHere() {
    return { url: pageUrl(), title: document.title, ...markHere() };
  }

  // Scrolls back to a mark: to its element when it marks one (below),
  // otherwise to the spot.
  function goToMark(mark) {
    if (mark && mark.el) return goToElementMark(mark);
    goToSpot(mark);
  }

  // The element a mark scrolls: the page, or the inner scroller found by
  // its place in the page. That place moves when a site adds or removes
  // things above it (claude.ai's floating buttons come and go as you
  // scroll), so it only counts if what's there really scrolls; otherwise
  // it's whatever j / k scroll now.
  function markScroller(mark) {
    const root = document.scrollingElement || document.documentElement;
    if (!mark.path) return root;
    const el = elementAt(mark.path);
    if (el && el !== root && isScrollableElement(el, "y")) return el;
    return findScrollTarget("y");
  }

  // Scrolls back to a spot. A page still loading may not be long enough
  // yet, so it tries again for a few seconds until the spot is reachable,
  // but stops the moment you press a key, click or scroll: after that,
  // where the page is is up to you.
  function goToSpot(mark, alive = () => true) {
    let tries = 0;
    const inputs = userInputs;
    const attempt = () => {
      if (!alive()) return;
      if (tries && userInputs !== inputs) return;
      const target = markScroller(mark);
      const top = Math.max(0, mark.y - viewportSize(target, "y") / 2);
      const left = Math.max(0, mark.x - viewportSize(target, "x") / 2);
      target.scrollTo({ top, left, behavior: "instant" });
      const reachable = target.scrollHeight - viewportSize(target, "y") >= top - 1;
      if (!reachable && ++tries < 15) setTimeout(attempt, 300);
    };
    attempt();
  }

  // ---------------------------------------------------------------------
  // Element marks and bookmarks. In the e menu, M then a key marks the
  // element itself and b bookmarks it; the marks list's b bookmarks a mark.
  // An element is remembered by a locator (tag, id, a CSS path, its text,
  // href and aria-label, where it sat on the page) and found again by the
  // best match, so the page can change around it. A bookmark carries the
  // mark in its URL — #vimscope-at=<base64url JSON> — and opening it
  // scrolls there and outlines the element.

  const AT_KEY = "vimscope-at";
  const AT_RE = /[#&]vimscope-at=([A-Za-z0-9_-]+)/;
  let elementToMark = null; // the e menu's element, while M waits for a key

  function elText(el) {
    return (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
  }

  function elLabel(el) {
    return ((el.getAttribute && (el.getAttribute("aria-label") || el.getAttribute("title"))) || "").slice(0, 120);
  }

  // Sites like YouTube repeat the same id in every comment, so an id only
  // identifies an element when nothing else in its document has it.
  function uniqueId(el) {
    try {
      const root = el.getRootNode();
      return (root.querySelectorAll ? root.querySelectorAll("#" + CSS.escape(el.id)).length : 0) === 1;
    } catch {
      return false;
    }
  }

  // A short CSS path up to the nearest unique id (or 12 levels). Stops at
  // a shadow root; the text search below covers those.
  function cssPath(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement && parts.length < 12; n = n.parentElement) {
      if (n.id && /^[A-Za-z][\w-]*$/.test(n.id) && uniqueId(n)) {
        parts.unshift("#" + n.id);
        break;
      }
      const parent = n.parentElement;
      const tag = n.tagName.toLowerCase();
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const same = [...parent.children].filter((c) => c.tagName === n.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag);
    }
    return parts.join(" > ");
  }

  // The text around an element — for a comment's Like or avatar button,
  // the comment itself: the nearest ancestor (8 levels at most, crossing
  // shadow roots) with some text of its own beyond the element's.
  // Stops at a list (an ancestor with 6+ children like the one it came up
  // through — the comments section itself): the list changes as items
  // load, so the item it's in is used, even if that's short.
  function contextText(el) {
    const own = elText(el);
    let n = el;
    let last = "";
    for (let depth = 0; depth < 8; depth++) {
      const up = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      if (!up || up === document.body || up === document.documentElement) break;
      if (n.parentElement === up) {
        let like = 0;
        for (const c of up.children) if (c.tagName === n.tagName && ++like >= 6) break;
        if (like >= 6) break;
      }
      n = up;
      const text = elText(n);
      if (text !== own) last = text;
      if (text.length >= 30 && text !== own) return text;
    }
    return last.length >= 8 ? last : "";
  }

  // Numbers on their own (like counts, "3 days ago") change; compare
  // without them. Digits inside a word (@user33) stay.
  const withoutNumbers = (s) => s.replace(/(^|\s)[\d.,]+[KMB]?(?=\s|$)/g, "$1#");

  function elementLocator(el) {
    const r = el.getBoundingClientRect();
    return {
      ctx: contextText(el),
      tag: el.tagName.toLowerCase(),
      id: el.id || "",
      sel: cssPath(el),
      text: elText(el),
      href: el.getAttribute && el.getAttribute("href") ? el.href || "" : "",
      label: elLabel(el),
      docY: Math.round(r.top + r.height / 2 + scrollY)
    };
  }

  // Share of the remembered context's words still there (≥3 letters,
  // no numbers), so "3 days ago" becoming "1 week ago" barely matters.
  function contextOverlap(now, then) {
    const words = (s) => (s.toLowerCase().match(/[^\s.,!?:;()"']+/g) || []).filter((w) => w.length >= 3 && !/^[\d.,]+[kmb]?$/.test(w));
    const want = new Set(words(then));
    if (!want.size) return 1;
    const have = new Set(words(now));
    let hit = 0;
    for (const w of want) if (have.has(w)) hit++;
    return hit / want.size;
  }

  // How well an element fits a locator: text, link, label, id and the
  // text around it. need: what the caller wants; the costly context check is skipped when
  // it couldn't reach that anyway.
  function locatorScore(el, loc, need = -Infinity) {
    let score = 0;
    if (loc.text) {
      const text = elText(el);
      if (text === loc.text) score += 4;
      else if (text && text.slice(0, 40) === loc.text.slice(0, 40)) score += 2;
      else score -= 2;
    }
    if (loc.href) score += el.href === loc.href ? 3 : -1;
    if (loc.label) {
      // Labels with a count in them ("Like this comment along with 12
      // other people") change; the same words with other numbers is
      // neither for nor against.
      const label = elLabel(el);
      score += label === loc.label ? 2 : withoutNumbers(label) === withoutNumbers(loc.label) ? 0 : -2;
    }
    if (loc.id && el.id === loc.id) score += 3;
    if (loc.ctx && score + 2 >= need) {
      // The text around it (a comment's author and words) has to be
      // nearly all still there: the same button in another comment is the
      // wrong one, however well the rest fits. Better to stop where it was
      // than at someone else's comment.
      const overlap = contextOverlap(contextText(el), loc.ctx);
      score = overlap >= 0.85 ? score + 2 : -Infinity;
    }
    return score;
  }

  function findByLocator(loc) {
    if (!loc || !loc.tag) return null;
    const need = loc.text || loc.href ? 3 : 2;
    // The id or CSS path, when it picks out one element and that element
    // fits. Sites like YouTube repeat ids in every comment, so a repeated
    // one goes to the full search below, where the label and the place on
    // the page tell them apart.
    if (loc.id) {
      const el = document.getElementById(loc.id);
      if (el && uniqueId(el) && el.tagName.toLowerCase() === loc.tag && locatorScore(el, loc, need) >= need) return el;
    }
    let bySel = [];
    try {
      bySel = loc.sel ? document.querySelectorAll(loc.sel) : [];
    } catch {}
    if (bySel.length === 1 && bySel[0].tagName.toLowerCase() === loc.tag && locatorScore(bySel[0], loc, need) >= need) return bySel[0];
    // Everything with that tag (shadow roots too): the best fit, and of
    // equal ones the nearest to where it was.
    const TAG = loc.tag.toUpperCase();
    let best = null;
    let bestScore = -Infinity;
    let seen = 0;
    for (const el of walkElements(document.documentElement)) {
      if (el.tagName !== TAG) continue;
      if (++seen > 20000) break;
      const base = locatorScore(el, loc, need);
      if (base < need) continue;
      let score = base;
      if (loc.docY != null) {
        const r = el.getBoundingClientRect();
        score -= Math.min(1.5, Math.abs(r.top + r.height / 2 + scrollY - loc.docY) / 4000);
      }
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }
    return best;
  }

  function flashElement(el) {
    const r = el.getBoundingClientRect();
    const box = document.createElement("div");
    box.style.cssText =
      `position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;` +
      "border:2px solid #f9e2af;border-radius:6px;box-shadow:0 0 0 4px rgba(249,226,175,0.25);" +
      "z-index:2147483647;pointer-events:none;transition:opacity 0.6s";
    document.documentElement.append(box);
    setTimeout(() => (box.style.opacity = "0"), 1800);
    setTimeout(() => box.remove(), 2500);
  }

  // Finds the element and scrolls it to the middle. Not there yet (the
  // page still loading, or it loads as you scroll — comments): looks
  // every 300 ms, going back to where it was every fourth try (which
  // wakes lazy loading), for the time set on the options page (12 s by
  // default). Esc or q stops it.
  function goToElementMark(mark) {
    stopElementSearch(false);
    const maxTries = Math.max(1, Math.round((elementSearchSeconds * 1000) / 300));
    const search = { timer: null, tries: 0 };
    const attempt = () => {
      if (elementSearch !== search) return;
      const el = findByLocator(mark.el);
      if (el) {
        stopElementSearch(false);
        el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        flashElement(el);
        return;
      }
      if (search.tries % 4 === 0) goToSpot(mark, () => elementSearch === search);
      if (++search.tries < maxTries) {
        if (search.tries === 2) showHud("Looking for that element… (Esc or q stops)", true);
        search.timer = setTimeout(attempt, 300);
      } else {
        stopElementSearch(false);
        showHud("Couldn't find that element — this is where it was");
      }
    };
    elementSearch = search;
    attempt();
  }

  // A text field has focus (through shadow roots): q there is typing.
  function typingInField() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
    return el.tagName === "INPUT" && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/i.test(el.type || "");
  }

  function stopElementSearch(announce) {
    if (!elementSearch) return;
    clearTimeout(elementSearch.timer);
    const started = elementSearch.tries >= 2;
    elementSearch = null;
    if (announce) showHud("Stopped looking for that element");
    else if (started) hideHud();
  }

  // A mark for an element: its locator, and the spot it's at.
  function elementMark(el, label) {
    const r = el.getBoundingClientRect();
    const root = document.scrollingElement || document.documentElement;
    const range = root.scrollHeight - innerHeight;
    return {
      x: Math.round(scrollX + r.left + r.width / 2),
      y: Math.round(scrollY + r.top + r.height / 2),
      path: null,
      pct: range > 0 ? Math.min(1, Math.max(0, scrollY / range)) : 0,
      text: String(label || elText(el) || el.tagName.toLowerCase()).slice(0, 120),
      el: elementLocator(el)
    };
  }

  function b64url(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function unb64url(text) {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  // href + #vimscope-at=… (after the page's own hash, if it has one).
  function spotUrl(href, mark) {
    const clean = href.replace(/[#&]vimscope-at=[A-Za-z0-9_-]*/, "").replace(/#$/, "");
    const { t, url, title, ...kept } = mark;
    return `${clean}${clean.includes("#") ? "&" : "#"}${AT_KEY}=${b64url(JSON.stringify(kept))}`;
  }

  function parseSpotUrl(href) {
    const m = AT_RE.exec(href || "");
    if (!m) return null;
    try {
      const mark = JSON.parse(unb64url(m[1]));
      return mark && typeof mark === "object" && typeof mark.y === "number" ? mark : null;
    } catch {
      return null;
    }
  }

  // Ctrl+D's folder chooser (bookmarks mode), for a bookmark to the spot.
  function bookmarkSpot(mark, href, pageTitle) {
    const what = mark.el ? mark.text : mark.text ? `${Math.round((mark.pct || 0) * 100)}% · ${mark.text}` : `${Math.round((mark.pct || 0) * 100)}% down`;
    const title = `⌖ ${String(what).slice(0, 80)} — ${pageTitle || document.title}`;
    send({ type: "vimscope:global_open", mode: "bookmark-page", bookmarkPage: { title, url: spotUrl(href, mark) } });
  }

  function bookmarkElement(el, label) {
    if (!el || !el.isConnected) return showHud("That element is gone");
    bookmarkSpot(elementMark(el, label), location.href);
  }

  function markElement(el, label) {
    if (!el || !el.isConnected) return showHud("That element is gone");
    elementToMark = { el, label };
    markPending = "set";
    showHud("Mark this element: press a key (Esc cancels)", true);
  }

  // A bookmark to a spot or element opened (#vimscope-at=…): go there.
  function goToHashSpot() {
    const mark = parseSpotUrl(location.href);
    if (mark) goToMark(mark);
  }
  if (window === window.top) {
    // After this script has finished loading (the helpers it uses are
    // declared further down).
    setTimeout(goToHashSpot, 0);
    window.addEventListener("hashchange", goToHashSpot);
  }

  function startMark(kind) {
    elementToMark = null;
    markPending = kind;
    showHud(kind === "set" ? "Set mark: press a key (Esc cancels)" : "Go to mark: press its key (Esc cancels)", true);
  }

  async function loadMarks(shared) {
    const key = shared ? km.SHARED_MARKS_KEY : km.MARKS_KEY;
    return (await chrome.storage.local.get(key))[key] || {};
  }

  async function saveMark(key, mark) {
    if (marksScope === "shared") {
      const stored = await loadMarks(true);
      stored[key] = mark;
      await chrome.storage.local.set({ [km.SHARED_MARKS_KEY]: stored });
    } else {
      const stored = await loadMarks(false);
      const url = pageUrl();
      stored[url] = { ...(stored[url] || {}), [key]: mark, _used: Date.now() };
      // Keeps the 1000 pages used most recently.
      const urls = Object.keys(stored);
      if (urls.length > 1000) {
        urls.sort((a, b) => (stored[a]._used || 0) - (stored[b]._used || 0));
        for (const old of urls.slice(0, urls.length - 1000)) delete stored[old];
      }
      await chrome.storage.local.set({ [km.MARKS_KEY]: stored });
    }
  }

  async function deleteMarks(keys, shared, url) {
    const stored = await loadMarks(shared);
    for (const key of keys) {
      if (shared) delete stored[key];
      else if (stored[url]) delete stored[url][key];
    }
    if (!shared && stored[url] && !Object.keys(stored[url]).some((k) => k !== "_used")) delete stored[url];
    await chrome.storage.local.set({ [shared ? km.SHARED_MARKS_KEY : km.MARKS_KEY]: stored });
  }

  async function setMark(key) {
    const target = elementToMark;
    elementToMark = null;
    const mark =
      target && target.el.isConnected
        ? { ...elementMark(target.el, target.label), t: Date.now() }
        : { ...markHere(), ...markDetails(), t: Date.now() };
    await saveMark(key, marksScope === "shared" ? { url: pageUrl(), title: document.title, ...mark } : mark);
    showHud(`Mark ${key} set${mark.el ? " on that element" : ""}${marksScope === "shared" ? " (shared across pages)" : ""}`);
  }

  // "{key}. In shared mode the spot you leave is kept by background.js
  // (not here), so "" can take you back to it from the mark's tab.
  async function jumpToMark(key) {
    if (key === '"') return jumpBack();
    let mark = null;
    if (marksScope === "shared") {
      mark = (await loadMarks(true))[key];
      if (!mark) return showHud(`No mark ${key}`);
    } else {
      mark = (await loadMarks(false))[pageUrl()]?.[key];
      if (!mark) return showHud(`No mark ${key} on this page`);
    }
    goToEntry({ key, mark });
  }

  // Goes to a mark (from "{key} or the marks list). A shared mark on
  // another page: background switches to (or opens) its tab, and that tab
  // scrolls there itself (vimscope:go_to_mark below). from: the spot ""
  // comes back to (default: here).
  async function goToEntry({ key, mark }, from = null) {
    if (marksScope === "shared") {
      from = from || spotHere();
      if (mark.url && mark.url !== pageUrl()) {
        const r = await send({ type: "vimscope:go_to_shared_mark", key, from });
        if (!r || !r.ok) showHud(`Couldn't open mark ${key}'s page`);
        return;
      }
      send({ type: "vimscope:set_mark_back", from });
    } else beforeJump = from || markHere();
    goToMark(mark);
    showHud(`Mark ${key}`);
  }

  // "" — back to where you were before the last jump (and again to undo
  // that). Shared mode asks background.js, which may switch tabs.
  async function jumpBack() {
    if (marksScope === "shared") {
      const r = await send({ type: "vimscope:mark_back", here: spotHere() });
      if (!r || !r.ok) return showHud("No earlier spot to go back to");
      if (r.spot) goToMark(r.spot);
      return showHud("Back to where you were");
    }
    if (!beforeJump) return showHud("No earlier spot to go back to");
    const back = beforeJump;
    beforeJump = markHere();
    goToMark(back);
    showHud("Back to where you were");
  }

  // The second key of m{key} / "{key}: any single character; Esc cancels.
  // Shift and the like are skipped while waiting (so "A works).
  function handleMarkKey(event) {
    if (MODIFIER_KEYS.has(event.key)) return;
    const kind = markPending;
    markPending = null;
    if (event.key === "Escape" || event.key.length !== 1 || event.ctrlKey || event.altKey || event.metaKey) {
      elementToMark = null;
      hideHud();
      return;
    }
    if (kind === "set") setMark(event.key);
    else jumpToMark(event.key);
  }

  // A mark's page (or "" back to it), reached from another tab. The tab
  // that sent us here already left its spot with background.js for "".
  chrome.runtime.onMessage.addListener((message) => {
    // background.js's quick bookmarking (Ctrl+D straight into a folder).
    if (message && message.type === "vimscope:hud" && typeof message.text === "string" && window === top) {
      showHud(message.text.slice(0, 200));
      return;
    }
    if (message && message.type === "vimscope:download_progress") {
      onDownloadProgress(message);
      return;
    }
    if (message && message.type === "vimscope:go_to_mark" && message.mark) {
      goToMark(message.mark);
      showHud(message.key === '"' ? "Back to where you were" : `Mark ${message.key}`);
    }
  });

  // M — marks-list.js over every mark in use: this page's, or in shared
  // mode all of them. Its preview (. or p) scrolls this page as you move;
  // in shared mode, moving onto another page's mark has background.js
  // switch to that tab and reopen the list there with the same state
  // (vimscope:marks_list_open). previewOriginal is where this page was
  // before any of that, for q/Esc to put back — background.js tells every
  // tab the preview visited to do so (vimscope:marks_preview_restore).
  let marksList = null;
  let previewOriginal = null;

  // How far down this page a mark is, from its centre (exact, unlike the
  // pct saved with it, which was measured when the page may have been
  // shorter).
  function markPosition(mark) {
    const target = markScroller(mark);
    const range = target.scrollHeight - viewportSize(target, "y");
    if (!(range > 0)) return mark.pct != null ? mark.pct : 0;
    return Math.min(1, Math.max(0, (mark.y - viewportSize(target, "y") / 2) / range));
  }

  async function openMarksList(state = null) {
    const ML = globalThis.VimscopeMarksList;
    if (!ML || marksList) return;
    panelPending = [];
    hideHud();
    const shared = marksScope === "shared";
    const url = pageUrl();
    const [stored, order] = await Promise.all([loadMarks(shared), shared ? send({ type: "vimscope:tab_order" }) : null]);
    const marks = shared ? stored : stored[url] || {};
    const entries = Object.entries(marks)
      .filter(([key, mark]) => key !== "_used" && mark && typeof mark === "object")
      .map(([key, mark]) => ({ key, mark, here: !shared || mark.url === url }));
    if (marksList) return;
    if (!previewOriginal) previewOriginal = markHere();
    const origin = (state && state.origin) || { ...spotHere(), ...previewOriginal };
    const plain = {
      // Where each of this page's marks is, measured here for the frame.
      entries: entries.map((e) => ({ ...e, pos: e.here ? markPosition(e.mark) : null })),
      scope: shared ? "shared" : "page",
      tabOrder: (order && order.urls) || [],
      state: state || { origin, preview: marksPreviewDefault },
      pageKeys: { setMark: bindingOf("setMark"), jumpMark: bindingOf("jumpMark") }
    };
    const callbacks = {
      onPreview: (entry, st) => previewEntry(entry, st),
      onJump: (entry, st) => finishPreview(entry, st),
      onCancel: (st) => cancelPreview(st),
      onDelete: (gone) => deleteMarks(gone.map((e) => e.key), shared, url),
      onRestore: async (back) => {
        const now = await loadMarks(shared);
        if (shared) for (const e of back) now[e.key] = e.mark;
        else {
          now[url] = { ...(now[url] || {}), _used: Date.now() };
          for (const e of back) now[url][e.key] = e.mark;
        }
        await chrome.storage.local.set({ [shared ? km.SHARED_MARKS_KEY : km.MARKS_KEY]: now });
      },
      openKeys: () => openKeymapPanel("marks"),
      // b: a bookmark to the mark (its element, or its spot).
      onBookmark: (entry) => {
        const m = entry.mark;
        if (shared && m.url && m.url !== url) bookmarkSpot(m, m.url, m.title);
        else bookmarkSpot(m, location.href);
      },
      onClose: () => {
        marksList = null;
      }
    };
    const inPage = () => ML.open({ ...plain, ...callbacks, posOf: (entry) => markPosition(entry.mark) });
    // On a website, in Vimscope's own frame (ui-frame.js): in shared mode
    // it lists every page you've marked.
    const UI = globalThis.VimscopeUiFrame;
    marksList = UI ? UI.openList("marks", plain, { ...callbacks, onGone: () => (marksList = null) }, ["onPreview"], inPage) : inPage();
  }

  // A mark on this page scrolls straight there; another page's switches
  // to its tab straight away too.
  async function previewEntry(entry, state) {
    if (entry.here) {
      goToMark(entry.mark);
      return null;
    }
    if (!marksList) return null;
    const list = marksList;
    const r = await send({
      type: "vimscope:marks_preview_follow",
      key: entry.key,
      url: entry.mark.url,
      start: !state.crossed,
      state: { ...state, crossed: true }
    });
    if (r && r.ok) list.dismiss();
    return r && r.closed ? "closed" : null;
  }

  function finishPreview(entry, state) {
    const origin = state.origin;
    previewOriginal = null;
    if (state.crossed) {
      // Every other tab the preview visited goes back; "" returns to M's spot.
      send({ type: "vimscope:marks_preview_end", cancel: false });
      if (entry.here) {
        goToMark(entry.mark);
        showHud(`Mark ${entry.key}`);
      } else goToEntry(entry, origin);
      return;
    }
    goToEntry(entry, marksScope === "shared" ? origin : origin && { x: origin.x, y: origin.y, path: origin.path });
  }

  function cancelPreview(state) {
    if (previewOriginal && state.moved) goToMark(previewOriginal);
    previewOriginal = null;
    if (state.crossed) send({ type: "vimscope:marks_preview_end", cancel: true });
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message) return;
    if (message.type === "vimscope:marks_list_open" && message.state) {
      if (marksList) marksList.dismiss();
      openMarksList(message.state);
    } else if (message.type === "vimscope:marks_preview_restore") {
      if (marksList) marksList.dismiss();
      if (previewOriginal) goToMark(previewOriginal);
      previewOriginal = null;
    }
  });

  // ---------------------------------------------------------------------
  // Video timestamps (video-stamps.js) — g t saves the moment the video is
  // at, g r a section (pressed at its start, then at its end), each with
  // a label; g T lists them, or lays them out on a timeline. They're
  // bookmarks (background.js keeps them), so bookmarks mode opens them
  // too: the URL's #vimscope-t= starts the video there (below).

  let stampsMenu = null;
  let pendingSection = null; // { start, key } — g r's start, waiting for its end

  function stampVideo() {
    const MM = globalThis.VimscopeMediaMenu;
    const media = MM ? MM.pickMedia() : document.querySelector("video, audio");
    return media && media.readyState > 0 ? media : null;
  }

  function videoTitle() {
    return document.title.replace(/^\(\d+\)\s*/, "").replace(/\s+-\s+YouTube$/, "").trim() || location.hostname;
  }

  // The keys an action is bound to right now, for messages ("g t");
  // "(unbound)" if none — so hints follow a rebind.
  function bindingOf(action) {
    return (keymap[action] || "").split(" ").filter(Boolean).join(" ") || "(unbound)";
  }

  async function saveStamp(start, end, label) {
    const VS = globalThis.VimscopeVideoStamps;
    const stored = await chrome.storage.local.get([VS.DEFAULT_COLOR_KEY, VS.LABEL_COLORS_KEY]).catch(() => ({}));
    // A label linked to a colour (m in the menu, or the options page) gets it.
    const linked = VS.linkedColor(stored[VS.LABEL_COLORS_KEY], label);
    const color = linked || VS.toHex(stored[VS.DEFAULT_COLOR_KEY]) || VS.DEFAULT_COLOR;
    const r = await send({ type: "vimscope:stamps_add", url: location.href, videoTitle: videoTitle(), start, end, label, color });
    const what = VS.timeText({ start, end });
    if (r && r.ok) {
      showHud(`Saved ${what}${label ? " " + label : ""} — in ${r.folder || VS.FOLDER_NAME}`);
      refreshSectionWatch(true);
    }
    else showHud(`Couldn't save the timestamp${r && r.error ? " — " + r.error : ""}`);
  }

  function addTimestamp() {
    const VS = globalThis.VimscopeVideoStamps;
    const video = VS && stampVideo();
    if (!video) return showHud("No video here to timestamp");
    const start = video.currentTime;
    startPrompt(`Timestamp ${VS.fmtTime(start)} — label (Enter for none):`, "", (label) => saveStamp(start, null, label), false, true);
  }

  function addSection() {
    const VS = globalThis.VimscopeVideoStamps;
    const video = VS && stampVideo();
    if (!video) return showHud("No video here to timestamp");
    const key = VS.videoKey(location.href);
    const t = video.currentTime;
    if (!pendingSection || pendingSection.key !== key) {
      pendingSection = { start: t, key };
      showHud(`Section starts at ${VS.fmtTime(t)} — ${bindingOf("addSection")} again where it ends`, true);
      return;
    }
    const start = Math.min(pendingSection.start, t);
    const end = Math.max(pendingSection.start, t);
    pendingSection = null;
    hideHud();
    if (end - start < 0.5) return showHud("That section has no length — start it again");
    startPrompt(`Section ${VS.timeText({ start, end })} — label (Enter for none):`, "", (label) => saveStamp(start, end, label), false, true);
  }

  async function openStampsMenu() {
    const VS = globalThis.VimscopeVideoStamps;
    if (!VS || !VS.open || stampsMenu) return;
    const video = stampVideo();
    if (!video) return showHud("No video here");
    panelPending = [];
    hideHud();
    const r = await send({ type: "vimscope:stamps_get", url: location.href });
    if (!r || !r.ok) return showHud(`Couldn't read the timestamps${r && r.error ? " — " + r.error : ""}`);
    if (stampsMenu) return;
    stampsMenu = VS.open({
      video,
      title: videoTitle(),
      stamps: r.stamps,
      update: (stamp, patch) => send({ type: "vimscope:stamps_update", id: stamp.id, ...patch }),
      remove: async (gone) => {
        const res = await send({ type: "vimscope:stamps_remove", ids: gone.map((st) => st.id) });
        return res && res.items;
      },
      restore: async (items) => {
        const res = await send({ type: "vimscope:stamps_restore", items });
        return (res && res.stamps) || [];
      },
      pageKeys: { addTimestamp: bindingOf("addTimestamp"), addSection: bindingOf("addSection") },
      openKeys: () => openKeymapPanel("stamps"),
      onClose: () => {
        stampsMenu = null;
        refreshSectionWatch(true);
      }
    });
  }

  // ---------------------------------------------------------------------
  // Page sections (page-sections.js) — a stretch of the page, from one
  // place to another, with a label and a colour; g S lists them or lays
  // them out on a map of the page, and moving through them scrolls there
  // and shows the section. Made three ways, each a start then an end:
  //   g s            the top of the view, then (scrolled on) the bottom of it
  //   S in the e menu  one element, then another (links, buttons, media,
  //                  inputs — any row of any of its filters)
  //   S in visual mode the selected text, first words to last, in one go
  // A start from one way can be ended by another (an element to a height).
  // They're bookmarks (background.js); one opened (#vimscope-sec=…)
  // scrolls there and shows it.

  let pageSectionsMenu = null;
  // Sections follow the elements they're attached to, which only works
  // while those stay put.
  const SECTIONS_WARNING = "Best on docs, blogs and other static pages: on feeds and apps, where things reorder and change, sections can lose their place";
  let pendingPageSection = null; // { a, key, bottom? } — the start, waiting for its end

  function pageRoot() {
    return document.scrollingElement || document.documentElement;
  }

  function withPct(a) {
    const h = pageRoot().scrollHeight;
    return { ...a, y: Math.max(0, Math.round(a.y)), pct: h > 0 ? Math.min(1, Math.max(0, a.y / h)) : 0 };
  }

  // g s: the element on the top line of the view (its top) to start, the
  // one on the bottom line (its bottom) to end — sections are always
  // attached to elements (per Kotu), so zoom, reflow and the page
  // changing don't move them off what they cover. null: nothing there.
  function viewAnchor(edge) {
    const { top, bottom } = visibleView();
    let el = nearestLineElement(edge === "end" ? bottom - 2 : top + 1, edge === "end" ? -1 : 1);
    // Mostly hidden (under a bar, or off the edge) with a sliver showing:
    // the next thing in instead, which is what you see there.
    if (el) {
      const r = el.getBoundingClientRect();
      const shown = Math.min(r.bottom, bottom) - Math.max(r.top, top);
      if (shown < r.height / 2) {
        const y = edge === "end" ? r.top - 2 : r.bottom + 2;
        const next = y > top && y < bottom ? lineElement(y) : null;
        if (next && next !== el && !next.contains(el)) el = next;
      }
    }
    return el ? elementAnchor(el, edge) : null;
  }

  // The part of the view you can actually see: below the bars fixed or
  // stuck to its top (YouTube's masthead, and the chips bar under it) and
  // above any along its bottom — what's under them is "in view" but hidden.
  // Bars taller than half the view don't count (a full-screen overlay
  // isn't a bar). Vimscope's own HUD doesn't either.
  function visibleView() {
    const barOf = (x, y) => {
      for (const hit of document.elementsFromPoint(x, y)) {
        if (hit === document.body || hit === document.documentElement) return null;
        for (let n = hit; n && n !== document.documentElement; n = n.parentNode || n.host) {
          if (n.nodeType !== 1) continue;
          if (n.id && n.id.startsWith("vimscope")) break;
          const pos = getComputedStyle(n).position;
          if (pos === "fixed" || pos === "sticky") return n.getBoundingClientRect();
        }
        return null;
      }
      return null;
    };
    const xs = [innerWidth / 2, innerWidth / 3, innerWidth * 0.66];
    let top = 0;
    for (let i = 0; i < 5; i++) {
      let next = top;
      for (const x of xs) {
        const r = barOf(x, top + 1);
        if (r && r.bottom > next && r.bottom < innerHeight / 2) next = Math.ceil(r.bottom);
      }
      if (next === top) break;
      top = next;
    }
    let bottom = innerHeight;
    for (let i = 0; i < 5; i++) {
      let next = bottom;
      for (const x of xs) {
        const r = barOf(x, bottom - 2);
        if (r && r.top < next && r.top > innerHeight / 2) next = Math.floor(r.top);
      }
      if (next === bottom) break;
      bottom = next;
    }
    return { top, bottom };
  }

  // lineElement(), or when nothing's on that line (a gap between
  // paragraphs, a big image, empty space), the closest thing to it: lines
  // a little further in the view first (dir 1: down first, -1: up first),
  // then anything on the page with its own text, nearest the line.
  function nearestLineElement(vy, dir) {
    const here = lineElement(vy);
    if (here) return here;
    const view = visibleView();
    for (let d = 12; d < innerHeight; d += 12) {
      for (const y of [vy + d * dir, vy - d * dir]) {
        if (y < view.top || y > view.bottom - 1) continue;
        const el = lineElement(y);
        if (el) return el;
      }
    }
    const line = vy + scrollY;
    let best = null;
    let bestDist = Infinity;
    let seen = 0;
    for (const el of document.body ? document.body.querySelectorAll("*") : []) {
      if (++seen > 20000) break;
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 4 || r.height > innerHeight * 2 || !r.width) continue;
      const top = r.top + scrollY;
      const bottom = r.bottom + scrollY;
      const dist = line < top ? top - line : line > bottom ? line - bottom : 0;
      if (dist < bestDist && !onScreenNotPage(el)) {
        best = el;
        bestDist = dist;
      }
    }
    return best;
  }

  // The element at a line of the view (px from its top): the smallest one
  // there with some text and no taller than two screens, tried at a few
  // points across the line.
  // Fixed and sticky things (YouTube's top bar, a cookie banner, vimscope's
  // own HUD) are skipped — they sit on the screen, not the page, so a
  // section on one would start wherever you happened to be scrolled.
  function lineElement(vy) {
    const skip = (el) => !el || el === document.body || el === document.documentElement;
    for (const x of [innerWidth / 2, innerWidth / 3, innerWidth * 0.66, 40]) {
      for (const top of document.elementsFromPoint(x, vy)) {
        if (skip(top) || onScreenNotPage(top)) continue;
        let el = top;
        for (let up = 0; el && !skip(el) && up < 6; up++, el = el.parentElement) {
          const r = el.getBoundingClientRect();
          if (r.height > innerHeight * 2) break;
          if (r.height >= 4 && elText(el)) return el;
        }
        break;
      }
    }
    return null;
  }

  // In something fixed or sticky (itself or an ancestor, through shadow
  // roots), or vimscope's own.
  function onScreenNotPage(el) {
    for (let n = el; n && n !== document.documentElement; ) {
      if (n.nodeType === 1) {
        if (n.id && n.id.startsWith("vimscope")) return true;
        const pos = getComputedStyle(n).position;
        if (pos === "fixed" || pos === "sticky") return true;
      }
      n = n.parentNode || n.host;
    }
    return false;
  }

  function elementAnchor(el, edge) {
    const r = el.getBoundingClientRect();
    return withPct({ y: (edge === "end" ? r.bottom : r.top) + scrollY, el: elementLocator(el) });
  }

  function describeAnchor(a) {
    const text = a.el ? a.el.text || a.el.label || a.el.tag : a.q ? a.q.text : "";
    return text ? `"${String(text).slice(0, 40)}"` : `${Math.round((a.pct || 0) * 100)}% down`;
  }

  // One step of making a section. start(): the anchor if this begins one;
  // end(): if it finishes one (gets the start, returns [a, b]). → "start" |
  // "done" | "none". The label prompt waits a tick (after the e menu
  // closes).
  function sectionStep(start, end) {
    const PS = globalThis.VimscopePageSections;
    if (!PS) return "none";
    const key = PS.pageKey(location.href);
    if (!pendingPageSection || pendingPageSection.key !== key) {
      const a = start();
      pendingPageSection = { ...a, key };
      showHud(
        `Section starts at ${describeAnchor(a.a)} — ${bindingOf("addPageSection")} at the bottom of the view where it ends, or S on an element in the e menu · Esc cancels · ${SECTIONS_WARNING}`,
        true
      );
      return "start";
    }
    const pending = pendingPageSection;
    pendingPageSection = null;
    hideHud();
    const [a, b] = end(pending);
    if (b.y - a.y < 4) {
      showHud("That section has no length — start it again");
      return "none";
    }
    setTimeout(() => promptPageSection(a, b), 0);
    return "done";
  }

  // An anchor to end with, from pending's start and this end; swapped
  // when the end is above the start (then the start's bottom is the end).
  function ordered(pending, endAnchor, endTop) {
    if (endAnchor.y >= pending.a.y) return [pending.a, endAnchor];
    const a = endTop;
    const b = pending.bottom ? withPct({ ...pending.a, y: pending.bottom }) : pending.a;
    return [a, b];
  }

  function addPageSection() {
    const PS = globalThis.VimscopePageSections;
    const starting = !pendingPageSection || !PS || pendingPageSection.key !== PS.pageKey(location.href);
    const here = viewAnchor(starting ? "start" : "end");
    if (!here) return showHud("This page has no text to attach a section to — try S on something in the e menu");
    const topEl = nearestLineElement(visibleView().top + 1, 1);
    sectionStep(
      () => ({ a: here, bottom: topEl ? topEl.getBoundingClientRect().bottom + scrollY : here.y }),
      (pending) => ordered(pending, here, viewAnchor("start") || here)
    );
  }

  // The e menu's S on an element.
  function sectionElement(el) {
    if (!el || !el.isConnected) {
      showHud("That element is gone");
      return "none";
    }
    const bottom = el.getBoundingClientRect().bottom + scrollY;
    return sectionStep(
      () => ({ a: elementAnchor(el, "start"), bottom }),
      (pending) => ordered(pending, elementAnchor(el, "end"), elementAnchor(el, "start"))
    );
  }

  function promptPageSection(a, b) {
    const PS = globalThis.VimscopePageSections;
    const place = PS.placeText({ a: withPct(a), b: withPct(b) });
    startPrompt(`Page section ${place} — label (Enter for none):`, "", (label) => savePageSection(withPct(a), withPct(b), label), false, true);
  }

  // A colour none of this page's sections has yet, at random from the
  // 16 in the colour grid's first layer (all used: one of the least used).
  function unusedColor(sections) {
    const VS = globalThis.VimscopeVideoStamps;
    const uses = new Map(VS.PALETTE.map((c) => [c.toLowerCase(), 0]));
    for (const sec of sections || []) {
      const c = (sec.color || "").toLowerCase();
      if (uses.has(c)) uses.set(c, uses.get(c) + 1);
    }
    const least = Math.min(...uses.values());
    const pool = [...uses].filter(([, n]) => n === least).map(([c]) => c);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // Saved with a colour it can keep (a linked label's, else one not used on
  // this page yet), then the sections menu opens on it with the colour
  // grid up: pick one, or Esc to keep that one.
  async function savePageSection(a, b, label) {
    const VS = globalThis.VimscopeVideoStamps;
    const PS = globalThis.VimscopePageSections;
    const stored = await chrome.storage.local.get([VS.LABEL_COLORS_KEY]).catch(() => ({}));
    const linked = VS.linkedColor(stored[VS.LABEL_COLORS_KEY], label);
    const have = await send({ type: "vimscope:psec_get", url: location.href });
    const color = linked || unusedColor(have && have.ok ? have.sections : []);
    const r = await send({ type: "vimscope:psec_add", url: location.href, pageTitle: document.title || location.hostname, a, b, label, color });
    if (!r || !r.ok) return showHud(`Couldn't save the page section${r && r.error ? " — " + r.error : ""}`);
    const place = PS.placeText({ a, b });
    const saved = (c, how) => {
      showHud(`Saved section ${place}${label ? " " + label : ""}${how === "fallback" && !linked ? " (a colour not used here yet)" : ""} — in ${r.folder || PS.FOLDER_NAME}`);
      const [st] = resolveSections([{ ...r.section, color: c }]);
      PS.showBand({ start: st.start, end: st.end, color: c, label, place });
      PS.hideBand(false, 1800);
    };
    const opened = r.section && (await openPageSectionsMenu({ id: r.section.id, fallback: color, escHelp: linked ? "keeps its label's colour" : "takes a colour you haven't used here", onDone: saved }));
    if (!opened) saved(color, "fallback");
  }

  // Where an anchor is now (px from the top): its element, its text, else
  // its place (scaled if the page has grown past it).
  // miss: counts the ones not found (their element / text not on the page
  // — often not loaded yet).
  function resolveAnchor(a, edge, cache, miss = {}) {
    const PS = globalThis.VimscopePageSections;
    if (a.el) {
      const el = findByLocator(a.el);
      // Not one that's fixed on the screen (an old section on a site's top
      // bar): that would follow the scroll — its place on the page instead.
      if (el && !onScreenNotPage(el)) {
        const r = el.getBoundingClientRect();
        // A line in it (g s): as far down it as it was.
        if (Number.isFinite(a.f)) return r.top + scrollY + a.f * r.height;
        return (edge === "end" ? r.bottom : r.top) + scrollY;
      }
    }
    if (a.q && PS) {
      const y = PS.findText(a.q, edge, a.y, cache);
      if (y != null) return y;
    }
    if (a.el || a.q) miss.n = (miss.n || 0) + 1;
    // Not found: where it was. The page's height when it was made is y /
    // pct. Now shorter means it hasn't all loaded in yet (comments, infinite
    // scroll), and the px from the top still hold. Now as tall or taller
    // means it was zoomed or reflowed, so the fraction holds better.
    const h = pageRoot().scrollHeight;
    const madeAt = a.pct > 0 ? a.y / a.pct : 0;
    if (madeAt && h < madeAt * 0.98) return a.y;
    return (a.pct || 0) * h;
  }

  // Bookmarks' sections → the menu's: start / end in page px now.
  function resolveSections(list) {
    const PS = globalThis.VimscopePageSections;
    const cache = {};
    return list
      .map((sec) => {
        const miss = {};
        const start = resolveAnchor(sec.a, "start", cache, miss);
        const end = sec.b ? resolveAnchor(sec.b, "end", cache, miss) : null;
        return { ...sec, missing: !!miss.n, start: end != null ? Math.min(start, end) : start, end: end != null ? Math.max(start, end) : null };
      })
      .sort(PS.byPlace);
  }

  // The menu's page target (video-stamps.js's videoTarget() has the shape).
  function pageTarget() {
    const PS = globalThis.VimscopePageSections;
    const extent = () => Math.max(1, pageRoot().scrollHeight);
    // The page's height when each section was made (y / pct), set by
    // openPageSectionsMenu().
    const madeHeights = [];
    const pctOf = (y) => Math.round(Math.min(1, Math.max(0, y / extent())) * 100);
    // A section's percentages are the ones it was made with (as in its
    // bookmark's title), not worked out from the page's height now, which
    // grows as more of the page loads.
    const posText = (st) => (st.a ? PS.placeText(st) : st.end != null ? `${pctOf(st.start)}–${pctOf(st.end)}%` : `${pctOf(st.start)}%`);
    // Going to one that isn't on the page yet: scroll to where it was
    // (which loads more of the page) and look again until it turns up.
    // It stops as soon as you scroll or move away yourself (the page isn't
    // where it last put it), or once the page stops growing — nothing more
    // is loading, so it isn't coming.
    let seeking = null;
    const seek = (st) => {
      clearTimeout(seeking && seeking.timer);
      seeking = null;
      if (!st.missing) return;
      const me = (seeking = { st, tries: 0, timer: 0, at: scrollY, height: pageRoot().scrollHeight, still: 0 });
      const put = () => {
        window.scrollTo({ top: Math.max(0, st.start - innerHeight * 0.15), behavior: "instant" });
        me.at = scrollY;
      };
      const again = () => {
        if (seeking !== me) return;
        if (Math.abs(scrollY - me.at) > 2) return (seeking = null);
        const [now] = resolveSections([st]);
        Object.assign(st, { start: now.start, end: now.end, missing: now.missing });
        const h = pageRoot().scrollHeight;
        me.still = h === me.height ? me.still + 1 : 0;
        me.height = h;
        if (st.missing && ++me.tries < 25 && me.still < 4) {
          put();
          me.timer = setTimeout(again, 400);
          return;
        }
        seeking = null;
        if (st.missing) return;
        put();
        PS.showBand({ start: st.start, end: st.end, color: st.color, label: st.label, place: posText(st) });
        if (went) PS.hideBand(false, 2500);
      };
      me.timer = setTimeout(again, 400);
    };
    const original = { x: scrollX, y: scrollY };
    let went = false;
    const listeners = new Set();
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        listeners.forEach((cb) => cb());
      });
    };
    return {
      noun: {
        title: "Page sections",
        one: "section",
        many: "sections",
        of: document.title || location.hostname || "this page",
        line: "map",
        lineTag: "PAGE MAP",
        move: "go there",
        empty: (pk_) =>
          `No sections on this page yet — ${pk_.addPageSection} at the top of one, again at its bottom; or S on two elements in the e menu, or on selected text in visual mode. ${SECTIONS_WARNING}.`
      },
      now: () => scrollY + innerHeight * 0.2,
      // The map's length: 1 (lineSpan's fractions).
      extent: () => 1,
      madeHeights,
      posText,
      lenText: (st) => (st.missing ? "(not loaded yet)" : st.end != null ? `(${((st.end - st.start) / Math.max(1, innerHeight)).toFixed(1)} screens)` : ""),
      // The map is laid out by the percentages sections were saved with
      // (0–1), not where they are now, so ones not loaded in yet still sit
      // where their percentages say. Where you are: the middle of the view
      // as a share of the page — of its height when the sections were made,
      // while it's shorter than that (not all loaded in).
      // The list goes down the page: by where each starts (its saved
      // percentage, the same whether or not it's loaded in yet), then where
      // it ends.
      order: (x, y) => {
        const sp = (st) => (st.a ? [Math.min(st.a.pct, st.b ? st.b.pct : st.a.pct), st.b ? Math.max(st.a.pct, st.b.pct) : -1] : [st.start / extent(), st.end != null ? st.end / extent() : -1]);
        const [xs, xe] = sp(x);
        const [ys, ye] = sp(y);
        return xs - ys || xe - ye || String(x.id).localeCompare(String(y.id));
      },
      lineSpan: (st) => (st.a ? { start: Math.min(st.a.pct, st.b ? st.b.pct : st.a.pct), end: st.b ? Math.max(st.a.pct, st.b.pct) : null } : { start: st.start / extent(), end: st.end != null ? st.end / extent() : null }),
      tick: (f) => `${Math.round(f * 100)}%`,
      ticks: () => Array.from({ length: 11 }, (_, i) => i / 10),
      playhead: () => {
        const h = pageRoot().scrollHeight;
        const madeAt = Math.max(0, ...madeHeights);
        return Math.min(1, (scrollY + innerHeight / 2) / Math.max(1, h < madeAt * 0.98 ? madeAt : h));
      },
      // Moving onto one scrolls its start near the top and shows it.
      preview(st, s) {
        if (!st) return;
        s.moved = true;
        window.scrollTo({ top: Math.max(0, st.start - innerHeight * 0.15), behavior: "instant" });
        PS.showBand({ start: st.start, end: st.end, color: st.color, label: st.label, place: posText(st) });
        seek(st);
      },
      // Enter / Space: go there and close; the band fades after a moment.
      activate(st, s) {
        if (!st) return false;
        this.preview(st, s);
        went = true;
        PS.hideBand(false, 2500);
        return true;
      },
      playing: () => false,
      playTag: () => "",
      activateHelp: () => "Enter/Space go there",
      backHint: (s) => (s.moved ? "back" : "close"),
      listen(cb) {
        listeners.add(cb);
        window.addEventListener("scroll", onScroll, { passive: true });
      },
      unlisten(cb) {
        listeners.delete(cb);
        window.removeEventListener("scroll", onScroll);
      },
      // q / Esc: back to where you were, the band gone.
      restore(s) {
        if (went) return;
        clearTimeout(seeking && seeking.timer);
        seeking = null;
        PS.hideBand(true);
        if (s.moved) window.scrollTo({ top: original.y, left: original.x, behavior: "instant" });
      }
    };
  }

  // pickColorFor: a section just made — see video-stamps.js's open().
  // → whether it opened.
  async function openPageSectionsMenu(pickColorFor = null) {
    const VS = globalThis.VimscopeVideoStamps;
    const PS = globalThis.VimscopePageSections;
    if (!VS || !VS.open || !PS || pageSectionsMenu || stampsMenu) return false;
    panelPending = [];
    hideHud();
    const r = await send({ type: "vimscope:psec_get", url: location.href });
    if (!r || !r.ok) {
      showHud(`Couldn't read the page sections${r && r.error ? " — " + r.error : ""}`);
      return false;
    }
    if (pageSectionsMenu || stampsMenu) return false;
    const target = pageTarget();
    for (const sec of r.sections) for (const a of [sec.a, sec.b]) if (a && a.pct > 0) target.madeHeights.push(a.y / a.pct);
    pageSectionsMenu = VS.open({
      target,
      pickColorFor,
      stamps: resolveSections(r.sections),
      update: (st, patch) => send({ type: "vimscope:psec_update", id: st.id, ...patch }),
      remove: async (gone) => {
        const res = await send({ type: "vimscope:psec_remove", ids: gone.map((st) => st.id) });
        return res && res.items;
      },
      restore: async (items) => {
        const res = await send({ type: "vimscope:psec_restore", items });
        return resolveSections((res && res.sections) || []);
      },
      pageKeys: { addPageSection: bindingOf("addPageSection") },
      openKeys: () => openKeymapPanel("stamps"),
      onClose: () => {
        pageSectionsMenu = null;
      }
    });
    return true;
  }

  // A page-section bookmark opened (#vimscope-sec=…): there, and shown.
  // The page may still be loading, so it looks again for a few seconds
  // until its element or text turns up (or the page is long enough).
  function goToHashSection() {
    const PS = globalThis.VimscopePageSections;
    const sec = PS && PS.parseSection(location.href);
    if (!sec) return;
    let tries = 0;
    const attempt = () => {
      const cache = {};
      const want = [sec.a, sec.b].filter(Boolean);
      const found = want.every((a) => (a.el ? findByLocator(a.el) : a.q ? PS.findText(a.q, "start", a.y, cache) != null : pageRoot().scrollHeight >= a.y));
      if (!found && ++tries < 20) return setTimeout(attempt, 400);
      const [st] = resolveSections([{ ...sec, id: "hash", label: "" }]);
      window.scrollTo({ top: Math.max(0, st.start - innerHeight * 0.15), behavior: "instant" });
      PS.showBand({ start: st.start, end: st.end, color: sec.color, label: "", place: PS.placeText(sec) });
      PS.hideBand(false, 4000);
    };
    attempt();
  }
  if (window === window.top) {
    setTimeout(goToHashSection, 0);
    window.addEventListener("hashchange", goToHashSection);
  }

  // A section ending while the video plays: a note (options: on by
  // default), and a pause there (off by default). The video's sections are
  // read when it starts playing, and again after the menu or a save.
  const sectionWatch = { key: null, sections: [], video: null, last: null, note: true, pause: false, loading: null };
  async function refreshSectionWatch(force = false) {
    const VS = globalThis.VimscopeVideoStamps;
    if (!VS) return;
    const key = VS.videoKey(location.href);
    if (!force && sectionWatch.key === key) return;
    sectionWatch.key = key;
    const [r, st] = await Promise.all([
      send({ type: "vimscope:stamps_get", url: location.href }),
      chrome.storage.local.get([VS.SECTION_END_NOTE_KEY, VS.SECTION_END_PAUSE_KEY]).catch(() => ({}))
    ]);
    sectionWatch.note = st[VS.SECTION_END_NOTE_KEY] !== false;
    sectionWatch.pause = st[VS.SECTION_END_PAUSE_KEY] === true;
    if (sectionWatch.key === key) sectionWatch.sections = r && r.ok ? r.stamps.filter((x) => x.end != null) : [];
  }
  function onSectionTime(event) {
    const video = event.target;
    if (video !== sectionWatch.video) return;
    const t = video.currentTime;
    const last = sectionWatch.last;
    sectionWatch.last = t;
    if (last == null || video.paused || video.seeking || !sectionWatch.sections.length) return;
    // Plain playback only — a jump (seek, a timestamp picked) isn't an end.
    const step = t - last;
    if (step <= 0 || step > Math.max(1.5, 1.2 * (video.playbackRate || 1))) return;
    const VS = globalThis.VimscopeVideoStamps;
    for (const sec of sectionWatch.sections) {
      if (last < sec.end && t >= sec.end && last >= sec.start - 0.3) {
        if (sectionWatch.pause) {
          video.pause();
          try {
            video.currentTime = sec.end;
          } catch {}
        }
        if (sectionWatch.note || sectionWatch.pause) {
          VS?.toast(`■ Section ended${sectionWatch.pause ? " — paused" : ""} · ${VS.timeText(sec)}${sec.label ? " " + sec.label : ""}`, sec.color || VS.DEFAULT_COLOR);
        }
        break;
      }
    }
  }
  if (window === window.top) {
    // play doesn't bubble, but it can be caught on the way down.
    document.addEventListener(
      "play",
      (event) => {
        const video = event.target;
        if (!(video instanceof HTMLMediaElement) || !globalThis.VimscopeVideoStamps) return;
        if (sectionWatch.video !== video) {
          sectionWatch.video?.removeEventListener("timeupdate", onSectionTime);
          sectionWatch.video = video;
          sectionWatch.last = null;
          video.addEventListener("timeupdate", onSectionTime);
        }
        refreshSectionWatch();
      },
      true
    );
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        const VS = globalThis.VimscopeVideoStamps;
        if (area === "local" && VS && (changes[VS.SECTION_END_NOTE_KEY] || changes[VS.SECTION_END_PAUSE_KEY])) refreshSectionWatch(true);
      });
    } catch {}
  }

  // A timestamp bookmark opened: #vimscope-t=START[-END] starts the video
  // there, once it has loaded.
  function seekToHashStamp() {
    const VS = globalThis.VimscopeVideoStamps;
    const stamp = VS && VS.parseStamp(location.href);
    if (!stamp) return;
    let tries = 0;
    const attempt = () => {
      const video = stampVideo();
      if (!video) {
        if (++tries < 60) setTimeout(attempt, 250);
        return;
      }
      try {
        if (Math.abs(video.currentTime - stamp.start) > 0.5) video.currentTime = stamp.start;
        if (video.paused) {
          const p = video.play();
          if (p && p.catch) p.catch(() => {});
        }
      } catch {}
    };
    attempt();
  }
  if (window === window.top) {
    seekToHashStamp();
    window.addEventListener("hashchange", seekToHashStamp);
  }

  // ---------------------------------------------------------------------
  // Key dispatch.

  const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "CapsLock"]);
  let insertMode = false;
  // Keys typed so far toward a multi-key binding ("g" on the way to "g g").
  let pending = [];
  // Vimium-style count prefix ("5j", "3H").
  let count = "";

  // → an action name, "prefix" (seq is the start of a longer binding), or
  // null. An exact match wins over a longer one starting the same way —
  // there's no vim-style timeout to disambiguate; keybindings.html warns
  // about that shadowing instead.
  function lookup(seq) {
    let isPrefix = false;
    for (const { name, tokens } of bindings) {
      if (tokens.length < seq.length) continue;
      if (name.startsWith("site:") && !SM.matchesLocation(siteModes[Number(name.slice(5))], location)) continue;
      let same = true;
      for (let i = 0; i < seq.length; i++) {
        if (tokens[i] !== seq[i]) {
          same = false;
          break;
        }
      }
      if (!same) continue;
      if (tokens.length === seq.length) return name;
      isPrefix = true;
    }
    return isPrefix ? "prefix" : null;
  }

  function consume(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
  }

  // Modes that own the keyboard outright once entered — called by
  // global-hotkeys.js before anything else (bar the picker itself), even
  // ahead of its editable-field check: link hints claim every key until
  // they finish or Esc; insert mode passes every key straight through to
  // the page (untouched, not even stopPropagation'd) until Esc. Returns
  // true if the key belonged to one of them.
  function handleModalKey(event) {
    // The download list sits on top of everything — the e list included,
    // when its downloads are paused from a cancelled save dialog — so it
    // gets the keys first.
    if (downloadList) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) downloadList.handleKey(event, downloadListMove);
      return true;
    }
    // Esc or q while an element mark / bookmark is still being looked for
    // stops looking (and scrolling), handing the page back.
    if (
      elementSearch &&
      (event.key === "Escape" || (event.key === "q" && !event.ctrlKey && !event.altKey && !event.metaKey && !typingInField())) &&
      !findBarOpen
    ) {
      consume(event);
      stopElementSearch(true);
      return true;
    }
    // Esc while a page section waits for its end (g s / S) drops it.
    if (pendingPageSection && event.key === "Escape" && !findBarOpen && !elementBrowser) {
      consume(event);
      pendingPageSection = null;
      showHud("Page section cancelled");
      return true;
    }
    // Esc while a section waits for its end (g r) drops it.
    if (pendingSection && event.key === "Escape" && !findBarOpen) {
      consume(event);
      pendingSection = null;
      showHud("Section cancelled");
      return true;
    }
    if (markPending) {
      consume(event);
      handleMarkKey(event);
      return true;
    }
    if (panel) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) panel.handleKey(event);
      return true;
    }
    if (elementBrowser) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) elementBrowser.handleKey(event);
      return true;
    }
    if (mediaMenu) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) mediaMenu.handleKey(event);
      return true;
    }
    if (marksList) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) marksList.handleKey(event);
      return true;
    }
    if (stampsMenu) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) stampsMenu.handleKey(event);
      return true;
    }
    if (pageSectionsMenu) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) pageSectionsMenu.handleKey(event);
      return true;
    }
    if (textCursor) {
      consume(event);
      textCursor.handleKey(event);
      return true;
    }
    if (siteMode) {
      consume(event);
      if (!MODIFIER_KEYS.has(event.key)) siteMode.handleKey(event);
      return true;
    }
    if (globalThis.VimscopeVomnibar?.isOpen()) {
      globalThis.VimscopeVomnibar.handleKey(event);
      return true;
    }
    if (findBarOpen) {
      handleFindBarKey(event);
      return true;
    }
    if (visual) {
      consume(event);
      handleVisualKey(event);
      return true;
    }
    if (hintState) {
      // Vimscope style: a key that isn't a label key (or Esc, Backspace,
      // Shift, *) closes the labels and goes on to do its usual job.
      if (hintStyle === "vimscope" && hintPassesThrough(event)) {
        exitHints();
        return false;
      }
      consume(event);
      handleHintKey(event);
      return true;
    }
    if (sticky && !insertMode && handleStickyKey(event)) return true;
    // Downloads running: q / Esc pauses them (not while typing in a box).
    if (
      downloadJob &&
      (event.key === "Escape" || (event.key === "q" && !event.ctrlKey && !event.altKey && !event.metaKey)) &&
      !typingInField()
    ) {
      consume(event);
      pauseDownloads();
      return true;
    }
    if (insertMode) {
      if (event.key === "Escape") {
        consume(event);
        insertMode = false;
        hideHud();
      }
      return true;
    }
    return false;
  }

  // What might be open over or beside a text box, that its Escape would
  // close: the box's own list (aria-expanded, aria-controls / aria-owns),
  // ARIA popups (listbox, menu, tooltip, dialog), and the usual class names
  // (suggest, autocomplete, typeahead, popover, mention, "open" dropdowns).
  // Each with a snapshot of how it looks now, for popupClosed().
  const POPUP_SELECTOR = [
    '[role="listbox"]',
    '[role="menu"]',
    '[role="tooltip"]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[aria-expanded="true"]',
    '[data-state="open"]',
    '[class*="suggest" i]',
    '[class*="autocomplete" i]',
    '[class*="typeahead" i]',
    '[class*="popover" i]',
    '[class*="mention" i]',
    '[class*="dropdown" i][class*="open" i]'
  ].join(",");
  function popupShown(p) {
    if (!p || !p.isConnected || p.hidden) return false;
    const r = p.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(p);
    return cs.visibility !== "hidden" && cs.display !== "none" && parseFloat(cs.opacity || "1") > 0.05;
  }
  function popupState(p) {
    return { el: p, expanded: p.getAttribute("aria-expanded"), state: p.getAttribute("data-state"), cls: p.className && p.className.baseVal !== undefined ? p.className.baseVal : p.className };
  }
  function openPopups(box) {
    const found = new Set();
    if (box && box.getAttribute) {
      if (box.getAttribute("aria-expanded") === "true") found.add(box);
      for (const attr of ["aria-controls", "aria-owns"]) {
        for (const id of (box.getAttribute(attr) || "").split(/\s+/).filter(Boolean)) {
          const t = document.getElementById(id);
          if (t) found.add(t);
        }
      }
    }
    try {
      for (const p of document.querySelectorAll(POPUP_SELECTOR)) found.add(p);
    } catch {}
    // Not the box itself or what it's inside (a page-wide [data-state] or
    // a dialog the box lives in counts only if Escape would close it —
    // that's still "something else showing", so those stay).
    return [...found].filter((p) => p === box || (popupShown(p) && !(box && p.contains && p.contains(box) && p.getAttribute("role") !== "dialog"))).map(popupState);
  }
  function popupClosed(snap) {
    const p = snap.el;
    if (!popupShown(p) && p !== document.activeElement) return true;
    if (snap.expanded === "true" && p.getAttribute("aria-expanded") !== "true") return true;
    if (snap.state === "open" && p.getAttribute("data-state") !== "open") return true;
    const cls = p.className && p.className.baseVal !== undefined ? p.className.baseVal : p.className;
    return cls !== snap.cls && /\b(open|show|shown|visible|active|expanded)\b/i.test(snap.cls || "") && !/\b(open|show|shown|visible|active|expanded)\b/i.test(cls || "");
  }

  // Out of a text box, for "Escape always leaves text boxes". First a
  // plain blur that the page hears, so it can undo whatever focusing the
  // box did: YouTube's search box dims the page and puts a layer over it
  // while focused, and takes that away on blur. Leaving with the blur kept
  // from the page left the dim up, with clicks, middle-clicks and f's
  // hints for the videos all blocked by it. Then, for a moment, the page
  // putting the focus back in that box (its blur / focusout handlers do
  // that on some sites, claude.ai's prompt) is undone, this time with the
  // blur stopped on window in the capture phase so those handlers aren't
  // reached — unless it's you (a click, tap or key), which ends that.
  function leaveBox(el, host) {
    const hush = (e) => {
      if (e.target === el || e.target === host) {
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };
    const blurBox = () => {
      if (el && el.blur) el.blur();
      if (host && host !== el && host.blur) host.blur();
    };
    const leaveQuietly = () => {
      for (const t of ["blur", "focusout"]) window.addEventListener(t, hush, true);
      try {
        blurBox();
      } finally {
        for (const t of ["blur", "focusout"]) window.removeEventListener(t, hush, true);
      }
    };
    const until = Date.now() + 300;
    const stop = () => {
      document.removeEventListener("focusin", back, true);
      for (const t of ["pointerdown", "keydown", "touchstart"]) window.removeEventListener(t, mine, true);
    };
    const back = (e) => {
      if (Date.now() > until) return stop();
      if (e.target === host || e.target === el || (host && host.contains && host.contains(e.target))) setTimeout(leaveQuietly, 0);
    };
    const mine = (e) => {
      if (e.isTrusted) stop();
    };
    // Listening before the blur: a page that puts the focus back from
    // inside its blur handler does it straight away.
    document.addEventListener("focusin", back, true);
    for (const t of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(t, mine, true);
    blurBox();
    setTimeout(stop, 350);
  }

  // Escape while typing in a field: leave the field so the page keys work
  // again (Vimium does the same). Deliberately not consumed, and the blur
  // deferred until after the page's own handlers have run — if the site
  // uses that Escape itself (closing an autocomplete dropdown) and says so
  // with preventDefault(), the field keeps focus.
  //
  // With "Escape always leaves text boxes" on (this runs first, on window
  // in the capture phase, before any page listener):
  //   - nothing open beside the box (openPopups()): out of it, and the
  //     site never sees the Escape — claude.ai's prompt box keeps it;
  //   - something open: the site gets the Escape to close it; if that
  //     closed something, you stay in the box (the next Escape leaves),
  //     otherwise out you go.
  function handleEditableEscape(event) {
    if (!enabled || event.key !== "Escape" || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (escapeAlwaysLeaves) {
      let el = document.activeElement;
      while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
      const host = document.activeElement;
      const open = openPopups(el);
      // Nothing else showing — just you in the box: out, and the site
      // never sees this Escape.
      if (!open.length) {
        consume(event);
        leaveBox(el, host);
        return;
      }
      // Something open (suggestions, a menu, a mention picker): the site
      // gets this Escape to close it. If it did, you stay in the box; if
      // nothing closed, out you go.
      // 60 ms: long enough for the site to have closed it (a re-render),
      // short enough not to notice. A timer, not a frame: frames don't run
      // in some states (hidden, headless), timers do.
      setTimeout(() => {
        if (document.activeElement !== host) return; // the site moved the focus itself
        if (open.some(popupClosed)) return;
        leaveBox(el, host);
      }, 60);
      return;
    }
    const el = document.activeElement;
    setTimeout(() => {
      if (!event.defaultPrevented && document.activeElement === el && el.blur) el.blur();
    }, 0);
  }

  function hasPending() {
    return enabled && (pending.length > 0 || count !== "");
  }

  // Normal-mode keys. Returns true if this keystroke was claimed — part of
  // a binding, a binding's prefix, or a count digit. Anything else is left
  // alone entirely so the page sees it as usual.
  function handleKey(event) {
    if (!enabled || MODIFIER_KEYS.has(event.key)) return false;
    if (event.key === "Escape" && find && !pending.length) {
      clearFind();
      consume(event);
      return true;
    }
    const token = km.tokenFromEvent(event);

    // Once a count has started every digit continues it (10j), even with
    // a bare 0 bound; a first digit only starts one if it isn't bound.
    if (!pending.length && /^[0-9]$/.test(token) && (count || (token !== "0" && !lookup([token])))) {
      count += token;
      consume(event);
      return true;
    }

    let seq = [...pending, token];
    let match = lookup(seq);
    if (match === null && pending.length) {
      // "g" then "x": the "g" was a dead end; start over from "x" alone.
      seq = [token];
      match = lookup(seq);
    }
    if (match === null) {
      pending = [];
      count = "";
      return false;
    }

    consume(event);
    if (match === "prefix") {
      pending = seq;
      return true;
    }
    const n = count ? Math.min(parseInt(count, 10), 999) : 1;
    pending = [];
    count = "";
    if (match.startsWith("custom:")) runCommandLine(match.slice("custom:".length));
    else if (match.startsWith("site:")) startSiteMode(Number(match.slice("site:".length)));
    else if (match.startsWith("hints:")) {
      const mode = hintModes[Number(match.slice("hints:".length))];
      if (mode && mode.kinds.length) startHints(mode);
      else showHud("That hint mode has nothing ticked to label");
    }
    else ACTION_HANDLERS[match](n, event);
    return true;
  }

  // True while one of page-nav's own overlays owns the keyboard (keys
  // panel, vomnibar, find bar, visual mode, link hints) — global-hotkeys.js
  // then also keeps the matching keyup/keypress from the page. Insert mode
  // isn't included: passing keys through to the page is its whole point.
  function ownsKeyboard() {
    return !!(markPending || marksList || stampsMenu || pageSectionsMenu || panel || elementBrowser || siteMode || mediaMenu || textCursor || globalThis.VimscopeVomnibar?.isOpen() || findBarOpen || visual || hintState || downloadList);
  }

  globalThis.VimscopePageNav = { handleModalKey, handleEditableEscape, hasPending, handleKey, ownsKeyboard };
})();
