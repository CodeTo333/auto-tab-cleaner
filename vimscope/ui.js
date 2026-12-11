// ui.html: the HUD, the video toast, the marks list and the download list
// over a website, in a frame of Vimscope's own (see ui-frame.js for why).
// Like frame.html it connects back to Vimscope's script in the page's tab
// with the one-time code in its address (#code) and shows only what that
// script asks for over that private port; without the code (a site
// framing ui.html itself) it never connects and shows nothing.
//
// It never takes the keyboard: the page keeps focus and Vimscope's script
// there sends the keys a list should get (the page never sees them).
(async () => {
  const token = location.hash.slice(1);
  if (window === window.top || !/^[0-9a-f-]{36}$/.test(token)) return;
  const tab = await chrome.tabs.getCurrent().catch(() => null);
  if (!tab) return;
  const port = chrome.tabs.connect(tab.id, { frameId: 0, name: "vimscope-ui" });
  port.postMessage({ hello: token });

  const hudEl = document.querySelector(".hud");
  const toastEl = document.querySelector(".toast");
  let toastTimer = 0;
  // { id, type, handle } — the list that's open, if one is.
  let list = null;
  let replyId = 0;
  const replies = new Map();

  port.onMessage.addListener((m) => {
    if (!m) return;
    if ("hud" in m) {
      hudEl.textContent = m.hud || "";
      hudEl.style.display = m.hud ? "block" : "none";
    }
    if (m.toast) {
      toastEl.textContent = m.toast.text;
      toastEl.style.setProperty("--c", m.toast.color);
      toastEl.style.display = "block";
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toastEl.style.display = "none"), m.toast.ms);
    }
    if ("hints" in m) drawHints(m.hints);
    if (m.openList) openList(m.openList);
    if (m.listKey && list && list.id === m.listKey.id) keyToList(m.listKey);
    if (m.listCall && list && list.id === m.listCall.id) {
      const fn = list.handle && list.handle[m.listCall.method];
      if (typeof fn === "function") fn();
      checkClosed();
    }
    if (m.reply && replies.has(m.reply.id)) {
      replies.get(m.reply.id)(m.reply.value);
      replies.delete(m.reply.id);
    }
    report();
  });
  port.onDisconnect.addListener(() => {
    list?.handle?.close?.();
    list = null;
  });

  // ---- Link hint labels, as page-nav.js copies them here ----
  const hintsEl = document.querySelector(".hints");
  function drawHints(items) {
    const nodes = (Array.isArray(items) ? items : []).map((h) => {
      const n = document.createElement("div");
      n.className = String(h.c || "hint");
      n.style.top = `${h.top}px`;
      if (h.left != null) n.style.left = `${h.left}px`;
      if (h.right != null) n.style.right = `${h.right}px`;
      if (h.tx) n.style.transform = h.tx;
      n.style.background = h.bg || "";
      n.style.borderColor = h.bc || "";
      n.style.color = h.fg || "";
      const done = document.createElement("span");
      done.className = "typed";
      done.textContent = String(h.typed || "");
      n.append(done, document.createTextNode(String(h.rest || "")));
      return n;
    });
    hintsEl.replaceChildren(...nodes);
  }

  // ---- Lists ----
  // Their scripts load on first use (a page that only ever shows the HUD
  // doesn't pay for them). marks-list.js filters with tabs mode's fuzzy
  // match (picker.js), so it brings picker.js and what that needs.
  const SCRIPTS = {
    downloads: ["download-list.js"],
    marks: ["ctrl-bracket.js", "custom-commands.js", "picker-keymap.js", "page-nav-keymap.js", "settings-catalog.js", "keys-panel.js", "supporter.js", "picker.js", "marks-list.js"]
  };
  const loaded = new Set();
  async function load(type) {
    for (const src of SCRIPTS[type] || []) {
      if (loaded.has(src)) continue;
      loaded.add(src);
      await new Promise((resolve) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = s.onerror = resolve;
        document.body.append(s);
      });
    }
  }

  // The page's side of a callback: fired, or (wantReply) answered.
  function call(id, name, args, wantReply) {
    if (!wantReply) return port.postMessage({ listCallback: { id, name, args } });
    return new Promise((resolve) => {
      const reqId = ++replyId;
      replies.set(reqId, resolve);
      port.postMessage({ listCallback: { id, name, args, reqId } });
    });
  }

  async function openList({ id, type, opts, callbacks, replying }) {
    list?.handle?.close?.();
    list = { id, type, handle: null, lastMove: null };
    await load(type);
    if (!list || list.id !== id) return;
    const o = { ...opts };
    for (const name of callbacks || []) {
      o[name] = (...args) => {
        const r = call(id, name, JSON.parse(JSON.stringify(args)), (replying || []).includes(name));
        // Whatever it did may have closed the list.
        setTimeout(checkClosed, 0);
        return r;
      };
    }
    // Worked out on the page (its keymap), sent with each key.
    if (type === "downloads") o.resolveMove = () => list && list.lastMove;
    // Positions measured on the page, sent with the rows.
    if (type === "marks") o.posOf = (entry) => (entry.pos != null ? entry.pos : null);
    const api = type === "marks" ? globalThis.VimscopeMarksList : globalThis.VimscopeDownloadList;
    list.handle = api.open(o);
    port.postMessage({ listOpened: id });
    report();
  }

  function keyToList({ k, move }) {
    if (!list.handle) return;
    list.lastMove = move || null;
    const event = new KeyboardEvent("keydown", {
      key: String(k.key),
      code: String(k.code || ""),
      shiftKey: !!k.shiftKey,
      ctrlKey: !!k.ctrlKey,
      altKey: !!k.altKey,
      metaKey: !!k.metaKey,
      repeat: !!k.repeat,
      cancelable: true
    });
    list.handle.handleKey(event);
    checkClosed();
  }

  function checkClosed() {
    if (!list || !list.handle || list.handle.isOpen()) return;
    port.postMessage({ listClosed: list.id });
    list = null;
    report();
  }

  // ---- Where the page should let clicks through ----
  // The frame covers the window; ui-frame.js lets clicks reach the page
  // everywhere but the boxes shown here (the marks list's panel), or
  // nowhere at all (the download list, which has a backdrop).
  let last = "";
  function report() {
    let interactive = "none";
    let rects = [];
    if (list && list.handle) {
      const host = document.getElementById(list.type === "marks" ? "vimscope-marks-list-host" : "vimscope-download-list");
      if (list.type === "downloads") interactive = "all";
      else if (host) {
        interactive = "rects";
        // The list's own panel (marks-list.js's panelRect: its shadow
        // root is closed, here too).
        const r = list.handle.hidden ? null : list.handle.panelRect;
        if (r && r.width) rects.push([r.left, r.top, r.right, r.bottom]);
        // Clipped to the panel, the HUD and toast would vanish: theirs too.
        for (const el of [hudEl, toastEl]) {
          if (el.style.display !== "block") continue;
          const b = el.getBoundingClientRect();
          rects.push([b.left, b.top, b.right, b.bottom]);
        }
        rects = rects.map((r) => r.map(Math.round));
      }
    }
    const shown = hudEl.style.display === "block" || toastEl.style.display === "block" || !!list || hintsEl.childElementCount > 0;
    const msg = JSON.stringify({ shown, interactive, rects });
    if (msg === last) return;
    last = msg;
    port.postMessage({ layout: { shown, interactive, rects } });
  }
  // Panels move and resize (the marks list's docking keys, the window).
  setInterval(() => {
    if (list) report();
  }, 100);
  window.addEventListener("resize", report);
  new MutationObserver(report).observe(document.body, { attributes: true, subtree: true, attributeFilter: ["style"], childList: true });

  // A click on a list (the download list's rows and button) leaves the
  // keyboard with the page, where Vimscope takes it.
  window.addEventListener("mouseup", () => {
    try {
      window.parent.focus();
    } catch (err) {}
  });
})();
