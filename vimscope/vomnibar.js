(function () {
  // Vimium-style vomnibar for page navigation (page-nav.js): one search box
  // over the page, in a few modes —
  //   "omni"      O, ge/gE: history + bookmarks + whatever you typed (a URL
  //               opens directly, anything else becomes a search)
  //   "bookmarks" B: bookmarks only
  //   "history"   S: browsing history only
  //   "tabs"      T: every open tab, Enter switches to it
  // Tab / Ctrl+j / ↓ and Shift+Tab / Ctrl+k / ↑ move through the list, Enter
  // opens the highlighted row (Shift+Enter flips current tab ↔ new tab),
  // Escape or a click outside closes. Typing goes straight into the field:
  // page-nav.js's handleModalKey() routes keys here while it's open, and
  // handleKey() below only consumes the keys it acts on, so everything else
  // keeps its default action (the character lands in the input).
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop, so it can run twice in one tab — hence the guard).
  if (globalThis.VimscopeVomnibar) return;

  const MAX_ROWS = 12;
  const PROMPTS = {
    omni: "Open",
    bookmarks: "Bookmarks",
    history: "History",
    tabs: "Tabs"
  };

  let host = null;
  let inputEl = null;
  let listEl = null;
  let promptEl = null;
  let helpEl = null;
  let state = null; // { mode, newTab, items, cursor, seq, tabs, bookmarks }

  function picker() {
    return globalThis.VimscopePicker || {};
  }

  function score(query, text) {
    const fuzzy = picker().fuzzyScore;
    if (fuzzy) return fuzzy(query, text);
    return text.toLowerCase().includes(query.toLowerCase()) ? 1 : null;
  }

  function toUrl(text) {
    const parse = picker().parseInsertInput;
    if (parse) return parse(text);
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://search.brave.com/search?q=" + encodeURIComponent(text);
  }

  function send(message) {
    return chrome.runtime.sendMessage(message).catch(() => null);
  }

  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement("div");
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .backdrop {
        position: fixed; inset: 0; display: flex; justify-content: center; align-items: flex-start;
        padding-top: 12vh; background: rgba(17, 17, 27, 0.35);
        font: 13px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cdd6f4;
      }
      .box {
        width: min(760px, 92vw); background: #1e1e2e; border: 1px solid #45475a; border-radius: 8px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); overflow: hidden;
      }
      .bar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid #313244; }
      .prompt { color: #cba6f7; flex: none; }
      input {
        flex: 1; min-width: 0; font: inherit; color: #cdd6f4; background: transparent;
        border: none; outline: none; padding: 2px 0;
      }
      .list { max-height: 60vh; overflow-y: auto; }
      .row { display: flex; gap: 10px; align-items: baseline; padding: 4px 12px; cursor: pointer; white-space: nowrap; }
      .row.active { background: #313244; }
      .kind { flex: none; width: 5.5em; font-size: 0.8em; opacity: 0.7; }
      .kind.tab { color: #89dceb; }
      .kind.bookmark { color: #f9e2af; }
      .kind.history { color: #a6adc8; }
      .kind.typed { color: #a6e3a1; }
      .title { overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; max-width: 55%; }
      .url { overflow: hidden; text-overflow: ellipsis; flex: 1 1 0; opacity: 0.55; font-size: 0.9em; }
      .empty { padding: 6px 12px; opacity: 0.5; }
      .help { padding: 4px 12px; font-size: 0.8em; opacity: 0.45; border-top: 1px solid #313244; }
    `;
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) close();
    });
    const box = document.createElement("div");
    box.className = "box";
    const bar = document.createElement("div");
    bar.className = "bar";
    promptEl = document.createElement("span");
    promptEl.className = "prompt";
    inputEl = document.createElement("input");
    inputEl.type = "text";
    inputEl.spellcheck = false;
    inputEl.autocomplete = "off";
    inputEl.addEventListener("input", () => refresh());
    bar.append(promptEl, inputEl);
    listEl = document.createElement("div");
    listEl.className = "list";
    helpEl = document.createElement("div");
    helpEl.className = "help";
    box.append(bar, listEl, helpEl);
    backdrop.append(box);
    shadow.append(style, backdrop);
    document.documentElement.append(host);
  }

  // opts: { mode, newTab, query }
  async function open({ mode = "omni", newTab = false, query = "" } = {}) {
    ensureHost();
    host.style.display = "block";
    state = { mode, newTab, items: [], cursor: 0, seq: 0, tabs: null, bookmarks: null };
    promptEl.textContent = `${PROMPTS[mode] || "Open"}${mode !== "tabs" && newTab ? " (new tab)" : ""} ›`;
    // Says what Enter and Shift+Enter actually do in this mode: newTab
    // flips which of the two opens a new tab.
    const enterHelp =
      mode === "tabs"
        ? "Enter switch to it"
        : newTab
          ? "Enter open in a new tab · Shift+Enter open in this tab"
          : "Enter open in this tab · Shift+Enter open in a new tab";
    helpEl.textContent = `Tab / Ctrl+j next · Shift+Tab / Ctrl+k previous · ${enterHelp} · Esc close`;
    inputEl.value = query;
    inputEl.focus();
    inputEl.select();
    if (mode === "tabs") {
      const response = await send({ type: "vimscope:get_tabs", allWindows: true });
      if (!state) return;
      state.tabs = (response?.windowIds || []).flatMap((id) => response.tabsByWindow[id] || []);
    }
    if (mode === "bookmarks" || mode === "omni") {
      const response = await send({ type: "vimscope:get_bookmarks" });
      if (!state) return;
      const out = [];
      const walk = (node) => {
        if (node.url) out.push({ title: node.title || node.url, url: node.url });
        (node.children || []).forEach(walk);
      };
      (response?.tree || []).forEach(walk);
      state.bookmarks = out;
    }
    refresh();
  }

  function ranked(entries, query, kind) {
    if (!query) return entries.map((e) => ({ ...e, kind, score: 0 }));
    const out = [];
    for (const e of entries) {
      const s = score(query, `${e.title} ${e.url}`);
      if (s !== null) out.push({ ...e, kind, score: s });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  async function refresh() {
    if (!state) return;
    const query = inputEl.value.trim();
    const seq = ++state.seq;
    let items = [];
    if (state.mode === "tabs") {
      items = ranked(
        (state.tabs || []).map((t) => ({ title: t.title || t.url, url: t.url, tabId: t.id, windowId: t.windowId })),
        query,
        "tab"
      );
    } else {
      let history = [];
      if (state.mode !== "bookmarks") {
        const response = await send({ type: "vimscope:search_history", text: query, maxResults: 40 });
        if (!state || seq !== state.seq) return; // superseded by a later keystroke
        history = ranked((response?.items || []).map((i) => ({ title: i.title || i.url, url: i.url })), query, "history");
      }
      // Bookmarks only once something's typed in omni mode — an empty
      // omni list is recent history, like Vimium's.
      const bookmarks =
        state.mode === "bookmarks" || (state.mode === "omni" && query) ? ranked(state.bookmarks || [], query, "bookmark") : [];
      const seen = new Set();
      items = [...bookmarks, ...history]
        .sort((a, b) => b.score - a.score)
        .filter((item) => !seen.has(item.url) && seen.add(item.url));
      if (state.mode === "omni" && query) {
        const url = toUrl(query);
        const isSearch = url.startsWith("https://search.brave.com/search?q=");
        items.unshift({ kind: "typed", title: isSearch ? `Search for "${query}"` : `Open ${url}`, url });
      }
    }
    state.items = items.slice(0, MAX_ROWS);
    state.cursor = 0;
    render();
  }

  function render() {
    listEl.replaceChildren();
    if (!state.items.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No matches";
      listEl.append(empty);
      return;
    }
    state.items.forEach((item, i) => {
      const row = document.createElement("div");
      row.className = `row${i === state.cursor ? " active" : ""}`;
      const kind = document.createElement("span");
      kind.className = `kind ${item.kind}`;
      kind.textContent = item.kind === "typed" ? "enter" : item.kind;
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = item.title;
      const url = document.createElement("span");
      url.className = "url";
      url.textContent = item.kind === "typed" ? "" : item.url;
      row.append(kind, title, url);
      row.addEventListener("mousedown", (event) => event.preventDefault());
      row.addEventListener("click", (event) => {
        // Real clicks only (drawn into a website, the website could click it).
        if (!event.isTrusted) return;
        state.cursor = i;
        activate(false);
      });
      listEl.append(row);
    });
    listEl.children[state.cursor]?.scrollIntoView({ block: "nearest" });
  }

  function move(delta) {
    const n = state.items.length;
    if (!n) return;
    state.cursor = (state.cursor + delta + n) % n;
    render();
  }

  // flip: Shift+Enter — the other of current tab / new tab.
  function activate(flip) {
    const item = state.items[state.cursor];
    const typed = inputEl.value.trim();
    const newTab = flip ? !state.newTab : state.newTab;
    if (item && item.kind === "tab") {
      send({ type: "vimscope:activate_tab", tabId: item.tabId, windowId: item.windowId });
    } else if (item) {
      send({ type: "vimscope:open_url", url: item.url, newTab });
    } else if (typed && state.mode !== "tabs") {
      send({ type: "vimscope:open_url", url: toUrl(typed), newTab });
    }
    close();
  }

  function close() {
    const was = !!state;
    state = null;
    if (host) host.style.display = "none";
    if (inputEl) inputEl.blur();
    // In the frame (frame.js): tells the page it's closed.
    if (was) globalThis.VimscopeFrameInside?.closed("vomnibar");
  }

  function isOpen() {
    return !!state;
  }

  // Called by page-nav.js's handleModalKey() for every keydown while open.
  // Always stops the page from seeing the key; only preventDefault()s the
  // ones acted on here, so typing still reaches the field.
  function handleKey(event) {
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    const k = event.key;
    let handled = true;
    if (k === "Escape") close();
    else if (k === "Enter") activate(event.shiftKey);
    else if (k === "ArrowDown" || (k === "Tab" && !event.shiftKey) || (event.ctrlKey && k === "j")) move(1);
    else if (k === "ArrowUp" || (k === "Tab" && event.shiftKey) || (event.ctrlKey && k === "k")) move(-1);
    else handled = false;
    if (handled) event.preventDefault();
    // A click elsewhere on the page can take focus away; any key brings it
    // back so typing keeps landing in the field.
    else if (state && host.shadowRoot.activeElement !== inputEl) inputEl.focus();
  }

  // On a website it shows history, bookmarks and tabs — so it opens in
  // Vimscope's own frame (overlay.js's VimscopeFrame), where the page
  // can't see it, unless the old way is on (vimscopePickerInPage): then
  // it's drawn into the page, as before. Keys that reach the page while
  // the frame's one is open (the page took focus) go on to the frame. On
  // Vimscope's own pages, and inside the frame, it's always this one.
  const frame = location.protocol !== "chrome-extension:" ? globalThis.VimscopeFrame : null;
  if (!frame) {
    globalThis.VimscopeVomnibar = { open, isOpen, close, handleKey };
  } else {
    globalThis.VimscopeVomnibar = {
      open(opts = {}) {
        if (!frame.inUse()) {
          if (frame.isOpen("vomnibar")) frame.close();
          return open(opts);
        }
        if (isOpen()) close();
        frame.show("vomnibar", { opts });
      },
      isOpen: () => frame.isOpen("vomnibar") || isOpen(),
      close: () => (frame.isOpen("vomnibar") ? frame.close() : close()),
      handleKey: (event) => (frame.isOpen("vomnibar") ? frame.forwardKey(event) : handleKey(event))
    };
  }
})();
