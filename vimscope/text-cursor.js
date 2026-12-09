(function () {
  // Visual mode inside one piece of text — a site mode's comment (v / V
  // there). Unlike page-wide visual mode, which leans on Selection.modify,
  // this one lays the text out itself: every visible character with its
  // position, grouped into the lines they're drawn on. That gives a real
  // cursor (drawn as a block), moves that can't wander out of the text,
  // and line selections that shrink again on the way back up.
  //
  // Four modes, as vim's: normal (just the cursor), visual (v, by
  // character), visual line (V) and visual block (Ctrl+V: a rectangle —
  // the same columns, by where they're drawn, on every line between). v / V start selecting from wherever
  // the cursor is — backwards too; the same key again, or Esc, goes back
  // to normal; Esc in normal leaves.
  //
  //   h l        a character (within the line)     w b e   words
  //   j k        a line, keeping the column          0 ^ $   line start / text / end
  //   gg G       first / last character             o       other end of the selection
  //   f t F T    to the next / previous character you type on this line
  //              (t: just before it); ; or . again, , the other way.
  //              opts.findAcrossLines() true: on through the whole text
  //   y          copy (a yellow flash), back to normal; a block copies
  //              each line's part on a line of its own
  //   Y          (in normal) copy all of the text
  //   q          as Esc
  //
  // Line numbers beside the text (opts.lineNumbers(): "off", "number",
  // "relative", "both"), counted in the lines as drawn — coloured as tabs
  // mode's: relative ones in its relative-number colour
  // (opts.relativeColor()), the line's own number dim; both = the two
  // columns side by side, relative first, as there.
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop — hence the guard).
  if (globalThis.VimscopeTextCursor) return;

  const SKIP = "script, style, noscript, template";

  // Every drawn character in root: { node, offset, ch, x, y, w, h } with x/y
  // relative to root's own box (so scrolling doesn't stale them).
  function layout(root) {
    const base = root.getBoundingClientRect();
    const chars = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP) || !parent.getClientRects().length) continue;
      const data = node.data;
      for (let i = 0; i < data.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rects = range.getClientRects();
        if (!rects.length) continue;
        const r = rects[rects.length - 1];
        // Collapsed whitespace draws nothing.
        if (!r.height || (!r.width && /\s/.test(data[i]))) continue;
        chars.push({ node, offset: i, ch: data[i], x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
      }
    }
    // Lines: a character drawn clearly below the line so far starts a new one.
    const lines = [];
    let line = null;
    chars.forEach((c, i) => {
      if (!line || c.y >= line.y + line.h * 0.6 || c.x < chars[i - 1].x - 1) {
        line = { start: i, end: i, y: c.y, h: c.h };
        lines.push(line);
      } else {
        line.end = i;
        line.h = Math.max(line.h, c.h);
      }
      c.line = lines.length - 1;
    });
    return { chars, lines, width: base.width, height: base.height };
  }

  const isSpace = (ch) => /\s/.test(ch);
  const classOf = (ch) => (isSpace(ch) ? 0 : /[\p{L}\p{N}_]/u.test(ch) ? 1 : 2);

  function start(opts) {
    const root = opts.root;
    let lay = layout(root);
    if (!lay.chars.length) return null;

    const host = document.createElement("div");
    host.id = "vimscope-text-cursor-host";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "closed" });
    const flashLayer = document.createElement("div");
    const block = document.createElement("div");
    block.style.cssText =
      "position: fixed; pointer-events: none; background: rgba(249, 226, 175, 0.6); outline: 1px solid #f9e2af; border-radius: 1px; mix-blend-mode: multiply;";
    const gutter = document.createElement("div");
    gutter.style.cssText = "position: fixed; left: 0; top: 0; pointer-events: none;";
    // Visual block's rectangle: drawn here, since a page selection can
    // only be one run of text.
    const blockLayer = document.createElement("div");
    shadow.append(gutter, blockLayer, flashLayer, block);
    document.documentElement.append(host);

    // mode: "normal" | "char" | "line" | "block"
    const startMode = ["normal", "char", "line"].includes(opts.mode) ? opts.mode : opts.line ? "line" : "char";
    const s = { anchor: 0, cursor: 0, mode: startMode, goalX: null, count: "", pendingG: false, closed: false, frame: 0, pendingFind: null, lastFind: null, numbered: "" };

    // The layout again if the text reflowed (a resize, an image loading);
    // keeps the cursor and anchor on the same characters.
    function relayout() {
      const r = root.getBoundingClientRect();
      if (Math.abs(r.width - lay.width) < 1 && Math.abs(r.height - lay.height) < 1) return;
      const keep = [lay.chars[s.anchor], lay.chars[s.cursor]];
      lay = layout(root);
      if (!lay.chars.length) return close();
      const find = (c) => {
        const at = lay.chars.findIndex((x) => x.node === c.node && x.offset === c.offset);
        return at >= 0 ? at : 0;
      };
      s.anchor = find(keep[0]);
      s.cursor = find(keep[1]);
      s.numbered = "";
    }

    // ---- Line numbers ----
    // One label per line, in a layer that follows the text's box each frame.
    function paintNumbers(base) {
      const style = opts.lineNumbers ? opts.lineNumbers() : "off";
      if (style === "off") {
        if (s.numbered) {
          gutter.replaceChildren();
          s.numbered = "";
        }
        return;
      }
      const curLine = lay.chars[s.cursor].line;
      const relColor = (opts.relativeColor && opts.relativeColor()) || "#f38ba8";
      const key = `${style}|${curLine}|${lay.lines.length}|${relColor}`;
      if (key !== s.numbered) {
        s.numbered = key;
        const width = Math.max(2, String(lay.lines.length).length);
        gutter.replaceChildren();
        lay.lines.forEach((line, i) => {
          const cur = i === curLine;
          const d = document.createElement("div");
          d.style.cssText =
            `position: absolute; right: 0; top: ${line.y}px; height: ${line.h}px; display: flex; align-items: center; gap: 6px;` +
            `padding: 0 5px; border-radius: 3px; white-space: pre; font: ${Math.max(10, Math.min(13, line.h * 0.7))}px/1 ui-monospace, Menlo, Consolas, monospace;` +
            `background: rgba(30, 30, 46, ${cur ? 0.95 : 0.85}); ${cur ? "font-weight: bold;" : ""}`;
          const col = (text, cls) => {
            const span = document.createElement("span");
            span.className = cls;
            span.textContent = String(text).padStart(width, " ");
            span.style.cssText =
              cls === "rel" ? `color: ${relColor}; opacity: ${cur ? 1 : 0.8};` : `color: #cdd6f4; opacity: ${cur ? 0.9 : 0.45};`;
            d.append(span);
          };
          if (style === "relative" || style === "both") col(Math.abs(i - curLine), "rel");
          if (style === "number" || style === "both") col(i + 1, "abs");
          gutter.append(d);
        });
      }
      // The labels hang off the left edge of the text (kept on screen).
      const right = Math.max(base.left - 6, 34);
      gutter.style.transform = `translate(${right}px, ${base.top}px)`;
      gutter.style.width = "0px";
    }

    function viewRect(i) {
      const c = lay.chars[i];
      const base = root.getBoundingClientRect();
      return { left: base.left + c.x, top: base.top + c.y, width: c.w, height: c.h };
    }

    function placeBlock() {
      if (s.closed) return;
      if (!root.isConnected) return close();
      const r = viewRect(s.cursor);
      paintNumbers(root.getBoundingClientRect());
      paintBlock();
      Object.assign(block.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${Math.max(r.width, 7)}px`,
        height: `${r.height}px`
      });
      s.frame = requestAnimationFrame(placeBlock);
    }

    // Visual block: per line between the two ends, the characters drawn
    // between their two sides. → [[charIndex, ...], ...]
    function blockLines() {
      const a = lay.chars[s.anchor];
      const c = lay.chars[s.cursor];
      const left = Math.min(a.x, c.x);
      const right = Math.max(a.x + a.w, c.x + c.w);
      const out = [];
      for (let l = Math.min(a.line, c.line); l <= Math.max(a.line, c.line); l++) {
        const line = lay.lines[l];
        const row = [];
        for (let j = line.start; j <= line.end; j++) {
          const mid = lay.chars[j].x + lay.chars[j].w / 2;
          if (mid >= left && mid <= right) row.push(j);
        }
        out.push(row);
      }
      return out;
    }
    function blockRects() {
      const base = root.getBoundingClientRect();
      return blockLines()
        .filter((row) => row.length)
        .map((row) => {
          const f = lay.chars[row[0]];
          const l = lay.chars[row[row.length - 1]];
          return { left: base.left + f.x, top: base.top + lay.lines[f.line].y, width: l.x + l.w - f.x, height: lay.lines[f.line].h };
        });
    }
    let blockKey = "";
    function paintBlock() {
      if (s.mode !== "block") {
        if (blockKey) {
          blockLayer.replaceChildren();
          blockKey = "";
        }
        return;
      }
      const base = root.getBoundingClientRect();
      const key = `${s.anchor}|${s.cursor}|${base.left}|${base.top}`;
      if (key === blockKey) return;
      blockKey = key;
      blockLayer.replaceChildren(
        ...blockRects().map((r) => {
          const d = document.createElement("div");
          d.style.cssText = `position: fixed; left: ${r.left}px; top: ${r.top}px; width: ${r.width}px; height: ${r.height}px; background: rgba(137, 180, 250, 0.4);`;
          return d;
        })
      );
    }

    function select() {
      const sel = window.getSelection();
      if (s.mode === "block") {
        sel.removeAllRanges();
        return;
      }
      if (s.mode === "normal") {
        s.anchor = s.cursor;
        sel.removeAllRanges();
        return;
      }
      let a = Math.min(s.anchor, s.cursor);
      let b = Math.max(s.anchor, s.cursor);
      if (s.mode === "line") {
        a = lay.lines[lay.chars[a].line].start;
        b = lay.lines[lay.chars[b].line].end;
      }
      const from = lay.chars[a];
      const to = lay.chars[b];
      try {
        sel.setBaseAndExtent(from.node, from.offset, to.node, to.offset + 1);
      } catch {
        // A node went away mid-move; the next relayout sorts it out.
      }
    }

    // Keep the cursor line scrolloff lines from the window's edges (999:
    // centred); 0 just keeps it on screen.
    function keepInView() {
      const r = viewRect(s.cursor);
      const so = opts.scrolloff ? opts.scrolloff() : 0;
      const margin = so ? Math.min(so * r.height, (innerHeight - r.height) / 2) : 0;
      let by = 0;
      if (r.top < margin) by = r.top - margin;
      else if (r.top + r.height > innerHeight - margin) by = r.top + r.height - (innerHeight - margin);
      if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: "instant" });
      const after = viewRect(s.cursor);
      if (after.top < 0 || after.top + after.height > innerHeight) {
        const el = lay.chars[s.cursor].node.parentElement;
        el?.scrollIntoView({ block: so >= 999 ? "center" : "nearest", inline: "nearest" });
      }
    }

    function hud() {
      if (s.mode === "normal") opts.hud("-- CURSOR -- in this one (hjkl w b e 0 $ · f t F T ; , · v / V / Ctrl+V select · Y copies it all · Esc / q leave)");
      else opts.hud(`${s.mode === "line" ? "-- VISUAL LINE --" : s.mode === "block" ? "-- VISUAL BLOCK --" : "-- VISUAL --"} (hjkl w b e f t · y copies · o other end · Esc / q back to the cursor)`);
    }

    // What was copied, flashed yellow.
    function flash(rects) {
      const sel = window.getSelection();
      if (!rects && !sel.rangeCount) return;
      flashLayer.replaceChildren();
      for (const r of rects || sel.getRangeAt(0).getClientRects()) {
        if (!r.width) continue;
        const d = document.createElement("div");
        d.style.cssText = `position: fixed; left: ${r.left}px; top: ${r.top}px; width: ${r.width}px; height: ${r.height}px; background: rgba(249, 226, 175, 0.75); transition: opacity 0.35s;`;
        flashLayer.append(d);
      }
      setTimeout(() => {
        for (const d of flashLayer.children) d.style.opacity = "0";
      }, 120);
      setTimeout(() => flashLayer.replaceChildren(), 500);
    }

    // Is there a break (space, or a new line) between characters i and i+1?
    function breakAfter(i) {
      const a = lay.chars[i];
      const b = lay.chars[i + 1];
      if (!b || a.line !== b.line) return true;
      if (a.node === b.node) return b.offset !== a.offset + 1;
      return /\s/.test(a.node.data.slice(a.offset + 1)) || /\s/.test(b.node.data.slice(0, b.offset));
    }
    const cls = (i) => classOf(lay.chars[i].ch);
    const last = () => lay.chars.length - 1;

    function wordForward(i) {
      const c = cls(i);
      // Through the rest of this word…
      while (i < last() && c !== 0 && !breakAfter(i) && cls(i + 1) === c) i++;
      // …then past the spaces.
      if (i < last()) i++;
      while (i < last() && cls(i) === 0) i++;
      return i;
    }

    function wordBackward(i) {
      if (i > 0) i--;
      while (i > 0 && cls(i) === 0) i--;
      const c = cls(i);
      while (i > 0 && !breakAfter(i - 1) && cls(i - 1) === c) i--;
      return i;
    }

    function wordEnd(i) {
      if (i < last()) i++;
      while (i < last() && cls(i) === 0) i++;
      const c = cls(i);
      while (i < last() && !breakAfter(i) && cls(i + 1) === c) i++;
      return i;
    }

    function lineMove(i, delta) {
      const from = lay.chars[i];
      const target = Math.max(0, Math.min(lay.lines.length - 1, from.line + delta));
      if (s.goalX === null) s.goalX = from.x + from.w / 2;
      const line = lay.lines[target];
      let best = line.start;
      let bestD = Infinity;
      for (let j = line.start; j <= line.end; j++) {
        const c = lay.chars[j];
        const d = Math.abs(c.x + c.w / 2 - s.goalX);
        if (d < bestD) [best, bestD] = [j, d];
      }
      return best;
    }

    // f / t / F / T: the nth next (or previous) of ch from i; t and T stop
    // one short of it. -1 when there isn't one. repeat: a ; / , after t,
    // which mustn't find the one it's already next to.
    const sameCh = (a, b) => a === b || (isSpace(a) && isSpace(b));
    function findChar(i, find, n, repeat) {
      const forward = find.kind === "f" || find.kind === "t";
      const till = find.kind === "t" || find.kind === "T";
      // This line only, as vim — unless set to go on through the text.
      const across = opts.findAcrossLines ? opts.findAcrossLines() : false;
      const line = lay.lines[lay.chars[i].line];
      const lo = across ? 0 : line.start;
      const hi = across ? last() : line.end;
      let at = i;
      for (let k = 0; k < n; k++) {
        let j = at + (forward ? 1 : -1);
        if (till && (k > 0 || repeat)) j += forward ? 1 : -1;
        while (j >= lo && j <= hi && !sameCh(lay.chars[j].ch, find.ch)) j += forward ? 1 : -1;
        if (j < lo || j > hi) return k ? at : -1;
        at = till ? j + (forward ? -1 : 1) : j;
      }
      return at;
    }

    function handleKey(event) {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (s.closed) return;
      const k = event.key;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return;
      if (s.pendingFind) {
        const kind = s.pendingFind.kind;
        const n0 = s.pendingFind.n;
        s.pendingFind = null;
        if (k === "Escape" || k.length !== 1 || event.ctrlKey || event.altKey || event.metaKey) return;
        relayout();
        if (s.closed) return;
        s.lastFind = { kind, ch: k };
        const to = findChar(s.cursor, s.lastFind, n0, false);
        if (to < 0) {
          const across = opts.findAcrossLines ? opts.findAcrossLines() : false;
          opts.hud(`No ${k === " " ? "space" : k} ${kind === "f" || kind === "t" ? "after" : "before"} the cursor${across ? "" : " on this line"}`);
          setTimeout(() => !s.closed && hud(), 1200);
          return;
        }
        s.goalX = null;
        s.cursor = to;
        select();
        keepInView();
        paintNumbers(root.getBoundingClientRect());
        return;
      }
      if (k === "Escape" || (k === "q" && !event.ctrlKey && !event.altKey && !event.metaKey)) {
        s.count = "";
        s.pendingG = false;
        if (s.mode === "normal") return close();
        s.mode = "normal";
        select();
        return hud();
      }
      // Ctrl+V (or Ctrl+Q, as vim on systems where Ctrl+V pastes): visual
      // block, on and off.
      if (event.ctrlKey && !event.altKey && !event.metaKey && (k === "v" || k === "V" || k === "q" || k === "Q")) {
        if (s.mode === "normal") s.anchor = s.cursor;
        s.mode = s.mode === "block" ? "normal" : "block";
        select();
        return hud();
      }
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (/^[0-9]$/.test(k) && (s.count || k !== "0")) {
        s.count += k;
        return;
      }
      const n = s.count ? Math.min(parseInt(s.count, 10), 999) : 1;
      s.count = "";
      relayout();
      if (s.closed) return;
      const line = lay.lines[lay.chars[s.cursor].line];
      let to = s.cursor;
      let vertical = false;
      if (s.pendingG) {
        s.pendingG = false;
        if (k === "g") to = 0;
      } else if (k === "g") {
        s.pendingG = true;
        return;
      } else if (k === "h" || k === "ArrowLeft") to = Math.max(line.start, s.cursor - n);
      else if (k === "l" || k === "ArrowRight") to = Math.min(line.end, s.cursor + n);
      else if (k === "j" || k === "ArrowDown") {
        to = lineMove(s.cursor, n);
        vertical = true;
      } else if (k === "k" || k === "ArrowUp") {
        to = lineMove(s.cursor, -n);
        vertical = true;
      } else if (k === "w") for (let i = 0; i < n; i++) to = wordForward(to);
      else if (k === "b") for (let i = 0; i < n; i++) to = wordBackward(to);
      else if (k === "e") for (let i = 0; i < n; i++) to = wordEnd(to);
      else if (k === "0" || k === "Home") to = line.start;
      else if (k === "^") {
        to = line.start;
        while (to < line.end && cls(to) === 0) to++;
      } else if (k === "$" || k === "End") to = line.end;
      else if (k === "G") to = last();
      else if (k === "f" || k === "t" || k === "F" || k === "T") {
        s.pendingFind = { kind: k, n };
        return;
      } else if (k === ";" || k === "." || k === ",") {
        if (!s.lastFind) return;
        const flip = { f: "F", F: "f", t: "T", T: "t" };
        const find = k === "," ? { kind: flip[s.lastFind.kind], ch: s.lastFind.ch } : s.lastFind;
        const found = findChar(s.cursor, find, n, true);
        if (found < 0) return;
        to = found;
      }
      else if (k === "o") {
        [s.anchor, s.cursor] = [s.cursor, s.anchor];
        to = s.cursor;
      } else if (k === "v" || k === "V" || k === "i") {
        const next = k === "v" ? "char" : k === "V" ? "line" : "normal";
        if (s.mode === "normal") s.anchor = s.cursor;
        s.mode = s.mode === next ? "normal" : next;
        hud();
      } else if (k === "Y" && s.mode === "normal") {
        const text = (root.innerText || root.textContent || "").trim();
        flash([root.getBoundingClientRect()]);
        if (text) opts.copyText(text);
        return;
      } else if (k === "y") {
        if (s.mode === "normal") return;
        let text;
        if (s.mode === "block") {
          text = blockLines().map((row) => row.map((j) => lay.chars[j].ch).join("").trimEnd()).join("\n");
          flash(blockRects());
        } else {
          text = window.getSelection().toString();
          flash();
        }
        if (text) opts.copyText(text);
        // Back to normal, on the start of what was copied (as vim).
        let start = Math.min(s.anchor, s.cursor);
        if (s.mode === "line") start = lay.lines[lay.chars[start].line].start;
        if (s.mode === "block") start = blockLines().find((row) => row.length)?.[0] ?? start;
        s.mode = "normal";
        s.cursor = start;
        select();
        hud();
        return;
      } else return;
      if (!vertical) s.goalX = null;
      s.cursor = to;
      select();
      keepInView();
      paintNumbers(root.getBoundingClientRect());
    }

    function close() {
      if (s.closed) return;
      s.closed = true;
      cancelAnimationFrame(s.frame);
      host.remove();
      const sel = window.getSelection();
      if (sel.focusNode) sel.collapse(sel.focusNode, sel.focusOffset);
      opts.onExit?.();
    }

    select();
    hud();
    keepInView();
    placeBlock();

    return {
      handleKey,
      close,
      isOpen: () => !s.closed,
      // For tests.
      get mode() {
        return s.mode;
      },
      get cursorChar() {
        const c = lay.chars[s.cursor];
        return c ? c.ch : "";
      },
      get cursorIndex() {
        return s.cursor;
      },
      get lineCount() {
        return lay.lines.length;
      },
      get numbers() {
        return [...gutter.children].map((d) => [...d.children].map((c) => c.textContent.trim()).join(" "));
      },
      get numberColors() {
        return [...gutter.children].map((d) => [...d.children].map((c) => c.className + ":" + c.style.color).join(" "));
      }
    };
  }

  globalThis.VimscopeTextCursor = { start, layout };
})();
