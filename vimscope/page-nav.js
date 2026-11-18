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
  let hintChars = km.DEFAULT_HINT_CHARS;
  let bareTabJumps = true;
  let keymap = km.defaultKeymap();
  // [{ name, tokens }] — the resolved keymap, pre-split into key sequences
  // so the per-keystroke lookup below never re-parses. Leaves out bare
  // 0/$ (firstTabBare/lastTabBare) while that setting is off.
  let bindings = [];

  function rebuildBindings() {
    bindings = Object.entries(keymap)
      .filter(([name]) => bareTabJumps || !km.BARE_TAB_JUMP_ACTIONS.includes(name))
      .map(([name, binding]) => ({ name, tokens: km.splitBinding(binding) }))
      .filter((b) => b.tokens.length);
  }

  function applySettings(result) {
    if (km.ENABLED_KEY in result) enabled = result[km.ENABLED_KEY] !== false;
    if (km.KEYMAP_KEY in result) keymap = km.resolveKeymap(result[km.KEYMAP_KEY]);
    if (km.BARE_TAB_JUMPS_KEY in result) bareTabJumps = result[km.BARE_TAB_JUMPS_KEY] !== false;
    if (km.KEYMAP_KEY in result || km.BARE_TAB_JUMPS_KEY in result) rebuildBindings();
    if (Number.isFinite(result[km.SCROLL_STEP_KEY]) && result[km.SCROLL_STEP_KEY] > 0) {
      scrollStep = result[km.SCROLL_STEP_KEY];
    }
    if (km.SMOOTH_SCROLL_KEY in result) smoothScroll = result[km.SMOOTH_SCROLL_KEY] !== false;
    if (km.HINT_CHARS_KEY in result) {
      // Deduped, lowercase; fewer than 2 distinct characters can't form a
      // hint alphabet at all, so that falls back to the default.
      const chars = [...new Set(String(result[km.HINT_CHARS_KEY] || "").toLowerCase().replace(/\s/g, ""))].join("");
      hintChars = chars.length >= 2 ? chars : km.DEFAULT_HINT_CHARS;
    }
  }

  applySettings({ [km.KEYMAP_KEY]: undefined });
  const SETTINGS_KEYS = [
    km.ENABLED_KEY,
    km.KEYMAP_KEY,
    km.SCROLL_STEP_KEY,
    km.SMOOTH_SCROLL_KEY,
    km.HINT_CHARS_KEY,
    km.BARE_TAB_JUMPS_KEY
  ];
  chrome.storage.local.get(SETTINGS_KEYS).then((result) => applySettings({ [km.KEYMAP_KEY]: undefined, ...result }));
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
    const shadow = hudHost.attachShadow({ mode: "open" });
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
  function showHud(text, sticky) {
    ensureHud();
    hudText.textContent = text;
    hudHost.style.display = "block";
    clearTimeout(hudTimer);
    if (!sticky) hudTimer = setTimeout(hideHud, 2000);
  }

  function hideHud() {
    clearTimeout(hudTimer);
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
    return moved;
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
      keyDownCode = event.code;
      if (!event.repeat) keyTime++;
    },
    true
  );
  window.addEventListener(
    "keyup",
    (event) => {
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

  // continuous: whether holding the key keeps scrolling past `distance`
  // (j/k/h/l/d/u); off for jumps to an edge (gg/G/zH/zL).
  function animateScroll(target, axis, distance, continuous) {
    const key = axis === "y" ? "top" : "left";
    const prop = scrollProp(axis);
    const sign = Math.sign(distance);
    const amount = Math.abs(distance);
    if (!amount) return;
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
      if (!delta) return;
      const before = target[prop];
      target.scrollBy({ [key]: sign * delta, behavior: "instant" });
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
    if (smoothScroll) animateScroll(target, axis, amount, true);
    else target.scrollBy({ [axis === "y" ? "top" : "left"]: amount, behavior: "instant" });
  }

  function scrollToEdge(axis, toEnd, event) {
    const target = findScrollTarget(axis);
    const max = axis === "y" ? target.scrollHeight - target.clientHeight : target.scrollWidth - target.clientWidth;
    const destination = toEnd ? Math.max(0, max) : 0;
    if (smoothScroll) animateScroll(target, axis, destination - target[scrollProp(axis)], false);
    else target.scrollTo({ [axis === "y" ? "top" : "left"]: destination, behavior: "instant" });
  }

  // ---------------------------------------------------------------------
  // Element walking — over open shadow roots too, since plenty of sites'
  // real buttons/links live inside web components.

  const OUR_HOST_IDS = new Set(["vimscope-overlay-host"]);

  function* walkElements(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (OUR_HOST_IDS.has(node.id) || node === hintHost || node === hudHost) continue;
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
        const hit = hitRoot.elementFromPoint(x, y);
        if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { left, top, right, bottom };
      }
    }
    return null;
  }

  function collectHintTargets(kind) {
    const selector = kind === "copy" ? "a[href]" : CLICKABLE_SELECTOR;
    const targets = [];
    const included = new Set();
    for (const el of walkElements(document.documentElement)) {
      if (!el.matches(selector) || el.disabled) continue;
      const rect = visibleHintRect(el);
      if (!rect) continue;
      // A clickable nested inside another one with (near enough) the same
      // box — <a><button>…</button></a>, a role=button div wrapping its
      // own <span tabindex> — is one target on screen; hinting both just
      // stacks two labels on top of each other.
      let ancestor = parentAcrossShadow(el);
      let duplicate = false;
      for (let depth = 0; ancestor && depth < 4; depth++, ancestor = parentAcrossShadow(ancestor)) {
        if (!included.has(ancestor)) continue;
        const a = targets.find((t) => t.el === ancestor).rect;
        duplicate =
          Math.abs(a.left - rect.left) < 4 &&
          Math.abs(a.top - rect.top) < 4 &&
          Math.abs(a.right - rect.right) < 4 &&
          Math.abs(a.bottom - rect.bottom) < 4;
        break;
      }
      if (duplicate) continue;
      included.add(el);
      targets.push({ el, rect });
    }
    return targets;
  }

  // Vimium's own label scheme: prefix-free (no label is the start of
  // another, so a label is complete the moment it's typed — no Enter, no
  // timeout), shortest labels first.
  function hintLabels(count) {
    let labels = [""];
    let offset = 0;
    while (labels.length - offset < count || labels.length === 1) {
      const label = labels[offset++];
      for (const ch of hintChars) labels.push(ch + label);
    }
    labels = labels.slice(offset, offset + count);
    return labels.sort().map((s) => s.split("").reverse().join(""));
  }

  let hintHost = null;
  // { kind: "click" | "newTab" | "copy", typed, hints: [{ el, label, node }] }
  let hintState = null;

  function startHints(kind) {
    const targets = collectHintTargets(kind);
    if (!targets.length) {
      showHud(kind === "copy" ? "No links found" : "Nothing to click here");
      return;
    }
    const labels = hintLabels(targets.length);

    hintHost = document.createElement("div");
    hintHost.style.all = "initial";
    hintHost.style.position = "fixed";
    hintHost.style.inset = "0";
    hintHost.style.zIndex = "2147483647";
    hintHost.style.pointerEvents = "none";
    const shadow = hintHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .hint {
        position: fixed;
        font: bold 11px/1.2 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        text-transform: uppercase;
        color: #1e1e2e;
        background: #f9e2af;
        border: 1px solid #df8e1d;
        border-radius: 3px;
        padding: 0 3px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
        white-space: nowrap;
      }
      .hint.newTab { background: #89dceb; border-color: #04a5e5; }
      .hint.copy { background: #cba6f7; border-color: #8839ef; }
      .typed { opacity: 0.4; }
    `;
    shadow.append(style);

    const hints = targets.map(({ el, rect }, i) => {
      const node = document.createElement("div");
      node.className = `hint ${kind}`;
      node.style.left = `${rect.left}px`;
      node.style.top = `${rect.top}px`;
      shadow.append(node);
      return { el, label: labels[i], node };
    });
    hintState = { kind, typed: "", hints };
    renderHints();
    document.documentElement.append(hintHost);

    const labelsByKind = { click: "Follow link", newTab: "Open in new tab", copy: "Copy link URL" };
    showHud(`${labelsByKind[kind]} — type a hint, Esc to cancel`, true);
    window.addEventListener("wheel", exitHints, { capture: true, passive: true });
    window.addEventListener("resize", exitHints);
    window.addEventListener("blur", exitHints);
  }

  function renderHints() {
    const { typed, hints } = hintState;
    for (const hint of hints) {
      const matches = hint.label.startsWith(typed);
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
    if (hintHost) hintHost.remove();
    hintHost = null;
    hideHud();
    window.removeEventListener("wheel", exitHints, { capture: true });
    window.removeEventListener("resize", exitHints);
    window.removeEventListener("blur", exitHints);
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
    const ch = event.key.length === 1 ? event.key.toLowerCase() : "";
    if (!ch || !hintChars.includes(ch) || event.ctrlKey || event.altKey || event.metaKey) return;
    const typed = hintState.typed + ch;
    const remaining = hintState.hints.filter((h) => h.label.startsWith(typed));
    if (!remaining.length) return;
    if (remaining.length === 1 && remaining[0].label === typed) {
      const { kind } = hintState;
      exitHints();
      activateHint(remaining[0].el, kind);
      return;
    }
    hintState.typed = typed;
    renderHints();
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

  function activateHint(el, kind) {
    const link = el.closest ? el.closest("a[href]") : null;
    if (kind === "copy") {
      copyText(link.href, "Copied link URL");
      return;
    }
    if (kind === "newTab" && link && /^(https?|file|ftp):/.test(link.href)) {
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
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.documentElement.append(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus({ preventScroll: true });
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
  // ? — the page-navigation keys, listed over the page, rebindable from
  // the keyboard: the picker's own ? panel (picker.js's openKeymapPanel()),
  // adapted to these multi-key bindings. Recording works like
  // keybindings.html's: each key appends to the sequence, which saves once
  // you pause (or press Enter). Same warnings as there (keymapWarnings()),
  // same storage — saving goes through chrome.storage, whose onChanged
  // listener above updates `bindings` for this tab and every other one.
  // Moving uses the bindings themselves (so a remapped j/k/gg/G/d/u moves
  // the cursor), plus the arrow keys, which always work. q closes, like
  // the picker's panel (page navigation has no quit action of its own to
  // go through). Owns the keyboard until closed, via handleModalKey().

  const PANEL_COMMIT_DELAY_MS = 800;
  let panelHost = null;
  let panel = null;

  function openKeymapPanel() {
    const triggerKeys = Object.keys(km.PICKER_TRIGGER_DEFAULTS);
    chrome.storage.local.get([km.KEYMAP_KEY, ...triggerKeys]).then((result) => {
      if (panel) return;
      const triggerValues = triggerKeys.map((k) => result[k] || km.PICKER_TRIGGER_DEFAULTS[k]);
      buildKeymapPanel(km.resolveKeymap(result[km.KEYMAP_KEY]), triggerValues);
    });
  }

  function buildKeymapPanel(keymap, triggerValues) {
    const defaults = km.defaultKeymap();
    panelHost = document.createElement("div");
    panelHost.style.all = "initial";
    panelHost.style.position = "fixed";
    panelHost.style.inset = "0";
    panelHost.style.zIndex = "2147483647";
    const shadow = panelHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .backdrop {
        position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
        background: rgba(17, 17, 27, 0.6);
        font: 13px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        color: #cdd6f4;
      }
      .box {
        background: #1e1e2e; border: 1px solid #45475a; border-radius: 8px; padding: 12px 14px;
        width: min(640px, 92vw); max-height: 80vh; display: flex; flex-direction: column;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
      }
      .title, .help, .search, .notice { flex: none; }
      .title { font-weight: bold; }
      .help { opacity: 0.55; font-size: 0.85em; margin: 2px 0 8px; }
      .list {
        overflow-y: auto; flex: 1; min-height: 0;
        scrollbar-width: thin; scrollbar-color: #45475a transparent;
      }
      .group { font-size: 0.8em; opacity: 0.55; margin: 8px 0 2px; padding: 0 6px; }
      .row { display: flex; gap: 12px; align-items: center; padding: 3px 6px; border-radius: 4px; cursor: pointer; }
      .row.active { background: #313244; }
      .label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .key { flex: none; min-width: 7em; text-align: right; color: #f9e2af; white-space: pre; }
      .key.unbound { color: #6c7086; }
      .key.warn { color: #f38ba8; }
      .key.recording { color: #89b4fa; }
      .notice { font-size: 0.85em; margin-top: 8px; min-height: 1.2em; color: #f9e2af; white-space: pre-line; }
      .search {
        margin: 0 0 6px; padding: 3px 6px; border: 1px solid #45475a; border-radius: 4px;
        white-space: pre; overflow: hidden; text-overflow: ellipsis;
      }
      .search.editing { border-color: #89b4fa; }
      .empty { padding: 3px 6px; opacity: 0.5; }
      [hidden] { display: none !important; }
    `;
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    const box = document.createElement("div");
    box.className = "box";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = "Page navigation keys";
    const help = document.createElement("div");
    help.className = "help";
    help.textContent = "j/k or ↑/↓ move · / search · Enter rebind · Backspace unbind · r reset · q/Esc close";
    const searchEl = document.createElement("div");
    searchEl.className = "search";
    searchEl.hidden = true;
    const list = document.createElement("div");
    list.className = "list";
    const emptyEl = document.createElement("div");
    emptyEl.className = "empty";
    emptyEl.textContent = "No matching keys";
    emptyEl.hidden = true;
    const noticeEl = document.createElement("div");
    noticeEl.className = "notice";

    let group = null;
    let heading = null;
    const rows = km.ACTIONS.map((action, i) => {
      if (action.group !== group) {
        group = action.group;
        heading = document.createElement("div");
        heading.className = "group";
        heading.textContent = group;
        list.append(heading);
      }
      const row = document.createElement("div");
      row.className = "row";
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = action.label;
      const key = document.createElement("span");
      key.className = "key";
      row.append(label, key);
      row.addEventListener("mousedown", (event) => event.preventDefault());
      row.addEventListener("click", () => {
        stopRecording();
        panel.cursor = i;
        paintPanel();
      });
      row.addEventListener("dblclick", () => {
        panel.cursor = i;
        startRecording();
      });
      list.append(row);
      return { row, key, heading };
    });
    list.append(emptyEl);

    box.append(title, help, searchEl, list, noticeEl);
    backdrop.append(box);
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) closeKeymapPanel();
    });
    shadow.append(style, backdrop);
    document.documentElement.append(panelHost);
    panel = {
      keymap,
      defaults,
      triggerValues,
      rows,
      noticeEl,
      searchEl,
      emptyEl,
      cursor: 0,
      recorded: null,
      commitTimer: null,
      pending: [],
      notice: "",
      // "/" search, typed by hand into `query` like the picker panel's —
      // see handlePanelSearchKey(). `visible` holds the indices of the
      // rows that match, in order; movement only walks those.
      query: "",
      searching: false,
      visible: km.ACTIONS.map((_, i) => i)
    };
    paintPanel();
  }

  // Every whitespace-separated word of the query has to appear somewhere
  // in the action's label, group or current binding (case-insensitive).
  function applyPanelQuery() {
    const words = panel.query.toLowerCase().split(/\s+/).filter(Boolean);
    panel.visible = [];
    km.ACTIONS.forEach((action, i) => {
      const haystack = `${action.label} ${action.group} ${panel.keymap[action.name] || ""}`.toLowerCase();
      if (words.every((w) => haystack.includes(w))) panel.visible.push(i);
    });
    if (!panel.visible.includes(panel.cursor) && panel.visible.length) panel.cursor = panel.visible[0];
  }

  function paintPanel() {
    const { keymap, defaults, rows, noticeEl, searchEl, emptyEl, visible, query, searching } = panel;
    const warnings = km.keymapWarnings(keymap, panel.triggerValues);
    const warned = new Set(warnings.flatMap((w) => w.names));
    const shown = new Set(visible);
    const shownHeadings = new Set(visible.map((i) => rows[i].heading));
    rows.forEach(({ row, heading }, i) => {
      row.hidden = !shown.has(i);
      heading.hidden = !shownHeadings.has(heading);
    });
    emptyEl.hidden = visible.length > 0;
    searchEl.hidden = !searching && !query;
    searchEl.classList.toggle("editing", searching);
    const total = km.ACTIONS.length;
    searchEl.textContent = searching
      ? `/${query}▏  ${visible.length} of ${total} · Enter keep · Esc clear`
      : `/${query}  ${visible.length} of ${total} · / edit · Esc clear`;
    km.ACTIONS.forEach((action, i) => {
      const { row, key } = rows[i];
      const active = i === panel.cursor;
      row.classList.toggle("active", active);
      if (active && panel.recorded) {
        key.className = "key recording";
        key.textContent = panel.recorded.length ? `${panel.recorded.join(" ")} …` : "press keys… (Esc cancels)";
        return;
      }
      const binding = keymap[action.name];
      const changed = binding !== defaults[action.name];
      key.className = `key${binding ? "" : " unbound"}${warned.has(action.name) ? " warn" : ""}`;
      key.textContent = (binding || "(unbound)") + (changed ? `  (default ${defaults[action.name] || "none"})` : "");
    });
    noticeEl.textContent = panel.notice || warnings.map((w) => `⚠ ${w.text}`).join("\n");
    if (shown.has(panel.cursor)) rows[panel.cursor].row.scrollIntoView({ block: "nearest" });
  }

  function setPanelBinding(binding) {
    const name = km.ACTIONS[panel.cursor].name;
    panel.keymap = { ...panel.keymap, [name]: binding };
    panel.notice = "";
    km.saveKeymap(panel.keymap);
    paintPanel();
  }

  function startRecording() {
    panel.recorded = [];
    panel.notice = "";
    paintPanel();
  }

  function stopRecording() {
    clearTimeout(panel.commitTimer);
    panel.recorded = null;
  }

  function commitRecording() {
    const recorded = panel.recorded;
    stopRecording();
    if (recorded && recorded.length) setPanelBinding(recorded.join(" "));
    else paintPanel();
  }

  // Moves through the rows the search leaves showing.
  function movePanel(delta) {
    const { visible } = panel;
    if (!visible.length) return;
    const at = Math.max(0, visible.indexOf(panel.cursor));
    panel.cursor = visible[Math.max(0, Math.min(visible.length - 1, at + delta))];
    panel.notice = "";
    paintPanel();
  }

  function setPanelQuery(text) {
    panel.query = text;
    panel.notice = "";
    applyPanelQuery();
    paintPanel();
  }

  // While typing a search: printable keys go into the query, Enter keeps
  // the filter and goes back to moving/rebinding, Esc drops it.
  function handlePanelSearchKey(event) {
    const k = event.key;
    if (k === "Escape") {
      panel.searching = false;
      return setPanelQuery("");
    }
    if (k === "Enter") {
      panel.searching = false;
      return paintPanel();
    }
    if (k === "ArrowDown" || (event.ctrlKey && (k === "j" || k === "n"))) return movePanel(1);
    if (k === "ArrowUp" || (event.ctrlKey && (k === "k" || k === "p"))) return movePanel(-1);
    if (k === "Backspace") {
      if (!panel.query) {
        panel.searching = false;
        return paintPanel();
      }
      return setPanelQuery(event.ctrlKey ? panel.query.replace(/\S*\s*$/, "") : panel.query.slice(0, -1));
    }
    if (event.ctrlKey && k === "u") return setPanelQuery("");
    if (event.ctrlKey && k === "w") return setPanelQuery(panel.query.replace(/\S*\s*$/, ""));
    if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) setPanelQuery(panel.query + k);
  }

  function closeKeymapPanel() {
    if (!panel) return;
    clearTimeout(panel.commitTimer);
    panel = null;
    panelHost.remove();
    panelHost = null;
  }

  function handlePanelKey(event) {
    if (MODIFIER_KEYS.has(event.key)) return;
    if (panel.searching) return handlePanelSearchKey(event);
    if (panel.recorded) {
      if (event.key === "Escape") {
        stopRecording();
        paintPanel();
        return;
      }
      if (event.key === "Enter" && panel.recorded.length) {
        commitRecording();
        return;
      }
      if ((event.key === "Backspace" || event.key === "Delete") && !panel.recorded.length) {
        stopRecording();
        setPanelBinding("");
        return;
      }
      panel.recorded.push(km.tokenFromEvent(event));
      clearTimeout(panel.commitTimer);
      panel.commitTimer = setTimeout(commitRecording, PANEL_COMMIT_DELAY_MS);
      paintPanel();
      return;
    }

    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === "Escape") return panel.query ? setPanelQuery("") : closeKeymapPanel();
    if (plain && event.key === "q") return closeKeymapPanel();
    if (plain && event.key === "/") {
      panel.searching = true;
      panel.pending = [];
      panel.notice = "";
      return paintPanel();
    }
    const hasRow = panel.visible.includes(panel.cursor);
    if (event.key === "Enter") return hasRow && startRecording();
    if (event.key === "Backspace" || event.key === "Delete") return hasRow && setPanelBinding("");
    if (plain && event.key === "r") return hasRow && setPanelBinding(panel.defaults[km.ACTIONS[panel.cursor].name]);
    if (event.key === "ArrowDown") return movePanel(1);
    if (event.key === "ArrowUp") return movePanel(-1);

    // Movement through the (live) page bindings, sequences included.
    const seq = [...panel.pending, km.tokenFromEvent(event)];
    const match = lookup(seq);
    if (match === "prefix") {
      panel.pending = seq;
      return;
    }
    panel.pending = [];
    const moves = {
      scrollDown: 1,
      scrollUp: -1,
      scrollHalfDown: 10,
      scrollHalfUp: -10,
      scrollToTop: -km.ACTIONS.length,
      scrollToBottom: km.ACTIONS.length
    };
    if (match in moves) movePanel(moves[match]);
    else if (match === "keymapPanel") closeKeymapPanel();
  }

  // ---------------------------------------------------------------------
  // Tabs, clipboard and the vomnibar — the work happens in background.js
  // (tab APIs, the offscreen clipboard read) and vomnibar.js.

  function send(message) {
    return chrome.runtime.sendMessage(message).catch(() => null);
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
    send({ type: "vimscope:open_url", url: parse ? parse(text) : text, newTab });
  }

  async function toggleMute() {
    const response = await send({ type: "vimscope:toggle_mute" });
    if (response?.ok) showHud(response.muted ? "Tab muted" : "Tab unmuted");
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
    const shadow = findHost.attachShadow({ mode: "open" });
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
    findInput = document.createElement("input");
    findInput.spellcheck = false;
    findInput.autocomplete = "off";
    findInput.addEventListener("input", () => runFind(findInput.value));
    findCount = document.createElement("span");
    findCount.className = "count";
    bar.append(prefix, findInput, findCount);
    shadow.append(style, bar);
    document.documentElement.append(findHost);
  }

  function collectFindRanges(query) {
    const caseSensitive = /[A-Z]/.test(query);
    const needle = caseSensitive ? query : query.toLowerCase();
    const ranges = [];
    const visible = new Map();
    const root = document.body || document.documentElement;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || parent.closest("script, style, noscript, template, textarea")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    for (let node = walker.nextNode(); node && ranges.length < MAX_FIND_MATCHES; node = walker.nextNode()) {
      const text = caseSensitive ? node.data : node.data.toLowerCase();
      let i = text.indexOf(needle);
      if (i < 0) continue;
      const el = node.parentElement;
      if (!visible.has(el)) visible.set(el, el.checkVisibility ? el.checkVisibility() : !!el.getClientRects().length);
      if (!visible.get(el)) continue;
      while (i >= 0) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + needle.length);
        ranges.push(range);
        i = text.indexOf(needle, i + needle.length);
      }
    }
    return ranges;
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
    const rect = range.getBoundingClientRect();
    if (rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth) return;
    range.startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
  }

  // Live, while typing: start from the first match at or below the top of
  // the viewport, so the page doesn't jump back to the top.
  function runFind(query) {
    if (!query) {
      find = { query: "", ranges: [], index: 0 };
      paintFind();
      return;
    }
    const ranges = collectFindRanges(query);
    let index = ranges.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    if (index < 0) index = 0;
    find = { query, ranges, index };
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

  function startFind() {
    ensureFindBar();
    findHost.style.display = "block";
    findBarOpen = true;
    findInput.value = "";
    findCount.textContent = "";
    findInput.focus();
  }

  function closeFindBar(keep) {
    findBarOpen = false;
    findHost.style.display = "none";
    findInput.blur();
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
      showHud("No find query — press s to find");
      return;
    }
    // The page changed underneath (matches removed or re-rendered): look
    // again before stepping.
    if (!find.ranges.length || find.ranges.some((r) => !r.startContainer.isConnected)) {
      find.ranges = collectFindRanges(find.query);
      find.index = 0;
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
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      closeFindBar(event.key === "Enter");
    } else if (findHost.shadowRoot.activeElement !== findInput) {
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

  function scrollSelectionFocusIntoView() {
    const selection = window.getSelection();
    if (!selection.focusNode) return;
    const range = document.createRange();
    range.setStart(selection.focusNode, selection.focusOffset);
    let rect = range.getBoundingClientRect();
    const el = selection.focusNode.nodeType === Node.TEXT_NODE ? selection.focusNode.parentElement : selection.focusNode;
    if (!rect.height && el) rect = el.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > innerHeight) el?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    linkHints: () => startHints("click"),
    linkHintsNewTab: () => startHints("newTab"),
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
    newTab: () => send({ type: "vimscope:new_tab" }),
    duplicateTab: () => send({ type: "vimscope:duplicate_tab" }),
    closeTab: (n) => send({ type: "vimscope:close_current_tab", count: n }),
    restoreTab: (n) => send({ type: "vimscope:restore_tab", count: n }),
    toggleMute: () => toggleMute(),
    searchTabs: () => vomnibar({ mode: "tabs" }),
    openUrlNewTab: () => vomnibar({ mode: "omni", newTab: true }),
    openBookmarkNewTab: () => vomnibar({ mode: "bookmarks", newTab: true }),
    searchHistory: () => vomnibar({ mode: "history" }),
    editUrl: () => vomnibar({ mode: "omni", query: location.href }),
    editUrlNewTab: () => vomnibar({ mode: "omni", newTab: true, query: location.href }),
    openClipboard: () => openClipboard(false),
    openClipboardNewTab: () => openClipboard(true),
    find: () => startFind(),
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
    keymapPanel: () => openKeymapPanel()
  };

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
    if (panel) {
      consume(event);
      handlePanelKey(event);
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
      consume(event);
      handleHintKey(event);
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

  // Escape while typing in a field: leave the field so the page keys work
  // again (Vimium does the same). Deliberately not consumed, and the blur
  // deferred until after the page's own handlers have run — if the site
  // uses that Escape itself (closing an autocomplete dropdown) and says so
  // with preventDefault(), the field keeps focus.
  function handleEditableEscape(event) {
    if (!enabled || event.key !== "Escape" || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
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
    ACTION_HANDLERS[match](n, event);
    return true;
  }

  // True while one of page-nav's own overlays owns the keyboard (keys
  // panel, vomnibar, find bar, visual mode, link hints) — global-hotkeys.js
  // then also keeps the matching keyup/keypress from the page. Insert mode
  // isn't included: passing keys through to the page is its whole point.
  function ownsKeyboard() {
    return !!(panel || globalThis.VimscopeVomnibar?.isOpen() || findBarOpen || visual || hintState);
  }

  globalThis.VimscopePageNav = { handleModalKey, handleEditableEscape, hasPending, handleKey, ownsKeyboard };
})();
