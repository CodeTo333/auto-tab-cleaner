(function () {
  if (window.__vimscopeOverlay) {
    return;
  }

  // Shared by both: the in-page box (Vimscope's own pages) and the frame
  // (websites).
  function pageTransitions(isOpen) {
    // Off by default (options page: vimscopeSkipPageTransitions), in case
    // ending a page's animation upsets some page.
    // Read on the first open, not as every page loads.
    let skipTransitionsOn = false;
    let loaded = false;
    function load() {
      if (loaded) return;
      loaded = true;
      try {
        chrome.storage.local.get("vimscopeSkipPageTransitions").then((r) => (skipTransitionsOn = r.vimscopeSkipPageTransitions === true), () => {});
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "local" && changes.vimscopeSkipPageTransitions) {
            skipTransitionsOn = changes.vimscopeSkipPageTransitions.newValue === true;
            if (skipTransitionsOn && isOpen()) watch();
          }
        });
      } catch (err) {}
    }
    // A page's View Transition draws snapshots of the page above
    // everything, the top layer included, for as long as it runs. YouTube
    // starts one as it loads (startViewTransition(loadPage), about a
    // second), so a picker opened then had the player over it until the
    // transition ended (found by probing a real hard reload: hit-testing
    // only reached <html> for that second, and the transition's end was
    // the moment the picker came back). Skipping it ends the page's
    // animation at once, the page in its final state; done on open, and
    // every frame while open, for one started later.
    function skip() {
      load();
      if (!skipTransitionsOn) return;
      try {
        const vt = document.activeViewTransition;
        if (vt) vt.skipTransition();
      } catch (err) {
        // A browser without document.activeViewTransition.
      }
    }
    let transitionFrame = 0;
    function watch() {
      load();
      cancelAnimationFrame(transitionFrame);
      if (!skipTransitionsOn) return;
      const tick = () => {
        if (!isOpen() || !skipTransitionsOn) return;
        skip();
        transitionFrame = requestAnimationFrame(tick);
      };
      transitionFrame = requestAnimationFrame(tick);
    }

    return { skip, watch, stop: () => cancelAnimationFrame(transitionFrame) };
  }

  function build() {
    const host = document.createElement("div");
    host.id = "vimscope-overlay-host";
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    host.style.display = "none";
    // In the browser's top layer while open (a manual popover), where no
    // z-index can reach: YouTube's player puts parts of itself there (and
    // fullscreen is there), and they drew over the picker. The top layer
    // stacks in the order things were shown, so it's raised again when the
    // page goes fullscreen. Inline styles above beat the popover's own
    // (border, padding, background, sizing). Without popover support it's
    // the z-index alone, as before.
    const canPopover = typeof host.showPopover === "function";
    if (canPopover) host.setAttribute("popover", "manual");

    const shadow = host.attachShadow({ mode: "open" });
    window.VimscopePicker.setHTML(
      shadow,
      `
      <style>${globalThis.VimscopeOverlayCSS || ""}</style>
      <div class="backdrop">
        <div class="card" tabindex="-1"></div>
      </div>
    `
    );

    document.documentElement.appendChild(host);

    const backdrop = shadow.querySelector(".backdrop");
    const card = shadow.querySelector(".card");

    let picker = null;
    let currentMode = null;

    function isOpen() {
      return host.style.display !== "none";
    }

    function open(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial) {
      currentMode = mode;
      picker?.destroy();
      picker = window.VimscopePicker.createPicker({
        container: card,
        mode,
        windowId,
        onRequestClose: close,
        displayType: "overlay",
        startInSearch,
        startInInsert,
        bookmarkPage,
        initial,
        onOpenMode: (nextMode, opts) => open(nextMode, windowId, false, false, opts.bookmarkPage)
      });
      host.style.display = "block";
      skipPageTransition();
      raise();
      card.focus();
      startGuard();
    }

    const transitions = pageTransitions(() => isOpen());
    const skipPageTransition = transitions.skip;
    const watchTransitions = transitions.watch;

    function raise() {
      if (!canPopover) return;
      try {
        if (host.matches(":popover-open")) host.hidePopover();
        host.showPopover();
        raisedOver = topLayerOthers();
      } catch (err) {
        // Not connected (the page replaced <html>'s children), say: the
        // z-index still applies.
      }
    }
    // Fullscreen entered (or left) while open: back on top, keys still here.
    document.addEventListener("fullscreenchange", () => {
      if (!isOpen()) return;
      raise();
      refocus();
    });

    function refocus() {
      picker ? picker.focus() : card.focus();
    }

    // The top layer stacks in the order things are shown, so anything the
    // page shows there after the picker opened — YouTube's player as it
    // starts up on a page that's still loading — lands above it. While
    // it's open this puts it back on top whenever that happens: at once
    // for a popover (its toggle event) or a video starting, and every
    // 400 ms for the rest (a modal dialog, one inside a shadow root, the
    // page throwing the host out of the document). Checked by what's in
    // the top layer now that wasn't when it was last raised, and by what's
    // actually under the middle of the card.
    function topLayerOthers() {
      const found = new Set();
      for (const sel of [":popover-open", "dialog:modal", ":fullscreen"]) {
        try {
          for (const el of document.querySelectorAll(sel)) if (el !== host) found.add(el);
        } catch (err) {
          // A selector this browser doesn't know.
        }
      }
      return found;
    }
    let guardTimer = null;
    let raisedOver = new Set();
    function onTop() {
      // A page's modal dialog makes everything outside it inert, which
      // hit-testing skips: what's under the card is always the dialog, so
      // the check would raise forever. The raise over a newly shown one
      // (topLayerOthers) still happens, and keys reach the picker through
      // global-hotkeys.js's window listener, not focus.
      try {
        if (document.querySelector("dialog:modal")) return true;
      } catch (err) {}
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return true;
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 40));
      return !el || el === host;
    }
    function guard() {
      if (!isOpen()) return stopGuard();
      skipPageTransition();
      let lost = false;
      if (!host.isConnected) {
        (document.documentElement || document).appendChild(host);
        lost = true;
      } else if (canPopover && !host.matches(":popover-open")) {
        lost = true;
      } else {
        const now = topLayerOthers();
        for (const el of now) if (!raisedOver.has(el)) lost = true;
        if (!lost && !onTop()) lost = true;
      }
      if (lost) {
        raise();
        refocus();
      }
    }
    const onPageToggle = (event) => {
      if (event.target !== host && event.newState === "open" && isOpen()) setTimeout(guard, 0);
    };
    const onMediaStart = () => isOpen() && setTimeout(guard, 0);
    function startGuard() {
      stopGuard();
      raisedOver = topLayerOthers();
      guardTimer = setInterval(guard, 400);
      watchTransitions();
      document.addEventListener("toggle", onPageToggle, true);
      document.addEventListener("playing", onMediaStart, true);
    }
    function stopGuard() {
      transitions.stop();
      clearInterval(guardTimer);
      guardTimer = null;
      document.removeEventListener("toggle", onPageToggle, true);
      document.removeEventListener("playing", onMediaStart, true);
    }

    function close() {
      stopGuard();
      try {
        if (canPopover && host.matches(":popover-open")) host.hidePopover();
      } catch (err) {}
      host.style.display = "none";
      picker?.destroy();
      picker = null;
      currentMode = null;
    }

    function toggle(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial) {
      if (isOpen() && currentMode === mode) {
        close();
      } else {
        open(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial);
      }
    }

    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) close();
    });

    // Exposed for blank.html's repeated post-load refocus attempts (see
    // blank.js) — re-asserts focus on whichever element the currently open
    // picker itself considers its real focus target (see createPicker()'s
    // own returned focus(), which knows about insert/search mode).
    function focus() {
      picker?.focus();
    }

    // Called by global-hotkeys.js's own window-capture keydown listener
    // whenever the panel's open, instead of relying on the event's native
    // bubble path (which that listener has already stopPropagation()'d
    // away, precisely so another extension's own document-level listener —
    // Vimium's hjkl/gg handler, reported live — never gets a look at it
    // first). Just forwards to whichever picker is actually open; a no-op
    // if somehow called with none (shouldn't happen, since the caller only
    // calls this after its own isOpen() check already passed).
    function handleKeydown(event) {
      if (!globalThis.VimscopeKeys.isReal(event)) return;
      picker?.handleGlobalKeydown(event);
    }

    // Open, and its picker loaded and taking keys.
    function isReady() {
      return isOpen() && (!picker || !picker.isReady || picker.isReady());
    }

    // Keys typed while it was on its way (global-hotkeys.js held them —
    // a heavy page can take a moment to open it): played into it in order,
    // as if typed now. Each goes to the picker as a keydown; one it
    // doesn't take (a letter while you're in its search box) is typed into
    // the box it focused, as the browser would have — characters, and
    // Backspace / Delete.
    function replay(keys) {
      for (const k of keys) {
        if (!isOpen()) return;
        // Vimscope's own: marked, so handleKeydown takes it as real.
        const ev = globalThis.VimscopeKeys.ownKey(new KeyboardEvent("keydown", {
          key: k.key,
          code: k.code,
          shiftKey: k.shiftKey,
          ctrlKey: k.ctrlKey,
          altKey: k.altKey,
          metaKey: k.metaKey,
          bubbles: true,
          cancelable: true,
          composed: true
        }));
        handleKeydown(ev);
        if (ev.defaultPrevented) continue;
        let el = shadow.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        if (!el || !(el.tagName === "INPUT" || el.tagName === "TEXTAREA") || k.ctrlKey || k.metaKey || k.altKey) continue;
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? start;
        if (k.key.length === 1) el.setRangeText(k.key, start, end, "end");
        else if (k.key === "Backspace") el.setRangeText("", start === end ? Math.max(0, start - 1) : start, end, "end");
        else if (k.key === "Delete") el.setRangeText("", start, start === end ? Math.min(el.value.length, end + 1) : end, "end");
        else continue;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: k.key.length === 1 ? k.key : null, inputType: k.key.length === 1 ? "insertText" : "deleteContentBackward" }));
      }
    }

    return { toggle, close, isOpen, isReady, replay, focus, handleKeydown };
  }

  // ---- On a website: a frame of Vimscope's own ----------------------
  // Tabs mode, bookmarks mode and the vomnibar show your tabs, bookmarks,
  // history and other tabs' text. Drawn into the page itself, the page's
  // own scripts could read all of it, and see what you type. So on a
  // website they run in frame.html, a page of Vimscope's, in a frame over
  // the page (the way Vimium shows its vomnibar): another origin, so the
  // page can't see into it, and keys typed there never reach the page.
  //
  // - The frame is in a closed shadow root, and its address carries a
  //   one-time code; the frame only shows anything once it has connected
  //   back to this script with that code (a private port: chrome.tabs.
  //   connect, not postMessage, which the page could hear and fake). A
  //   page that frames frame.html itself gets an empty frame.
  // - frame.html is web-accessible only at a random address that changes
  //   each session (use_dynamic_url), so a site can't probe for Vimscope.
  // - If the page takes focus back while it's open, the keys still come
  //   here first (global-hotkeys.js's listener, the first one on the
  //   page) and are passed on to the frame — the page never sees them.
  // - The frame navigated away or gone: the port drops and the frame is
  //   thrown out (made again on the next open).
  // - No frame after a few seconds (a page that blocks it): the picker
  //   opens in a window of its own instead.
  const FRAME_CONNECT_MS = 4000;
  function frameHost() {
    let host = null;
    let iframe = null;
    let port = null;
    let token = "";
    let pending = null; // the open message, till the frame's connected
    let shown = null; // "picker" | "vomnibar" | null
    let ready = false;
    let lastOpen = null;
    let returnFocus = null;
    let connectTimer = null;
    const canPopover = typeof HTMLElement.prototype.showPopover === "function";

    function make() {
      if (host && host.isConnected && iframe) return;
      host?.remove();
      host = document.createElement("div");
      host.style.all = "initial";
      host.style.position = "fixed";
      host.style.inset = "0";
      host.style.zIndex = "2147483647";
      host.style.display = "none";
      // The same, explicit scheme as frame.html: the browser paints a frame
      // whose scheme differs from its element's solid white (on a dark-mode
      // site like GitHub, "normal" came out dark here, light in the frame,
      // and the page went grey behind the picker).
      host.style.colorScheme = "light";
      if (canPopover) host.setAttribute("popover", "manual");
      const shadow = host.attachShadow({ mode: "closed" });
      iframe = document.createElement("iframe");
      token = crypto.randomUUID();
      iframe.src = chrome.runtime.getURL("frame.html") + "#" + token;
      iframe.setAttribute("allow", "clipboard-read; clipboard-write");
      iframe.style.cssText =
        "all: initial; display: block; position: fixed; inset: 0; width: 100%; height: 100%; border: 0; margin: 0; padding: 0; background: transparent; color-scheme: light;";
      shadow.append(iframe);
      (document.documentElement || document).appendChild(host);
    }

    chrome.runtime.onConnect.addListener((p) => {
      if (p.name !== "vimscope-frame" || !p.sender || p.sender.id !== chrome.runtime.id) return;
      const hello = (m) => {
        p.onMessage.removeListener(hello);
        if (!m || m.hello !== token || !token || port) return p.disconnect();
        port = p;
        clearTimeout(connectTimer);
        p.onMessage.addListener(fromFrame);
        p.onDisconnect.addListener(() => {
          if (port !== p) return;
          port = null;
          gone();
        });
        if (pending) p.postMessage(pending);
        pending = null;
      };
      p.onMessage.addListener(hello);
    });

    function fromFrame(m) {
      if (!m) return;
      if (m.ready) {
        ready = true;
        // Keys held while it opened (global-hotkeys.js) go in first; then
        // the frame plays the ones typed into it meanwhile.
        globalThis.__vimscopeHeld?.flush();
        send({ heldDone: true });
      }
      if (m.closed) hide();
      if (m.mode && lastOpen) lastOpen.mode = m.mode;
      if (m.tutorKey) globalThis.__vimscopeTutor?.tell(m.tutorKey);
    }

    // The frame's gone (navigated away, crashed): out, made again next time.
    function gone() {
      hide();
      host?.remove();
      host = iframe = null;
      token = "";
    }

    function send(m) {
      if (port) port.postMessage(m);
      else if (m.open) pending = m;
    }

    function show(kind, payload) {
      make();
      if (!shown) {
        let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        returnFocus = el && el !== document.body ? el : null;
      }
      shown = kind;
      ready = false;
      lastOpen = { kind, ...payload };
      host.style.display = "block";
      raise();
      startGuard();
      send({ open: lastOpen });
      if (!port) {
        clearTimeout(connectTimer);
        connectTimer = setTimeout(() => {
          if (port || !shown) return;
          const failed = lastOpen;
          gone();
          if (failed.kind === "picker") chrome.runtime.sendMessage({ type: "vimscope:frame_failed", open: failed }).catch(() => {});
        }, FRAME_CONNECT_MS);
      }
      focusFrame();
    }

    function focusFrame() {
      // Not in a tab you've moved away from (see hide()).
      if (!iframe || document.visibilityState !== "visible") return;
      try {
        iframe.focus();
      } catch (err) {}
      send({ focus: true });
    }

    // Closed from here (the toggle key again, or the page): the frame
    // closes its picker too.
    function close() {
      send({ close: true });
      hide();
    }

    function hide() {
      if (!shown) return;
      shown = null;
      ready = false;
      pending = null;
      clearTimeout(connectTimer);
      stopGuard();
      if (host) {
        try {
          if (canPopover && host.matches(":popover-open")) host.hidePopover();
        } catch (err) {}
        host.style.display = "none";
      }
      try {
        iframe?.blur();
      } catch (err) {}
      // Back where you were on the page — only if you're still looking at
      // it, and never window.focus(): with the key press that closed it
      // (Enter on another tab), that brings this tab back to the front.
      const back = returnFocus;
      returnFocus = null;
      try {
        if (document.visibilityState === "visible" && back && back.isConnected) back.focus({ preventScroll: true });
      } catch (err) {}
    }

    // A key that reached the page while it's open (the page took focus):
    // the page doesn't get it — it goes to the frame, and focus goes back.
    function forwardKey(event) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      if (["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"].includes(event.key)) return;
      send({ replay: [{ key: event.key, code: event.code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey }] });
      focusFrame();
    }

    // ---- Kept on top (the same rules as the in-page box above) ----
    function raise() {
      if (!canPopover || !host) return;
      try {
        if (host.matches(":popover-open")) host.hidePopover();
        host.showPopover();
        raisedOver = topLayerOthers();
      } catch (err) {}
    }
    function topLayerOthers() {
      const found = new Set();
      for (const sel of [":popover-open", "dialog:modal", ":fullscreen"]) {
        try {
          for (const el of document.querySelectorAll(sel)) if (el !== host) found.add(el);
        } catch (err) {}
      }
      return found;
    }
    let raisedOver = new Set();
    let guardTimer = null;
    function onTop() {
      try {
        if (document.querySelector("dialog:modal")) return true;
      } catch (err) {}
      const w = window.innerWidth, h = window.innerHeight;
      if (!w || !h) return true;
      const el = document.elementFromPoint(w / 2, h / 2);
      return !el || el === host;
    }
    function guard() {
      if (!shown || !host) return stopGuard();
      let lost = false;
      if (!host.isConnected) {
        (document.documentElement || document).appendChild(host);
        lost = true;
      } else if (canPopover && !host.matches(":popover-open")) lost = true;
      else {
        for (const el of topLayerOthers()) if (!raisedOver.has(el)) lost = true;
        if (!lost && !onTop()) lost = true;
      }
      if (lost) {
        raise();
        focusFrame();
      }
    }
    const onPageToggle = (event) => {
      if (event.target !== host && event.newState === "open" && shown) setTimeout(guard, 0);
    };
    const onMediaStart = () => shown && setTimeout(guard, 0);
    const onFullscreen = () => {
      if (!shown) return;
      raise();
      focusFrame();
    };
    const transitions = pageTransitions(() => !!shown);
    function startGuard() {
      stopGuard();
      raisedOver = topLayerOthers();
      guardTimer = setInterval(guard, 400);
      transitions.skip();
      transitions.watch();
      document.addEventListener("toggle", onPageToggle, true);
      document.addEventListener("playing", onMediaStart, true);
      document.addEventListener("fullscreenchange", onFullscreen);
    }
    function stopGuard() {
      transitions.stop();
      clearInterval(guardTimer);
      guardTimer = null;
      document.removeEventListener("toggle", onPageToggle, true);
      document.removeEventListener("playing", onMediaStart, true);
      document.removeEventListener("fullscreenchange", onFullscreen);
    }

    return {
      show,
      close,
      forwardKey,
      focus: focusFrame,
      replay: (keys) => send({ replay: keys }),
      isOpen: (kind) => (kind ? shown === kind : !!shown),
      isReady: () => !!shown && ready,
      mode: () => lastOpen && lastOpen.mode
    };
  }

  // The old way, by choice (options page: vimscopePickerInPage, off by
  // default, with its privacy cost spelled out there): the box drawn into
  // the website itself, as before the frame — the page can then read
  // what it shows. Read as the page loads, and kept up to date.
  const IN_PAGE_KEY = "vimscopePickerInPage";
  const onWebsite = location.protocol !== "chrome-extension:";
  let inPage = false;
  if (onWebsite) {
    try {
      chrome.storage.local.get(IN_PAGE_KEY).then((r) => (inPage = r[IN_PAGE_KEY] === true), () => {});
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[IN_PAGE_KEY]) inPage = changes[IN_PAGE_KEY].newValue === true;
      });
    } catch (err) {}
  }
  const frame = onWebsite ? frameHost() : null;
  // vomnibar.js (loaded after this) opens in the same frame, or in the
  // page with the old way on.
  if (frame) globalThis.VimscopeFrame = Object.freeze({ ...frame, inUse: () => !inPage });

  // The in-page box: built on first open, not at load. This script runs
  // in every tab (the content_scripts entry), and most tabs never open the
  // picker — no reason for each of them to carry a hidden shadow-DOM host
  // and its stylesheet around. On Vimscope's own pages it's always this;
  // on a website only with the old way on.
  let overlay = null;
  // Which one is open now: the frame, the box, or neither.
  const openOne = () => (frame && frame.isOpen("picker") ? "frame" : overlay && overlay.isOpen() ? "box" : null);
  window.__vimscopeOverlay = {
    toggle(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial) {
      const want = frame && !inPage ? "frame" : "box";
      // The setting changed while one was open: that one closes first.
      const now = openOne();
      if (now && now !== want) now === "frame" ? frame.close() : overlay.close();
      if (want === "box") {
        if (!overlay) overlay = build();
        return overlay.toggle(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial);
      }
      if (frame.isOpen("picker") && frame.mode() === mode) return frame.close();
      frame.show("picker", {
        mode,
        windowId,
        startInSearch,
        startInInsert,
        bookmarkPage,
        initial,
        pageHost: location.hostname,
        tutor: !!globalThis.__vimscopeTutor?.on()
      });
    },
    isOpen: () => !!openOne(),
    isReady: () => (openOne() === "frame" ? frame.isReady() : !!overlay && overlay.isReady()),
    replay: (keys) => (openOne() === "frame" ? frame.replay(keys) : overlay?.replay(keys)),
    focus: () => (openOne() === "frame" ? frame.focus() : overlay?.focus()),
    handleKeydown: (event) => (openOne() === "frame" ? frame.forwardKey(event) : overlay?.handleKeydown(event))
  };

  // On Vimscope's own new-tab page (blank.html) this runs as an extension
  // page, which the background can't reach with tabs.sendMessage — it
  // broadcasts the toggle instead, tagged with the tab it's for, and only
  // that tab's page acts on it. In a content script chrome.tabs doesn't
  // exist and untagged messages are the only kind that arrive.
  let ownTabId = null;
  if (chrome.tabs && chrome.tabs.getCurrent) {
    chrome.tabs.getCurrent((tab) => {
      ownTabId = tab ? tab.id : null;
    });
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "vimscope:toggle") {
      if (message.vimscopeTabId != null && message.vimscopeTabId !== ownTabId) return;
      window.__vimscopeOverlay.toggle(
        message.mode,
        message.windowId,
        message.startInSearch,
        message.startInInsert,
        message.bookmarkPage,
        message.initial
      );
    }
  });
})();
