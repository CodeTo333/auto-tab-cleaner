(function () {
  // The download list (page-nav.js: f then *, and a paused download):
  // every file about to be downloaded, in the order it'll go, editable
  // like the picker's lists before you say yes.
  //
  //   j/k ↓/↑            move (a count works: 5j)
  //   gg / G             first / last
  //   Ctrl+d / Ctrl+u    10 rows down / up
  //   dd / x             cut the row (3dd, 3x: three); dj / dk / dG / dgg
  //                      cut down / up / to the end / to the top. Cut
  //                      rows that are never pasted aren't downloaded.
  //   p / P              paste what was cut after / before the cursor (a
  //                      move: the cut is used up)
  //   u / Ctrl+r         undo / redo
  //   Enter              download the list one file at a time: each one
  //                      finishes before the next one's save dialog
  //                      (paused: resume that way)
  //   A, then y          all at once: each save dialog straight after the
  //                      last is answered, the downloads side by side.
  //                      Asks first — 50 files is 50 dialogs in a row.
  //                      Cancelling a dialog pauses either way
  //   q / Esc            don't (paused: stop for good)
  //   s (or the button)  the browser's download settings in a new tab —
  //                      "Ask where to save each file" and the download
  //                      folder; the list stays open for when you're back
  //
  // Owns no keydown listener: page-nav.js hands it every key while it's
  // open (handleModalKey), with resolveMove for remapped scroll keys.
  // Loaded as a content script (manifest + background.js's backstop), so
  // it can run twice in one tab — hence the guard.
  if (globalThis.VimscopeDownloadList) return;

  const HALF_PAGE = 10;
  const STYLE = `
    :host { all: initial; }
    .backdrop {
      position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(17, 17, 27, 0.55);
      font: 13px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cdd6f4;
    }
    .box {
      background: #1e1e2e; border: 1px solid #45475a; border-radius: 8px; padding: 10px 0 0;
      width: min(760px, 94vw); max-height: 80vh; display: flex; flex-direction: column;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); box-sizing: border-box;
    }
    .box.paused { border-color: #fab387; }
    .title { padding: 0 14px; font-weight: bold; }
    .title .sub { font-weight: normal; opacity: 0.6; }
    .title .state { font-weight: normal; font-size: 0.8em; margin-left: 0.6em; padding: 0 6px; border-radius: 3px; background: #fab387; color: #1e1e2e; }
    .bar { padding: 6px 14px 2px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .bar button {
      all: unset; cursor: pointer; padding: 2px 8px; border: 1px solid #45475a; border-radius: 4px;
      background: #313244; color: #cdd6f4; font: inherit; font-size: 0.9em;
    }
    .bar button:hover, .bar button:focus-visible { border-color: #89b4fa; }
    .bar .key { color: #f9e2af; }
    .bar .what { font-size: 0.85em; opacity: 0.55; }
    .help { padding: 2px 14px 6px; font-size: 0.85em; opacity: 0.55; }
    .list { overflow-y: auto; flex: 1; min-height: 0; border-top: 1px solid #313244; scrollbar-width: thin; scrollbar-color: #45475a transparent; }
    .row { display: flex; gap: 10px; align-items: center; padding: 2px 14px; white-space: nowrap; cursor: pointer; }
    .row.active { background: #313244; }
    .num { flex: none; width: 2.6em; text-align: right; opacity: 0.45; }
    .ext { flex: none; width: 3.6em; font-size: 0.8em; color: #89b4fa; text-transform: uppercase; }
    .name { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; max-width: 55%; }
    .where { flex: 1 1 0; overflow: hidden; text-overflow: ellipsis; opacity: 0.45; font-size: 0.9em; }
    .empty { padding: 6px 14px; opacity: 0.5; }
    .status { padding: 4px 14px; border-top: 1px solid #313244; font-size: 0.85em; color: #a6e3a1; min-height: 1.2em; white-space: pre-line; }
    .status.warn { color: #f9e2af; }
  `;

  function nameOf(url) {
    try {
      const u = new URL(url);
      const last = u.pathname.split("/").filter(Boolean).pop() || u.hostname;
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    } catch {
      return url;
    }
  }
  function whereOf(url) {
    try {
      const u = new URL(url);
      const dir = u.pathname.split("/").slice(0, -1).join("/");
      return u.host + dir + "/";
    } catch {
      return "";
    }
  }

  // opts: {
  //   items        [{ url, ext }] in download order
  //   title        "Download from this page" …
  //   paused       { done, total, cancelled? } — this is what's left of a
  //                paused job; cancelled names the file whose save dialog
  //                was cancelled (it's not in the list)
  //   onAccept     (items, mode) → the list as edited; mode "one" (Enter)
  //                or "all" (A, y)
  //   onCancel     () → q / Esc
  //   resolveMove  (event) → { delta } | { to } | { pending } | null
  //   onSettings   () → s / the button: open the browser's download settings
  // }
  function open(opts) {
    const host = document.createElement("div");
    host.id = "vimscope-download-list";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    const box = document.createElement("div");
    box.className = "box" + (opts.paused ? " paused" : "");
    const titleEl = document.createElement("div");
    titleEl.className = "title";
    const helpEl = document.createElement("div");
    helpEl.className = "help";
    const listEl = document.createElement("div");
    listEl.className = "list";
    const statusEl = document.createElement("div");
    statusEl.className = "status";
    const barEl = document.createElement("div");
    barEl.className = "bar";
    const settingsButton = document.createElement("button");
    settingsButton.type = "button";
    settingsButton.append(
      Object.assign(document.createElement("span"), { className: "key", textContent: "s" }),
      document.createTextNode(" Browser download settings")
    );
    settingsButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openSettings();
    });
    barEl.append(
      settingsButton,
      Object.assign(document.createElement("span"), {
        className: "what",
        textContent: "\"Ask where to save each file\" on/off, and the download folder"
      })
    );
    if (!opts.onSettings) barEl.style.display = "none";
    box.append(titleEl, barEl, helpEl, listEl, statusEl);
    backdrop.append(box);
    shadow.append(style, backdrop);
    document.documentElement.append(host);

    const ui = {
      closed: false,
      items: opts.items.map((it) => ({ url: it.url, ext: it.ext || "", name: nameOf(it.url), where: whereOf(it.url) })),
      cursor: 0,
      register: [], // cut rows, for p / P
      undo: [],
      redo: [],
      count: "",
      pendingD: false,
      pendingG: false,
      dPendingG: false,
      status: opts.paused && opts.paused.cancelled ? `Skipped ${opts.paused.cancelled} (its save dialog was cancelled) — Enter carries on, dd drops more, q stops` : "",
      warn: false,
      confirmAll: false // A pressed: y downloads all at once
    };
    helpEl.textContent = opts.paused
      ? "Enter resume one at a time · A all at once · q/Esc stop for good · j/k move · dd/x cut · p/P paste · u undo"
      : "Enter download one at a time · A all at once · q/Esc cancel · j/k move · dd/x cut (3dd, dG, dgg) · p/P paste · u/Ctrl+r undo/redo";

    function snapshot() {
      return { items: ui.items.slice(), register: ui.register.slice(), cursor: ui.cursor };
    }
    function restore(s) {
      ui.items = s.items;
      ui.register = s.register;
      ui.cursor = s.cursor;
    }
    function change(fn) {
      ui.undo.push(snapshot());
      if (ui.undo.length > 500) ui.undo.shift();
      ui.redo = [];
      fn();
      clamp();
      paint();
    }
    function clamp() {
      ui.cursor = Math.max(0, Math.min(ui.cursor, ui.items.length - 1));
    }

    function paint() {
      const n = ui.items.length;
      titleEl.replaceChildren(
        document.createTextNode(opts.paused ? "Downloads paused" : opts.title || "Download these?"),
        Object.assign(document.createElement("span"), {
          className: "sub",
          textContent: opts.paused
            ? `  ${opts.paused.done} of ${opts.paused.total} started · ${n} left`
            : `  ${n} file${n === 1 ? "" : "s"}`
        })
      );
      if (opts.paused) {
        titleEl.append(Object.assign(document.createElement("span"), { className: "state", textContent: "⏸ paused" }));
      }
      const rows = ui.items.map((item, i) => {
        const row = document.createElement("div");
        row.className = "row" + (i === ui.cursor ? " active" : "");
        const num = Object.assign(document.createElement("span"), { className: "num", textContent: String(i + 1) });
        const ext = Object.assign(document.createElement("span"), { className: "ext", textContent: item.ext });
        const name = Object.assign(document.createElement("span"), { className: "name", textContent: item.name });
        const where = Object.assign(document.createElement("span"), { className: "where", textContent: item.where });
        row.append(num, ext, name, where);
        row.addEventListener("mousedown", (event) => {
          event.preventDefault();
          ui.cursor = i;
          paint();
        });
        return row;
      });
      if (!rows.length) {
        rows.push(Object.assign(document.createElement("div"), { className: "empty", textContent: "Nothing left to download — u brings back what you cut" }));
      }
      listEl.replaceChildren(...rows);
      const cut = ui.register.length ? `${ui.register.length} cut — p / P puts ${ui.register.length === 1 ? "it" : "them"} back here; not pasted, not downloaded` : "";
      statusEl.textContent = ui.status || cut;
      statusEl.classList.toggle("warn", ui.warn || (!ui.status && !!cut));
      listEl.children[ui.cursor]?.scrollIntoView({ block: "nearest" });
    }

    function say(text, warn = false) {
      ui.status = text;
      ui.warn = warn;
      paint();
    }

    function move(delta) {
      ui.cursor += delta;
      clamp();
      ui.status = "";
      paint();
    }

    // Cut rows from..to (inclusive) into the register.
    function cut(from, to) {
      if (!ui.items.length) return;
      const a = Math.max(0, Math.min(from, to));
      const b = Math.min(ui.items.length - 1, Math.max(from, to));
      change(() => {
        ui.register = ui.items.splice(a, b - a + 1);
        ui.cursor = a;
        ui.status = "";
      });
    }
    function paste(after) {
      if (!ui.register.length) return say("Nothing cut — dd or x cuts a row", true);
      change(() => {
        const at = ui.items.length ? ui.cursor + (after ? 1 : 0) : 0;
        const moved = ui.register;
        ui.items.splice(at, 0, ...moved);
        ui.register = [];
        ui.cursor = at + moved.length - 1;
        ui.status = `Moved ${moved.length}`;
      });
    }
    function undo(back) {
      const from = back ? ui.undo : ui.redo;
      const to = back ? ui.redo : ui.undo;
      if (!from.length) return say(back ? "Nothing to undo" : "Nothing to redo", true);
      to.push(snapshot());
      restore(from.pop());
      clamp();
      ui.status = back ? "Undone" : "Redone";
      paint();
    }

    function accept(mode) {
      if (!ui.items.length) return say("Nothing to download — u brings back what you cut, q cancels", true);
      const items = ui.items.map(({ url, ext }) => ({ url, ext }));
      close();
      opts.onAccept(items, mode);
    }
    function askAll() {
      if (!ui.items.length) return say("Nothing to download — u brings back what you cut, q cancels", true);
      const n = ui.items.length;
      ui.confirmAll = true;
      say(
        n === 1
          ? "Download it now? y yes · anything else no"
          : `Download all ${n} at once? That's ${n} save dialogs straight after each other; cancelling any of them pauses the rest. y yes · anything else no`,
        true
      );
    }
    function openSettings() {
      if (!opts.onSettings) return;
      opts.onSettings();
      say("Opened the browser's download settings in a new tab — come back here and Enter when you're ready");
    }
    function cancel() {
      close();
      opts.onCancel(ui.items.map(({ url, ext }) => ({ url, ext })));
    }

    function handleKey(event) {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (ui.closed || ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(event.key)) return;
      const k = event.key;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;

      if (ui.confirmAll) {
        ui.confirmAll = false;
        ui.count = "";
        if (plain && k === "y") return accept("all");
        return say("Not all at once — Enter downloads one at a time");
      }

      if (ui.pendingD) {
        const n = ui.count ? Math.min(parseInt(ui.count, 10), 9999) : 1;
        if (ui.dPendingG) {
          ui.pendingD = ui.dPendingG = false;
          ui.count = "";
          if (plain && k === "g") return cut(0, ui.cursor);
          return paint();
        }
        if (plain && /^[0-9]$/.test(k) && (ui.count || k !== "0")) {
          ui.count += k;
          return;
        }
        if (plain && k === "g") {
          ui.dPendingG = true;
          return;
        }
        ui.pendingD = false;
        ui.count = "";
        if (plain && k === "d") return cut(ui.cursor, ui.cursor + n - 1);
        if (plain && k === "j") return cut(ui.cursor, ui.cursor + n);
        if (plain && k === "k") return cut(ui.cursor - n, ui.cursor);
        if (plain && k === "G") return cut(ui.cursor, ui.items.length - 1);
        return paint();
      }
      if (ui.pendingG) {
        ui.pendingG = false;
        ui.count = "";
        if (plain && k === "g") {
          ui.cursor = 0;
          return move(0);
        }
      }
      if (plain && /^[0-9]$/.test(k) && (ui.count || k !== "0")) {
        ui.count += k;
        return;
      }
      const n = ui.count ? Math.min(parseInt(ui.count, 10), 9999) : 1;

      if (k === "Escape" || (plain && k === "q")) {
        ui.count = "";
        return cancel();
      }
      if (k === "Enter") return accept("one");
      if (plain && k === "A") {
        ui.count = "";
        return askAll();
      }
      if (plain && k === "d") {
        ui.pendingD = true;
        return; // the count carries into the motion
      }
      ui.count = "";
      if (plain && k === "s") return openSettings();
      if (plain && k === "x") return cut(ui.cursor, ui.cursor + n - 1);
      if (plain && (k === "p" || k === "P")) return paste(k === "p");
      if (plain && k === "u") return undo(true);
      if (ctrl && k === "r") return undo(false);
      if (k === "ArrowDown" || (plain && k === "j") || (ctrl && (k === "n" || k === "j"))) return move(n);
      if (k === "ArrowUp" || (plain && k === "k") || (ctrl && (k === "p" || k === "k"))) return move(-n);
      if (ctrl && k === "d") return move(HALF_PAGE * n);
      if (ctrl && k === "u") return move(-HALF_PAGE * n);
      if (k === "Home") return move(-Infinity);
      if (k === "End" || (plain && k === "G")) return move(Infinity);
      if (plain && k === "g") {
        ui.pendingG = true;
        return;
      }
      const result = opts.resolveMove ? opts.resolveMove(event) : null;
      if (!result) return;
      if (result.to === "top") return move(-Infinity);
      if (result.to === "bottom") return move(Infinity);
      if (result.delta) move(result.delta * n);
    }

    function close() {
      if (ui.closed) return;
      ui.closed = true;
      host.remove();
    }

    paint();
    return {
      handleKey,
      close,
      isOpen: () => !ui.closed,
      // For tests.
      get items() {
        return ui.items.map((it) => it.url);
      },
      get cursor() {
        return ui.cursor;
      },
      get register() {
        return ui.register.map((it) => it.url);
      },
      get status() {
        return statusEl.textContent;
      },
      get title() {
        return titleEl.textContent;
      }
    };
  }

  globalThis.VimscopeDownloadList = { open };
})();
