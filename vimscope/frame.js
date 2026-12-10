// frame.html: tabs mode, bookmarks mode and the vomnibar over a website, in
// a frame of Vimscope's own (see overlay.js's frameHost() for why). This
// connects back to Vimscope's script in the page's tab with the one-time
// code in its address (#code), and shows only what that script asks for
// over that private port. Without the code — a site framing frame.html
// itself — it never connects, and shows nothing.
(async () => {
  const token = location.hash.slice(1);
  if (window === window.top || !/^[0-9a-f-]{36}$/.test(token)) return;
  const tab = await chrome.tabs.getCurrent().catch(() => null);
  if (!tab) return;
  // For pickers' tab-tagged messages (picker.js's zoom changes).
  globalThis.__vimscopeTabId = tab.id;
  const port = chrome.tabs.connect(tab.id, { frameId: 0, name: "vimscope-frame" });
  port.postMessage({ hello: token });

  // The box's styles (picker-overlay-css.js, shared with overlay.js).
  const style = document.createElement("style");
  style.textContent = globalThis.VimscopeOverlayCSS || "";
  document.head.append(style);
  const card = document.querySelector(".card");
  const backdrop = document.querySelector(".backdrop");
  let kind = null; // "picker" | "vomnibar" | null
  let picker = null;
  let tutor = false;
  let readyTimer = null;

  port.onMessage.addListener((m) => {
    if (!m) return;
    if (m.open) open(m.open);
    if (m.close) closeHere();
    if (m.replay) replay(m.replay);
    if (m.heldDone) playEarly();
    if (m.focus) focusNow();
  });
  // The page's tab went away, or Vimscope's script there: nothing to show.
  port.onDisconnect.addListener(() => closeHere());

  // Keys typed into the frame before it was ready, kept till the page's
  // own held keys (typed before it had focus) have gone in: then these,
  // so they're all in the order you typed them.
  let early = null;
  let earlyTimer = null;
  function playEarly() {
    clearTimeout(earlyTimer);
    const keys = early;
    early = null;
    if (keys && keys.length) replay(keys);
  }

  function open(o) {
    closeHere();
    early = [];
    clearTimeout(earlyTimer);
    // Never the page's answer (gone meanwhile): not kept for ever.
    earlyTimer = setTimeout(playEarly, 4000);
    tutor = o.tutor === true;
    if (o.kind === "vomnibar") {
      kind = "vomnibar";
      globalThis.VimscopeVomnibar.open(o.opts || {});
      port.postMessage({ ready: true });
      return;
    }
    globalThis.__vimscopePageHost = typeof o.pageHost === "string" ? o.pageHost : "";
    openPicker(o.mode, o);
  }

  function openPicker(mode, o) {
    picker?.destroy();
    kind = "picker";
    document.body.classList.add("picker");
    picker = globalThis.VimscopePicker.createPicker({
      container: card,
      mode,
      windowId: o.windowId,
      onRequestClose: () => {
        closeHere();
        port.postMessage({ closed: true });
      },
      displayType: "overlay",
      startInSearch: o.startInSearch,
      startInInsert: o.startInInsert,
      bookmarkPage: o.bookmarkPage,
      initial: o.initial,
      // Tabs mode's B (into the folder picker) and the like: the same
      // frame, the new mode — and the page is told, for its toggle key.
      onOpenMode: (nextMode, opts) => {
        port.postMessage({ mode: nextMode });
        openPicker(nextMode, { windowId: o.windowId, bookmarkPage: opts.bookmarkPage });
      }
    });
    focusNow();
    // Loaded and taking keys: the page then sends what you typed meanwhile.
    clearInterval(readyTimer);
    readyTimer = setInterval(() => {
      if (!picker) return clearInterval(readyTimer);
      if (!picker.isReady || picker.isReady()) {
        clearInterval(readyTimer);
        port.postMessage({ ready: true });
      }
    }, 25);
  }

  function closeHere() {
    clearInterval(readyTimer);
    clearTimeout(earlyTimer);
    early = null;
    if (kind === "vomnibar") {
      kind = null;
      globalThis.VimscopeVomnibar.close();
    }
    kind = null;
    picker?.destroy();
    picker = null;
    document.body.classList.remove("picker");
  }

  // vomnibar.js's close() (Esc, Enter, a click outside it).
  globalThis.VimscopeFrameInside = Object.freeze({
    closed(which) {
      if (which !== "vomnibar" || kind !== "vomnibar") return;
      kind = null;
      port.postMessage({ closed: true });
    }
  });

  backdrop.addEventListener("mousedown", (event) => {
    // A click outside the box closes it (as on Vimscope's own pages).
    if (event.target !== backdrop || !picker) return;
    closeHere();
    port.postMessage({ closed: true });
  });

  function focusNow() {
    // Only while its tab is the one you're looking at: in a tab you've
    // just left (Enter on another tab), window.focus() would bring it back.
    if (document.visibilityState !== "visible") return;
    try {
      window.focus();
    } catch (err) {}
    if (kind === "picker") picker?.focus();
  }

  // ---- Keys ----
  // A new-tab key with a modifier (default Ctrl+G) works in every mode,
  // before the picker sees it — as global-hotkeys.js does on a page.
  // (Its parseBinding/matchesBinding, for modifier keys only.)
  const NEW_TAB_KINDS = {
    vimscopeGlobalKeyNewTab: "goto",
    vimscopeGlobalKeyNewTabTabs: "tabs",
    vimscopeGlobalKeyNewTabSearch: "search",
    vimscopeGlobalKeyNewTabBookmarks: "bookmarks"
  };
  const NEW_TAB_DEFAULTS = globalThis.VimscopePageNavKeymap?.PICKER_TRIGGER_DEFAULTS || { vimscopeGlobalKeyNewTab: "Ctrl+G" };
  function parseBinding(spec) {
    const parts = String(spec || "")
      .split("+")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 2) return null;
    const mods = parts.slice(0, -1).map((p) => p.toLowerCase());
    return {
      key: parts[parts.length - 1],
      ctrl: mods.includes("ctrl") || mods.includes("control"),
      alt: mods.includes("alt"),
      shift: mods.includes("shift"),
      meta: mods.includes("meta") || mods.includes("cmd") || mods.includes("command")
    };
  }
  const matches = (e, s) =>
    !!s && e.ctrlKey === s.ctrl && e.altKey === s.alt && e.shiftKey === s.shift && e.metaKey === s.meta && e.key.toLowerCase() === s.key.toLowerCase();
  let newTabSpecs = [];
  function loadNewTabKeys() {
    chrome.storage.local.get(Object.keys(NEW_TAB_KINDS)).then((r) => {
      newTabSpecs = Object.entries(NEW_TAB_KINDS)
        .map(([key, which]) => ({ spec: parseBinding(key in r ? r[key] : NEW_TAB_DEFAULTS[key] || ""), kind: which }))
        .filter((t) => t.spec);
    });
  }
  loadNewTabKeys();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(NEW_TAB_KINDS).some((k) => changes[k])) loadNewTabKeys();
  });

  // Every key typed in the frame, first: only real ones (or Vimscope's own
  // replayed ones) — then to the picker or the vomnibar.
  function onKey(event) {
    if (!globalThis.VimscopeKeys.isReal(event)) return;
    if (tutor && event.isTrusted) port.postMessage({ tutorKey: { key: event.key, ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey } });
    if (!kind) return;
    if (early && event.isTrusted) {
      event.preventDefault();
      event.stopPropagation();
      if (!["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"].includes(event.key)) {
        early.push({ key: event.key, code: event.code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey });
      }
      return;
    }
    const newTab = newTabSpecs.find((t) => matches(event, t.spec));
    if (newTab && !event.repeat && !globalThis.VimscopeKeysPanel?.isRecording?.()) {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ type: "vimscope:new_tab_search", kind: newTab.kind });
      return;
    }
    // The ? panel's "what you changed" note: q / Esc dismiss it first.
    if (globalThis.VimscopeKeysPanel?.takeSummaryKey?.(event)) return;
    if (kind === "vomnibar") return globalThis.VimscopeVomnibar.handleKey(event);
    event.stopPropagation();
    event.stopImmediatePropagation();
    picker?.handleGlobalKeydown(event);
  }
  window.addEventListener("keydown", onKey, true);

  // Keys typed while it was on its way (the page held them), or that
  // reached the page after it took focus: played in, in order, as if
  // typed here. Each goes in as a keydown (marked as Vimscope's own); one
  // nothing takes (a letter while you're in the search box) is typed into
  // the box that has focus, as the browser would have.
  function replay(keys) {
    for (const k of Array.isArray(keys) ? keys.slice(0, 200) : []) {
      if (!kind || !k || typeof k.key !== "string") return;
      const ev = globalThis.VimscopeKeys.ownKey(
        new KeyboardEvent("keydown", {
          key: k.key,
          code: String(k.code || ""),
          shiftKey: !!k.shiftKey,
          ctrlKey: !!k.ctrlKey,
          altKey: !!k.altKey,
          metaKey: !!k.metaKey,
          bubbles: true,
          cancelable: true,
          composed: true
        })
      );
      onKey(ev);
      if (ev.defaultPrevented) continue;
      let el = document.activeElement;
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
})();
