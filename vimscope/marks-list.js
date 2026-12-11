(function () {
  // The marks list (page-nav's M): every mark in use — this page's in
  // per-page mode, all of them in shared mode — one row each, browsed like
  // tabs and bookmarks mode. Default keys (all rebindable: picker-keymap.js's
  // "marks" set, keybindings.html or ? here):
  //
  //   j/k/↓/↑ move · {n}j · Ctrl+d/u half a list · gg/G · {n}gg/{n}G row n
  //   Enter/l go to the mark · / filter (Enter keeps it, Esc clears)
  //   dd delete · {n}dd, dj, dk, d{n}j, dgg, dG delete several · u undo
  //   .  this page's marks only, top to bottom, previewed as you move
  //   p  preview: moving onto a mark takes you there straight away
  //      (another page's mark switches to its tab, and the list comes
  //      along); Enter/l stays there, q/Esc puts everything back
  //   %  sort by position (tabs in vimscope's order, then how far down)
  //   a  alphabetically (a A b B …)   A  ASCII (A B … Z a b … z)
  //   t  chronologically (oldest first)
  //   Space hide / show the list · H J K L dock (toward its side: halve)
  //   _ full height · | full width · = default size and place
  //   ?  this list's keys, rebindable · q/Esc close
  //
  // Options page ("Marks"): default sort, line numbers, default size and
  // place, reopen where last left.
  //
  // page-nav.js owns the marks themselves and the moving around: it hands
  // over the rows and gets onPreview / onJump / onCancel / onDelete /
  // onRestore / openKeys back. Keys arrive through its handleModalKey()
  // while the list is open.
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop — hence the guard).
  if (globalThis.VimscopeMarksList) return;

  const STYLE = `
    .panel {
      position: fixed; box-sizing: border-box; display: flex; flex-direction: column;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; border-radius: 8px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55); pointer-events: auto;
      font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    .panel.hidden { display: none; }
    .head { padding: 6px 10px; border-bottom: 1px solid #313244; line-height: 1.7; }
    .head .title { color: #cba6f7; font-weight: bold; }
    .head .sub { opacity: 0.7; }
    .tag { color: #1e1e2e; border-radius: 3px; padding: 0 5px; margin-left: 6px; font-size: 11px; font-weight: bold; white-space: nowrap; }
    .tag.sort { background: #89b4fa; }
    .tag.preview { background: #fab387; }
    .tag.page { background: #a6e3a1; }
    .rows { flex: 1; overflow: hidden; padding: 4px 0; min-height: 0; }
    .row { display: flex; gap: 10px; padding: 1px 10px; white-space: nowrap; height: 19px; box-sizing: border-box; }
    .row .rel, .row .abs { width: 3ch; text-align: right; color: #6c7086; flex: none; }
    .row .rel { color: var(--rel-color, #f38ba8); }
    .row .k { width: 2ch; color: #a6e3a1; font-weight: bold; flex: none; }
    .row .pct { width: 4ch; text-align: right; color: #a6adc8; flex: none; }
    .row .t { flex: 1; overflow: hidden; text-overflow: ellipsis; }
    .row .pg { color: #89b4fa; overflow: hidden; text-overflow: ellipsis; max-width: 40%; }
    .row .here { color: #f9e2af; }
    .row.sel { background: #cba6f7; color: #1e1e2e; }
    .row.sel .k, .row.sel .pct, .row.sel .pg, .row.sel .here, .row.sel .rel, .row.sel .abs { color: #1e1e2e; }
    .empty { padding: 2px 10px; opacity: 0.6; font-style: italic; }
    .foot { padding: 4px 10px; border-top: 1px solid #313244; font-size: 11px; }
    .foot .help { opacity: 0.65; }
    .note { color: #a6e3a1; }
    .mini {
      position: fixed; right: 12px; bottom: 12px; pointer-events: none; display: none;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; border-radius: 6px; padding: 2px 8px;
      font: 12px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    .mini.on { display: block; }
  `;

  const ROW_PX = 19;
  const MARGIN = 12;
  const SORTS_ORDER = ["pos", "alpha", "ascii", "time"];
  const SORT_NAMES = { pos: "position", alpha: "alphabetical", ascii: "ASCII", time: "chronological" };
  const SORT_TAGS = { pos: "SORT: POSITION", alpha: "SORT: A–Z (a A b B)", ascii: "SORT: ASCII (A–Z a–z)", time: "SORT: OLDEST FIRST" };
  const LINE_NUMBER_STYLES = ["off", "number", "relative", "both"];

  // { x: "center" | "left" | "right" | "full", w: fraction of the width
  //   (0: auto — 760px at most), y: "top" | "center" | "bottom" | "full",
  //   h: fraction of the height (0: auto — as tall as the rows, up to 70%) }
  // Built-in: centred near the top, sized to fit.
  const BUILT_IN_DOCK = { x: "center", w: 0, y: "top", h: 0 };
  function cleanDock(d) {
    const out = { ...BUILT_IN_DOCK };
    if (!d || typeof d !== "object") return out;
    if (["center", "left", "right", "full"].includes(d.x)) out.x = d.x;
    if (["top", "center", "bottom", "full"].includes(d.y)) out.y = d.y;
    if (Number.isFinite(d.w) && d.w >= 0 && d.w <= 1) out.w = d.w;
    if (Number.isFinite(d.h) && d.h >= 0 && d.h <= 1) out.h = d.h;
    if (out.x === "full") out.w = 1;
    if (out.y === "full") out.h = 1;
    return out;
  }
  const isBuiltInDock = (d) => d.x === "center" && d.y === "top" && !d.w && !d.h;

  function nk() {
    return globalThis.VimscopePageNavKeymap || {};
  }
  function pk() {
    return globalThis.VimscopePickerKeymap;
  }

  // Settings, kept current through storage.onChanged.
  const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor"; // tabs mode's (options page)
  const DEFAULT_RELATIVE_NUMBER_COLOR = "#f38ba8";
  const settings = { relColor: DEFAULT_RELATIVE_NUMBER_COLOR, sort: "pos", lineNumbers: "both", defaultDock: { ...BUILT_IN_DOCK }, remember: false, lastDock: null, translate: null };
  function applySettings(r) {
    if (!r) return;
    const K = nk();
    if (RELATIVE_NUMBER_COLOR_KEY in r) settings.relColor = r[RELATIVE_NUMBER_COLOR_KEY] || DEFAULT_RELATIVE_NUMBER_COLOR;
    if (K.MARKS_DEFAULT_SORT_KEY in r) settings.sort = SORTS_ORDER.includes(r[K.MARKS_DEFAULT_SORT_KEY]) ? r[K.MARKS_DEFAULT_SORT_KEY] : "pos";
    if (K.MARKS_LINE_NUMBERS_KEY in r)
      settings.lineNumbers = LINE_NUMBER_STYLES.includes(r[K.MARKS_LINE_NUMBERS_KEY]) ? r[K.MARKS_LINE_NUMBERS_KEY] : "both";
    if (K.MARKS_DEFAULT_DOCK_KEY in r) settings.defaultDock = cleanDock(r[K.MARKS_DEFAULT_DOCK_KEY]);
    if (K.MARKS_REMEMBER_DOCK_KEY in r) settings.remember = !!r[K.MARKS_REMEMBER_DOCK_KEY];
    if (K.MARKS_DOCK_KEY in r) settings.lastDock = r[K.MARKS_DOCK_KEY] ? cleanDock(r[K.MARKS_DOCK_KEY]) : null;
  }
  async function loadKeys() {
    if (!pk()) return;
    const { keymap, order } = await pk().loadKeymap("marks");
    settings.keymap = keymap;
    settings.translate = pk().createTranslator("marks", keymap, order);
  }
  try {
    const K = nk();
    chrome.storage.local
      .get([RELATIVE_NUMBER_COLOR_KEY, K.MARKS_DEFAULT_SORT_KEY, K.MARKS_LINE_NUMBERS_KEY, K.MARKS_DEFAULT_DOCK_KEY, K.MARKS_REMEMBER_DOCK_KEY, K.MARKS_DOCK_KEY].filter(Boolean))
      .then(applySettings, () => {});
    loadKeys().catch(() => {});
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      applySettings(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.newValue])));
      if (pk() && changes[pk().KEYMAP_KEY]) loadKeys().catch(() => {});
    });
  } catch {
    // No extension context (tests): the built-in defaults.
  }
  // The key an action is bound to right now, for the hints — they follow
  // a rebind. "(unbound)" if it has none.
  function K(name) {
    const keymap = settings.keymap || (pk() ? pk().defaultKeymap("marks") : {});
    return keymap[name] || "(unbound)";
  }

  function store(values) {
    try {
      chrome.storage.local.set(values).catch(() => {});
    } catch {}
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname || url;
    } catch {
      return url || "";
    }
  }

  function matches(query, entry) {
    const q = query.trim();
    if (!q) return true;
    if (q.length === 1 && entry.key === q) return true;
    const hay = [entry.mark.text, entry.mark.title, entry.mark.url].filter(Boolean).join(" ");
    const fuzzy = globalThis.VimscopePicker?.fuzzyScore;
    if (fuzzy) return fuzzy(q, hay) != null;
    return hay.toLowerCase().includes(q.toLowerCase());
  }

  // Alphabetical: a A b B … z Z, then digits and everything else.
  function compareKeys(a, b) {
    const rank = (k) => (/[a-z]/i.test(k) ? 0 : 1);
    return rank(a) - rank(b) || a.toLowerCase().localeCompare(b.toLowerCase()) || (a < b ? 1 : a > b ? -1 : 0);
  }
  // ASCII: by character code — digits, A–Z, a–z.
  const compareAscii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // opts: {
  //   entries: [{ key, mark, here }]  mark: { x, y, path, pct?, text?, url?, title?, t? }
  //   scope: "page" | "shared",
  //   tabOrder: [url, …] — open pages in vimscope's tab order (position sort)
  //   posOf(entry) — for this page's marks with no pct saved (0–1)
  //   state — a list carried over from another tab (see snapshot())
  //   onPreview(entry, state) — may return "closed" (page not open)
  //   onJump(entry, state), onCancel(state), onDelete([entries]),
  //   onRestore([entries]), openKeys(), onClose()
  // }
  function open(opts) {
    const host = document.createElement("div");
    host.id = "vimscope-marks-list-host";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const panel = document.createElement("div");
    panel.className = "panel";
    const head = document.createElement("div");
    head.className = "head";
    const rowsEl = document.createElement("div");
    rowsEl.className = "rows";
    const foot = document.createElement("div");
    foot.className = "foot";
    const mini = document.createElement("div");
    mini.className = "mini";
    panel.append(head, rowsEl, foot);
    shadow.append(style, panel, mini);
    document.documentElement.append(host);

    const init = opts.state || {};
    const s = {
      closed: false,
      all: opts.entries.slice(),
      cursor: 0,
      top: 0,
      query: init.query || "", // the kept filter
      typing: null, // the filter being typed after /, or null
      sort: SORTS_ORDER.includes(init.sort) ? init.sort : settings.sort,
      thisPage: !!init.thisPage, // . — this page's marks only
      preview: !!init.preview,
      beforeDot: init.beforeDot || null, // { sort, preview } to go back to when . is turned off
      crossed: !!init.crossed, // the preview has been to another tab
      origin: init.origin || null, // page-nav's: where M was pressed
      moved: !!init.moved, // the preview has gone somewhere
      hidden: !!init.hidden,
      dock: cleanDock(init.dock || (settings.remember && settings.lastDock ? settings.lastDock : settings.defaultDock)),
      count: "",
      pending: null, // "g" | "d" | "dg"
      opCount: "", // d's count (3dd, d3j)
      deleted: [], // groups of entries, most recent last, for u
      note: ""
    };
    const tabOrder = opts.tabOrder || [];

    // How far down a mark is: what was saved with it (so it reads the same
    // from every tab), else measured here.
    const pctOf = (e) => (e.mark.pct != null ? e.mark.pct : e.here && opts.posOf ? opts.posOf(e) : null);
    const tabRank = (e) => {
      const i = tabOrder.indexOf(e.mark.url);
      return e.here ? (i >= 0 ? i : -1) : i >= 0 ? i : 1e9;
    };
    const SORTS = {
      alpha: (a, b) => compareKeys(a.key, b.key),
      ascii: (a, b) => compareAscii(a.key, b.key),
      time: (a, b) => (a.mark.t || 0) - (b.mark.t || 0) || compareKeys(a.key, b.key),
      pos: (a, b) => {
        const ra = tabRank(a);
        const rb = tabRank(b);
        if (ra !== rb) return ra - rb;
        if (ra === 1e9 && a.mark.url !== b.mark.url) return (a.mark.url || "").localeCompare(b.mark.url || "");
        // Same page: its own coordinates when they're the same scroller.
        const sameScroller = JSON.stringify(a.mark.path || null) === JSON.stringify(b.mark.path || null);
        const d = sameScroller ? a.mark.y - b.mark.y : (pctOf(a) || 0) - (pctOf(b) || 0);
        return d || compareKeys(a.key, b.key);
      }
    };

    const visible = () => {
      const q = s.typing != null ? s.typing : s.query;
      return s.all.filter((e) => (!s.thisPage || e.here) && matches(q, e)).sort(SORTS[s.sort]);
    };
    const current = () => visible()[s.cursor];
    // Rows that fit. A sized-to-fit list (no height set) can grow up to its
    // max-height, so that's what counts — not its current height, which
    // shrinks with the rows (after a delete) and would then keep it small.
    const pageSize = () => {
      const maxH = parseFloat(getComputedStyle(panel).maxHeight);
      const chrome_ = panel.offsetHeight - rowsEl.clientHeight;
      if (!panel.style.height && Number.isFinite(maxH) && panel.offsetHeight) {
        return Math.max(3, Math.floor((maxH - chrome_ - 8) / ROW_PX));
      }
      return Math.max(3, Math.floor(rowsEl.clientHeight / ROW_PX) || Math.floor((innerHeight * 0.3) / ROW_PX));
    };

    function snapshot() {
      const e = current();
      return {
        query: s.query,
        sort: s.sort,
        thisPage: s.thisPage,
        preview: s.preview,
        beforeDot: s.beforeDot,
        crossed: s.crossed,
        origin: s.origin,
        moved: s.moved,
        hidden: s.hidden,
        dock: s.dock,
        cursorKey: e ? e.key : null
      };
    }

    // --- placement -------------------------------------------------------
    function place() {
      const d = s.dock;
      // Previewing with the built-in placement: down at the bottom, so the
      // middle of the view — where a mark lands — stays visible.
      const y = s.preview && isBuiltInDock(d) ? "bottom" : d.y;
      const st = panel.style;
      st.left = st.right = st.top = st.bottom = st.transform = st.width = st.height = st.maxHeight = "";
      let tx = "";
      let ty = "";
      if (d.x === "full") {
        st.left = `${MARGIN}px`;
        st.width = `calc(100vw - ${2 * MARGIN}px)`;
      } else {
        st.width = d.w ? `max(220px, calc(${d.w * 100}vw - ${2 * MARGIN}px))` : `min(760px, calc(100vw - 32px))`;
        if (d.x === "left") st.left = `${MARGIN}px`;
        else if (d.x === "right") st.right = `${MARGIN}px`;
        else {
          st.left = "50%";
          tx = "translateX(-50%)";
        }
      }
      if (y === "full") {
        st.top = `${MARGIN}px`;
        st.height = `calc(100vh - ${2 * MARGIN}px)`;
      } else {
        if (d.h) st.height = `max(100px, calc(${d.h * 100}vh - ${2 * MARGIN}px))`;
        else st.maxHeight = s.preview && isBuiltInDock(d) ? "34vh" : "70vh";
        if (y === "top") st.top = isBuiltInDock(d) ? "12vh" : `${MARGIN}px`;
        else if (y === "bottom") st.bottom = `${isBuiltInDock(d) ? 16 : MARGIN}px`;
        else {
          st.top = "50%";
          ty = "translateY(-50%)";
        }
      }
      st.transform = [tx, ty].filter(Boolean).join(" ");
    }

    function setDock(dock, note) {
      s.dock = cleanDock(dock);
      settings.lastDock = { ...s.dock };
      const K = nk();
      if (K.MARKS_DOCK_KEY) store({ [K.MARKS_DOCK_KEY]: s.dock });
      s.note = note || "";
      paint();
    }

    // H J K L: toward the side the list is already on halves it that way;
    // toward another side moves it there at the same size.
    function dockToward(axis, side) {
      const d = { ...s.dock };
      const size = axis === "x" ? "w" : "h";
      const r = panel.getBoundingClientRect();
      const actual = axis === "x" ? r.width / innerWidth : r.height / innerHeight;
      if (d[axis] === side || d[axis] === "full") {
        d[size] = Math.max(0.1, (d[size] || actual) / 2);
        d[axis] = side;
      } else {
        d[axis] = side;
        if (!d[size] && axis === "y") d[size] = 0;
      }
      setDock(d);
    }

    // --- painting --------------------------------------------------------
    function paint() {
      const list = visible();
      s.cursor = Math.max(0, Math.min(s.cursor, list.length - 1));
      place();
      panel.style.setProperty("--rel-color", settings.relColor);
      panel.classList.toggle("hidden", s.hidden);
      const size = pageSize();
      if (s.cursor < s.top) s.top = s.cursor;
      if (s.cursor >= s.top + size) s.top = s.cursor - size + 1;
      s.top = Math.max(0, Math.min(s.top, Math.max(0, list.length - size)));

      head.textContent = "";
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = "Marks";
      const sub = document.createElement("span");
      sub.className = "sub";
      const total = s.thisPage ? s.all.filter((e) => e.here).length : s.all.length;
      const shown = list.length === total ? `${total}` : `${list.length} of ${total}`;
      const where = s.thisPage || opts.scope !== "shared" ? "this page" : "shared across pages";
      sub.textContent = ` — ${where} · ${shown}`;
      head.append(title, sub);
      const tag = (cls, text) => {
        const el = document.createElement("span");
        el.className = `tag ${cls}`;
        el.textContent = text;
        head.append(el);
      };
      tag("sort", SORT_TAGS[s.sort]);
      if (s.thisPage) tag("page", `THIS PAGE · ${K("thisPage")} for all`);
      if (s.preview) tag("preview", `PREVIEW ON: moving takes you there · ${s.thisPage ? K("thisPage") : K("preview")} turns it off`);

      rowsEl.textContent = "";
      if (!list.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        const pageKeys = opts.pageKeys || { setMark: "m", jumpMark: '"' };
        empty.textContent = !s.all.length
          ? `No marks yet — ${pageKeys.setMark} then a key sets one, ${pageKeys.jumpMark} then the key jumps to it`
          : s.thisPage && !s.all.some((e) => e.here)
            ? `No marks on this page — ${K("thisPage")} shows them all`
            : "No marks match";
        rowsEl.append(empty);
      }
      const ln = settings.lineNumbers;
      list.slice(s.top, s.top + size).forEach((entry, i) => {
        const index = s.top + i;
        const row = document.createElement("div");
        row.className = "row" + (index === s.cursor ? " sel" : "");
        if (ln === "relative" || ln === "both") {
          const rel = document.createElement("span");
          rel.className = "rel";
          rel.textContent = String(Math.abs(index - s.cursor));
          row.append(rel);
        }
        if (ln === "number" || ln === "both") {
          const abs = document.createElement("span");
          abs.className = "abs";
          abs.textContent = String(index + 1);
          row.append(abs);
        }
        const k = document.createElement("span");
        k.className = "k";
        k.textContent = entry.key;
        const pct = document.createElement("span");
        pct.className = "pct";
        const p = pctOf(entry);
        pct.textContent = p != null ? `${Math.round(p * 100)}%` : "";
        const t = document.createElement("span");
        t.className = "t";
        t.textContent = entry.mark.text || "(no text there)";
        row.append(k, pct, t);
        if (opts.scope === "shared") {
          const pg = document.createElement("span");
          pg.className = entry.here ? "pg here" : "pg";
          pg.textContent = entry.here ? "this page" : entry.mark.title || hostOf(entry.mark.url);
          row.append(pg);
        }
        rowsEl.append(row);
      });

      foot.textContent = "";
      const pendingText = s.count + (s.pending || "") + s.opCount;
      if (s.typing != null) foot.append(`/${s.typing}▏  Enter keeps it · Esc clears`);
      else if (s.note || pendingText) {
        const n = document.createElement("span");
        n.className = "note";
        n.textContent = [pendingText, s.note].filter(Boolean).join("  ");
        foot.append(n);
      } else {
        const help = document.createElement("span");
        help.className = "help";
        help.textContent = [
          `${K("moveDown")}/${K("moveUp")}`,
          `Enter/${K("go")} go`,
          `${K("thisPage")} this page`,
          `${K("preview")} preview`,
          `${K("bookmark")} bookmark`,
          `sort: ${K("sortPosition")} position, ${K("sortAlpha")} alphabetical, ${K("sortAscii")} ASCII, ${K("sortTime")} chronological`,
          `${K("filter")} filter${s.query ? ` (/${s.query})` : ""}`,
          `${K("delete")}${K("delete")}/${K("delete")}${K("jumpBottom")} delete`,
          s.deleted.length ? `${K("undo")} undo` : "",
          `${K("hide")} hide`,
          `${K("dockLeft")}${K("dockDown")}${K("dockUp")}${K("dockRight")} place`,
          `${K("keymapPanel")} keys`,
          `${K("quit")} ${s.moved ? "back" : "close"}`
        ]
          .filter(Boolean)
          .join(" · ");
        foot.append(help);
      }

      mini.classList.toggle("on", s.hidden);
      const cur = current();
      mini.textContent = `Marks ${list.length ? s.cursor + 1 : 0}/${list.length}${cur ? ` · ${cur.key}` : ""}${s.preview ? " · preview" : ""} · ${K("hide")} shows`;
    }

    // With preview on, every move goes to the mark it lands on.
    async function previewCurrent() {
      if (!s.preview || s.closed) return;
      const entry = current();
      if (!entry) return;
      s.moved = true;
      const r = await opts.onPreview(entry, snapshot());
      if (r === "closed" && !s.closed && current() === entry) {
        s.note = `Mark ${entry.key}'s page isn't open — Enter opens it`;
        paint();
      }
    }

    function moveTo(index) {
      const before = current();
      s.cursor = index;
      paint();
      if (current() !== before) previewCurrent();
    }

    // Keeps the cursor on the same mark across a re-sort / re-filter.
    function keepCursor(change, forcePreview = false) {
      const e = current();
      change();
      const i = e ? visible().indexOf(e) : -1;
      s.cursor = i >= 0 ? i : 0;
      paint();
      if (forcePreview || current() !== e) previewCurrent();
    }

    // A short-lived note: back to the key help after ms.
    let noteTimer = 0;
    function flashNote(text, ms) {
      clearTimeout(noteTimer);
      s.note = text;
      paint();
      noteTimer = setTimeout(() => {
        if (s.closed || s.note !== text) return;
        s.note = "";
        paint();
      }, ms);
    }

    function setSort(sort) {
      keepCursor(() => {
        s.sort = sort;
      });
      flashNote(`Sorted ${sort === "pos" ? "by position" : SORT_NAMES[sort]}`, 500);
    }

    function toggleThisPage() {
      if (!s.thisPage) {
        s.beforeDot = { sort: s.sort, preview: s.preview };
        keepCursor(() => {
          s.thisPage = true;
          s.sort = "pos";
          s.preview = true;
        }, true);
      } else {
        const back = s.beforeDot || { sort: settings.sort, preview: false };
        s.beforeDot = null;
        keepCursor(() => {
          s.thisPage = false;
          s.sort = back.sort;
          s.preview = back.preview;
        });
      }
    }

    function togglePreview() {
      s.preview = !s.preview;
      s.note = s.preview ? `Preview on — moving goes to the mark · ${K("preview")} turns it off` : "Preview off — Enter goes to a mark";
      paint();
      previewCurrent();
    }

    // Deletes rows from..to (inclusive, in the visible order) as one undo.
    function deleteRange(from, to) {
      const list = visible();
      if (!list.length) return;
      const lo = Math.max(0, Math.min(from, to));
      const hi = Math.min(list.length - 1, Math.max(from, to));
      const gone = list.slice(lo, hi + 1);
      s.all = s.all.filter((e) => !gone.includes(e));
      s.deleted.push(gone);
      s.cursor = lo;
      s.note = gone.length === 1 ? `Deleted mark ${gone[0].key} — ${K("undo")} brings it back` : `Deleted ${gone.length} marks — ${K("undo")} brings them back`;
      opts.onDelete(gone);
      paint();
      previewCurrent();
    }

    function undoDelete() {
      const group = s.deleted.pop();
      if (!group) {
        s.note = "Nothing to undo";
        return paint();
      }
      // A mark set again under the same key since then wins.
      const keys = new Set(group.map((e) => e.key));
      s.all = s.all.filter((e) => !keys.has(e.key));
      s.all.push(...group);
      const i = visible().indexOf(group[0]);
      if (i >= 0) s.cursor = i;
      s.note = group.length === 1 ? `Mark ${group[0].key} is back` : `${group.length} marks are back`;
      opts.onRestore(group);
      paint();
      previewCurrent();
    }

    function handleTypingKey(event) {
      const k = event.key;
      const before = current();
      if (k === "Escape") {
        s.typing = null;
        s.query = "";
      } else if (k === "Enter") {
        s.query = s.typing;
        s.typing = null;
      } else if (k === "Backspace") {
        if (!s.typing) s.typing = null;
        else s.typing = s.typing.slice(0, -1);
      } else if (event.ctrlKey && k === "u") s.typing = "";
      else if (k === "ArrowDown" || (event.ctrlKey && k === "j")) s.cursor++;
      else if (k === "ArrowUp" || (event.ctrlKey && k === "k")) s.cursor--;
      else if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        s.typing += k;
        s.cursor = 0;
      }
      paint();
      if (current() !== before) previewCurrent();
    }

    // A motion's target row from the cursor, or null if k isn't one.
    // count: the number typed before it ("" for none).
    function motionTarget(k, ctrl, count, gPending) {
      const n = count ? parseInt(count, 10) : 1;
      const last = visible().length - 1;
      if ((!ctrl && k === "j") || k === "ArrowDown" || (ctrl && k === "n")) return s.cursor + n;
      if ((!ctrl && k === "k") || k === "ArrowUp" || (ctrl && k === "p")) return s.cursor - n;
      if (ctrl && k === "d") return s.cursor + Math.max(1, Math.floor(pageSize() / 2)) * n;
      if (ctrl && k === "u") return s.cursor - Math.max(1, Math.floor(pageSize() / 2)) * n;
      if (!ctrl && k === "G") return count ? n - 1 : last;
      if (gPending && !ctrl && k === "g") return count ? n - 1 : 0;
      return null;
    }

    function handleKey(raw) {
      if (s.typing != null) return handleTypingKey(raw);
      // Arrow keys always work, whatever the keymap says.
      const event = settings.translate && !raw.key.startsWith("Arrow") ? settings.translate(raw, { digitsAreCount: true }) : raw;
      const k = event.key;
      const ctrl = !!event.ctrlKey;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      s.note = "";

      // Counts: 5j, 3dd, d3j, 10G.
      if (plain && /^[0-9]$/.test(k) && !(k === "0" && !(s.pending === "d" ? s.opCount : s.count))) {
        if (s.pending === "d") s.opCount += k;
        else if (!s.pending) s.count += k;
        return paint();
      }

      // d operator: dd, {n}dd, dj, dk, d{n}j, dG, dgg.
      if (s.pending === "d" || s.pending === "dg") {
        const total = String((parseInt(s.count || "1", 10) || 1) * (parseInt(s.opCount || "1", 10) || 1));
        const explicit = s.count || s.opCount ? total : "";
        const wasG = s.pending === "dg";
        s.pending = null;
        s.count = "";
        s.opCount = "";
        if (!wasG && plain && k === "d") return deleteRange(s.cursor, s.cursor + (explicit ? parseInt(explicit, 10) : 1) - 1);
        if (!wasG && plain && k === "g") {
          s.pending = "dg";
          return paint();
        }
        const target = motionTarget(k, ctrl, explicit, wasG);
        if (target != null) return deleteRange(s.cursor, Math.max(0, target));
        return paint();
      }
      if (s.pending === "g") {
        s.pending = null;
        const count = s.count;
        s.count = "";
        if (plain && k === "g") return moveTo(count ? parseInt(count, 10) - 1 : 0);
        return paint();
      }
      if (plain && k === "g") {
        s.pending = "g";
        return paint();
      }
      if (plain && k === "d") {
        s.pending = "d";
        return paint();
      }
      const count = s.count;
      s.count = "";
      const target = motionTarget(k, ctrl, count, false);
      if (target != null) return moveTo(target);

      if (k === "Enter" || (plain && k === "l") || k === "ArrowRight") {
        const entry = current();
        if (!entry) return paint();
        const state = snapshot();
        finish();
        opts.onJump(entry, state);
        return;
      }
      if (plain && k === ".") return toggleThisPage();
      if (plain && k === "p") return togglePreview();
      // b: a bookmark to the mark — it opens the page at the mark (or its
      // element). Closes the list; Ctrl+D's folder chooser takes over.
      if (plain && k === "b") {
        const entry = current();
        if (!entry || !opts.onBookmark) return paint();
        close();
        opts.onBookmark(entry);
        return;
      }
      if (plain && k === "%") return setSort("pos");
      if (plain && k === "a") return setSort("alpha");
      if (plain && k === "A") return setSort("ascii");
      if (plain && k === "t") return setSort("time");
      if (plain && k === " ") {
        s.hidden = !s.hidden;
        return paint();
      }
      if (plain && k === "H") return dockToward("x", "left");
      if (plain && k === "L") return dockToward("x", "right");
      if (plain && k === "K") return dockToward("y", "top");
      if (plain && k === "J") return dockToward("y", "bottom");
      if (plain && k === "_") return setDock({ ...s.dock, y: "full", h: 1 });
      if (plain && k === "|") return setDock({ ...s.dock, x: "full", w: 1 });
      if (plain && k === "=") return setDock(settings.defaultDock, "Default size and place");
      if (plain && k === "?") return opts.openKeys?.();
      if (plain && k === "/") {
        s.typing = "";
        return paint();
      }
      if (plain && k === "u") return undoDelete();
      if (k === "Escape" && s.query) {
        keepCursor(() => (s.query = ""));
        return;
      }
      if (k === "Escape" && s.hidden) {
        s.hidden = false;
        return paint();
      }
      if (k === "Escape" || (plain && k === "q")) return close();
      paint();
    }

    function finish() {
      if (s.closed) return false;
      s.closed = true;
      host.remove();
      window.removeEventListener("resize", paint);
      opts.onClose();
      return true;
    }

    // q / Esc: back to where M was pressed if the preview went anywhere.
    function close() {
      const state = snapshot();
      if (finish()) opts.onCancel(state);
    }

    // Start on the mark the state names, else this page's first.
    const list = visible();
    const named = init.cursorKey != null ? list.findIndex((e) => e.key === init.cursorKey) : -1;
    const firstHere = list.findIndex((e) => e.here);
    s.cursor = named >= 0 ? named : firstHere >= 0 ? firstHere : 0;
    paint();
    window.addEventListener("resize", paint);
    if (opts.state && s.preview) previewCurrent();

    const handle = {
      handleKey,
      close,
      // Closes without going anywhere (the preview moved on to another tab).
      dismiss: () => finish(),
      isOpen: () => !s.closed,
      // For tests.
      get rows() {
        return visible().map((e) => e.key);
      },
      get cursorKey() {
        return current()?.key;
      },
      get state() {
        return snapshot();
      },
      get text() {
        return shadow.textContent;
      },
      // Also ui.js's: where the panel is (clicks go through elsewhere).
      get panelRect() {
        return panel.getBoundingClientRect();
      },
      get hidden() {
        return s.hidden;
      },
      get renderedRows() {
        return rowsEl.querySelectorAll(".row").length;
      },
      get footText() {
        return foot.textContent;
      }
    };
    globalThis.VimscopeMarksList.current = handle; // for tests
    return handle;
  }

  globalThis.VimscopeMarksList = { open, compareKeys, compareAscii, cleanDock, BUILT_IN_DOCK, SORTS_ORDER, LINE_NUMBER_STYLES };
})();
