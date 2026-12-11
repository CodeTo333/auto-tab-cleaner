// The HUD, the video toast, the marks list (M) and the download list
// (f then *) on a website: drawn in ui.html, a frame of Vimscope's own,
// not in the page. A page can read or measure anything drawn into it, and
// what these show can be private (the HUD has find's query and the marks
// you jump to, the marks list in shared mode every page you've marked);
// the frame is another origin, and Chrome keeps it out of the page's
// process. Frames are Vimscope's default for anything it shows on a page
// (README, "Frames by default").
//
// The frame never takes the keyboard: the page keeps focus, page-nav.js
// takes the keys as before (the page never gets them) and passes a list's
// on. It covers the window but lets clicks through everywhere except the
// marks list's panel (clip-path) or, for the download list (which has a
// backdrop), nowhere. Made on first use, one per tab; hidden when nothing
// shows. If a page won't let it load, everything is drawn in the page as
// before (closed shadow roots), and the page could see it.
//
// Extension pages (blank.html, keybindings.html) draw in place: no
// website there to hide from.
(function () {
  if (globalThis.VimscopeUiFrame) return;
  if (location.protocol === "chrome-extension:") return;

  const CONNECT_MS = 4000;
  let host = null;
  let iframe = null;
  let port = null;
  let token = "";
  let queue = [];
  // A sandboxed page (no origin of its own) never lets the frame connect:
  // drawn in the page from the start, so nothing waits CONNECT_MS or is lost.
  let failed = self.origin === "null";
  let connectTimer = null;
  let layout = { shown: false, interactive: "none", rects: [] };
  // id → { callbacks, closed, onFallback, fallback }; callbacks.onGone():
  // the frame went with the list open in it.
  const lists = new Map();
  let nextId = 1;

  function make() {
    if (host && host.isConnected && iframe) return;
    host?.remove();
    host = document.createElement("div");
    host.setAttribute("data-vimscope-ui", "");
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; display: none; color-scheme: light;";
    const shadow = host.attachShadow({ mode: "closed" });
    iframe = document.createElement("iframe");
    token = crypto.randomUUID();
    iframe.src = chrome.runtime.getURL("ui.html") + "#" + token;
    iframe.tabIndex = -1;
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText =
      "all: initial; display: block; position: fixed; inset: 0; width: 100%; height: 100%; border: 0; margin: 0; padding: 0; background: transparent; color-scheme: light; pointer-events: none;";
    shadow.append(iframe);
    (document.documentElement || document).appendChild(host);
    clearTimeout(connectTimer);
    connectTimer = setTimeout(() => {
      if (port) return;
      giveUp();
    }, CONNECT_MS);
  }

  // The page wouldn't let it load: from now on everything is drawn in the
  // page, and a list that was waiting opens there.
  function giveUp() {
    failed = true;
    queue = [];
    host?.remove();
    host = iframe = null;
    for (const [id, l] of lists) {
      if (!l.closed) l.fallback = l.onFallback();
      lists.delete(id);
    }
  }

  chrome.runtime.onConnect.addListener((p) => {
    if (p.name !== "vimscope-ui" || !p.sender || p.sender.id !== chrome.runtime.id) return;
    const hello = (m) => {
      p.onMessage.removeListener(hello);
      if (!m || m.hello !== token || !token || port) return p.disconnect();
      port = p;
      clearTimeout(connectTimer);
      p.onMessage.addListener(fromFrame);
      p.onDisconnect.addListener(() => {
        if (port !== p) return;
        port = null;
        // Navigated away or crashed: made again on next use; an open list
        // is gone with it.
        host?.remove();
        host = iframe = null;
        token = "";
        for (const l of lists.values()) {
          l.closed = true;
          l.callbacks.onGone?.();
        }
        lists.clear();
        layout = { shown: false, interactive: "none", rects: [] };
      });
      const q = queue;
      queue = [];
      for (const m of q) p.postMessage(m);
    };
    p.onMessage.addListener(hello);
  });

  function send(m) {
    make();
    if (port) port.postMessage(m);
    else queue.push(m);
  }

  async function fromFrame(m) {
    if (!m) return;
    if (m.layout) {
      layout = m.layout;
      applyLayout();
    }
    if (m.listCallback) {
      const { id, name, args, reqId } = m.listCallback;
      const l = lists.get(id);
      const fn = l && l.callbacks[name];
      let value = null;
      try {
        value = typeof fn === "function" ? await fn(...(Array.isArray(args) ? args : [])) : null;
      } catch (err) {}
      if (reqId) port?.postMessage({ reply: { id: reqId, value: value === undefined ? null : value } });
    }
    if (m.listClosed) {
      const l = lists.get(m.listClosed);
      if (l) l.closed = true;
      lists.delete(m.listClosed);
    }
  }

  function applyLayout() {
    if (!host || !iframe) return;
    host.style.display = layout.shown ? "block" : "none";
    if (layout.interactive === "all") {
      iframe.style.pointerEvents = "auto";
      iframe.style.clipPath = "";
    } else if (layout.interactive === "rects" && layout.rects.length) {
      // Clicks reach the frame only on its boxes (the marks list's panel,
      // and the HUD or toast if they're up, a little round each for its
      // shadow); everywhere else they go through to the page. clip-path
      // cuts what's drawn too, so every box shown is in the path.
      iframe.style.pointerEvents = "auto";
      const pad = 32;
      const path = layout.rects
        .map(([l, t, r, b]) => `M${l - pad} ${t - pad}H${r + pad}V${b + pad}H${l - pad}Z`)
        .join(" ");
      iframe.style.clipPath = `path("${path}")`;
    } else {
      iframe.style.pointerEvents = "none";
      iframe.style.clipPath = "";
    }
  }
  window.addEventListener("resize", applyLayout);

  // ---- The HUD and the toast ----
  function hud(text) {
    if (failed) return false;
    if (!text && !host) return true;
    send({ hud: text || "" });
    return true;
  }
  function toast(text, color, ms) {
    if (failed) return false;
    send({ toast: { text: String(text), color: String(color), ms: Number(ms) || 3500 } });
    return true;
  }

  // ---- Link hint labels (page-nav.js's "in Vimscope's own frame") ----
  // items: [{ c, top, left, right, tx, bg, bc, fg, typed, rest }], or null.
  function hints(items) {
    if (failed) return false;
    if (!items && !host) return true;
    send({ hints: items || null });
    return true;
  }

  // ---- Lists ----
  // type: "marks" | "downloads". opts: plain data only. callbacks: the
  // page's functions the list calls (replying: those whose answer it
  // waits for). fallback(): opens it in the page instead, if the frame
  // can't load. Returns a handle like the list's own: handleKey(event,
  // move), close(), dismiss(), isOpen().
  function openList(type, opts, callbacks, replying, fallback) {
    if (failed) return fallback();
    const id = nextId++;
    const l = { callbacks, closed: false, onFallback: fallback, fallback: null };
    lists.set(id, l);
    send({ openList: { id, type, opts, callbacks: Object.keys(callbacks).filter((n) => n !== "onGone"), replying } });
    const k = (event) => ({ key: event.key, code: event.code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey, repeat: event.repeat });
    return {
      // move: the page's own reading of the key (page-nav.js's keymap), for
      // a list that asks for it.
      handleKey(event, move) {
        if (l.fallback) return l.fallback.handleKey(event);
        if (!l.closed) send({ listKey: { id, k: k(event), move: typeof move === "function" ? move(event) : null } });
      },
      close() {
        if (l.fallback) return l.fallback.close();
        if (!l.closed) send({ listCall: { id, method: "close" } });
        l.closed = true;
      },
      dismiss() {
        if (l.fallback) return l.fallback.dismiss?.();
        if (!l.closed) send({ listCall: { id, method: "dismiss" } });
        l.closed = true;
      },
      isOpen() {
        if (l.fallback) return l.fallback.isOpen();
        return !l.closed;
      }
    };
  }

  globalThis.VimscopeUiFrame = Object.freeze({ hud, toast, hints, openList, isHost: (node) => !!node && node === host });
})();
