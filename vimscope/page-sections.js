(function () {
  // Page sections: bookmarks for a stretch of a page — from this text to
  // that text, this element to that one, or this height on the page to
  // that one — each with a label and a colour, that you vim through (g S).
  // The page's version of video timestamps (video-stamps.js), and the same
  // menu: page-nav.js opens it with a page target, so its list, its map
  // (the timeline, with the page's length for the line), labels, colours,
  // filter, delete and undo all work the same.
  //
  // They're real bookmarks, in "Other bookmarks › Vimscope page sections ›
  // <page title>" (background.js makes them; each page folder starts with
  // a link to the page). Everything about one is in the bookmark:
  //   URL    the page + #vimscope-sec=<base64url JSON { a, b }>&color=RRGGBB
  //          a / b: where it starts / ends — an anchor (below)
  //   title  "§ 12–30% Label" — the label is whatever follows the
  //          percentages, so renaming it in bookmarks mode relabels it.
  //
  // An anchor is { y, pct } — the place on the page, px from the top and
  // how far down (0–1) — plus, when it was made from one:
  //   el  an element's locator (page-nav.js's elementLocator()) — the e
  //       menu's S, on links, buttons, media, inputs, anything it lists
  //   q   a stretch of text { text } — visual mode's S: the selection's
  //       first words (a) or last words (b)
  //   el + f  g s's line: the element on that line and how far down it
  //       (0–1) the line is — so it follows the content when zooming
  //       reflows the page (text wraps differently, the page gets taller)
  // Found again in that order: the element, the text, else how far down
  // the page it was (pct × the page's height now — y in px only means the
  // same place at the zoom it was made at).
  //
  // Loaded as a content script and importScripts'd by background.js.
  if (globalThis.VimscopePageSections) return;

  const HASH_KEY = "vimscope-sec";
  const FOLDER_NAME = "Vimscope page sections";
  const HASH_RE = /[#&]vimscope-sec=([A-Za-z0-9_-]+)/;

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

  // Which page a URL is: the address without its #fragment.
  function pageKey(url) {
    return String(url || "").split("#")[0];
  }

  const cleanAnchor = (a) => {
    if (!a || typeof a !== "object" || !Number.isFinite(a.y)) return null;
    const out = { y: Math.max(0, Math.round(a.y)), pct: Number.isFinite(a.pct) ? Math.min(1, Math.max(0, a.pct)) : 0 };
    if (a.el && typeof a.el === "object" && a.el.tag) out.el = a.el;
    // f: the place is this far down its element (0–1) — g s's line
    // anchors, which follow the content at any zoom (see page-nav.js).
    if (out.el && Number.isFinite(a.f)) out.f = Math.min(1, Math.max(0, Math.round(a.f * 1000) / 1000));
    if (a.q && typeof a.q === "object" && typeof a.q.text === "string" && a.q.text.trim()) out.q = { text: a.q.text.slice(0, 120) };
    return out;
  };

  // #vimscope-sec=…&color=f38ba8 → { a, b, color } or null.
  function parseSection(url) {
    const m = HASH_RE.exec(String(url || ""));
    if (!m) return null;
    let data;
    try {
      data = JSON.parse(unb64url(m[1]));
    } catch {
      return null;
    }
    const a = cleanAnchor(data && data.a);
    if (!a) return null;
    const b = cleanAnchor(data.b);
    const hash = String(url).split("#")[1] || "";
    const c = (new URLSearchParams(hash).get("color") || "").toLowerCase();
    return { a, b, color: /^[0-9a-f]{6}$/.test(c) ? "#" + c : null };
  }

  // The bookmark URL for a section on pageUrl.
  function sectionUrl(pageUrl, { a, b = null, color = null }) {
    const base = pageKey(pageUrl);
    const data = b64url(JSON.stringify(b ? { a: cleanAnchor(a), b: cleanAnchor(b) } : { a: cleanAnchor(a) }));
    const c = color ? `&color=${color.replace(/^#/, "").toLowerCase()}` : "";
    return `${base}#${HASH_KEY}=${data}${c}`;
  }

  const pctText = (p) => `${Math.round(Math.min(1, Math.max(0, p)) * 100)}`;
  // "12–30%" (or "12%" for one place).
  function placeText({ a, b }) {
    if (!b) return `${pctText(a.pct)}%`;
    const [x, y] = a.pct <= b.pct ? [a, b] : [b, a];
    return `${pctText(x.pct)}–${pctText(y.pct)}%`;
  }

  function sectionTitle(sec) {
    const label = (sec.label || "").trim();
    return `§ ${placeText(sec)}${label ? " " + label : ""}`;
  }

  // The label part of a bookmark title: whatever follows "§ 12–30%".
  const LEADING = /^\s*§?\s*\d{1,3}%?(?:\s*[–-]\s*\d{1,3}%)?\s*/;
  function labelFromTitle(title) {
    return String(title || "").replace(LEADING, "").trim();
  }

  const byPlace = (x, y) => x.start - y.start || (x.end ?? x.start) - (y.end ?? y.start) || String(x.id).localeCompare(String(y.id));

  const helpers = { HASH_KEY, FOLDER_NAME, pageKey, parseSection, sectionUrl, sectionTitle, placeText, labelFromTitle, byPlace, b64url };

  if (typeof document === "undefined") {
    globalThis.VimscopePageSections = helpers;
    return;
  }

  // ---------------------------------------------------------------------
  // The band: a section shown on the page — a tint the width of the page
  // from its start to its end, edged in its colour, with its label in a
  // tab at the top. Absolute in the document, so it scrolls with the page.
  // One at a time.

  let band = null;
  let fadeTimer = 0;
  function showBand({ start, end, color, label, place }) {
    hideBand(true);
    clearLines();
    const c = color || "#ffd93d";
    const root = document.scrollingElement || document.documentElement;
    // Kept inside the page as it is: a band past its end would make the
    // page taller, which stops infinite scroll loading more, and skews the
    // percentages of anything made while it shows.
    const pageH = root.scrollHeight;
    const bottom = Math.min(pageH, Math.max(start, end ?? start));
    const top = Math.max(0, Math.min(bottom - 6, Math.min(start, end ?? start)));
    const h = Math.max(6, bottom - top);
    band = document.createElement("div");
    band.className = "vimscope-page-section-band";
    band.style.cssText = [
      "all:initial",
      "position:absolute",
      "left:0",
      `top:${top}px`,
      `width:${Math.max(root.scrollWidth, document.documentElement.clientWidth)}px`,
      `height:${h}px`,
      `background:${c}22`,
      `border-top:2px solid ${c}`,
      `border-bottom:2px solid ${c}`,
      `box-shadow:inset 6px 0 0 ${c}`,
      "box-sizing:border-box",
      "pointer-events:none",
      "z-index:2147483646",
      "transition:opacity 0.5s"
    ].join(";");
    const tab = document.createElement("div");
    tab.textContent = `§ ${place || ""}${label ? " " + label : ""}`.trim();
    tab.style.cssText = [
      "all:initial",
      "position:sticky",
      "top:8px",
      "display:inline-block",
      "margin:6px 0 0 12px",
      `background:${c}`,
      "color:#1e1e2e",
      "font:bold 12px/1.5 ui-monospace,'SF Mono',Menlo,Consolas,monospace",
      "padding:1px 8px",
      "border-radius:4px",
      "max-width:70vw",
      "overflow:hidden",
      "text-overflow:ellipsis",
      "white-space:nowrap",
      "box-shadow:0 2px 8px rgba(0,0,0,0.35)"
    ].join(";");
    band.append(tab);
    band.__lines = { top, bottom: end != null ? bottom : null, color: c };
    document.documentElement.append(band);
    return band;
  }

  // After a band fades: dotted lines in its colour where it starts and
  // ends, so you can still see the section's edges. They stay until the
  // next band (or clearLines()).
  let lines = [];
  function clearLines() {
    lines.forEach((el) => el.remove());
    lines = [];
  }
  function showLines({ top, bottom, color }) {
    clearLines();
    const root = document.scrollingElement || document.documentElement;
    const width = Math.max(root.scrollWidth, document.documentElement.clientWidth);
    for (const y of bottom != null ? [top, bottom - 2] : [top]) {
      const el = document.createElement("div");
      el.className = "vimscope-page-section-line";
      el.style.cssText = [
        "all:initial",
        "position:absolute",
        "left:0",
        `top:${Math.max(0, Math.min(root.scrollHeight - 2, y))}px`,
        `width:${width}px`,
        "height:0",
        `border-top:2px dotted ${color}`,
        "pointer-events:none",
        "z-index:2147483646"
      ].join(";");
      document.documentElement.append(el);
      lines.push(el);
    }
  }

  // fadeAfter: ms to keep it, then fade it out; true: now, no fade.
  function hideBand(now = false, fadeAfter = 0) {
    clearTimeout(fadeTimer);
    const el = band;
    if (!el) return;
    if (now === true) {
      el.remove();
      band = null;
      return;
    }
    fadeTimer = setTimeout(() => {
      el.style.opacity = "0";
      setTimeout(() => {
        el.remove();
        if (band === el) {
          band = null;
          if (el.__lines) showLines(el.__lines);
        }
      }, 550);
    }, fadeAfter);
  }

  // ---------------------------------------------------------------------
  // Text anchors: a stretch of the page's text, found again by its words
  // (whitespace squeezed, so line breaks and indents don't matter).

  // The page's text as one string (runs of whitespace as one space), and
  // for each of its characters the text node and offset it came from.
  function pageText() {
    const nodes = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (p.closest(".vimscope-page-section-band, .vimscope-page-section-line")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let text = "";
    const map = []; // [node, offset] per character of text
    let space = true;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push(n);
      const v = n.nodeValue;
      for (let i = 0; i < v.length; i++) {
        const ch = v[i];
        if (/\s/.test(ch)) {
          if (space) continue;
          space = true;
          text += " ";
        } else {
          space = false;
          text += ch;
        }
        map.push([n, i]);
      }
      if (text.length > 3e6) break;
    }
    return { text, map };
  }

  const squeeze = (s) => String(s || "").replace(/\s+/g, " ").trim();

  // Where a text anchor is now: px from the top of its first (a) or last
  // (edge "end") character — of the match nearest where it was — or null.
  function findText(q, edge, nearY, cache) {
    const want = squeeze(q.text);
    if (!want) return null;
    const pt = cache.pt || (cache.pt = pageText());
    let best = null;
    let bestDist = Infinity;
    let at = pt.text.indexOf(want);
    let tries = 0;
    while (at >= 0 && tries++ < 50) {
      const i = edge === "end" ? at + want.length - 1 : at;
      const [node, offset] = pt.map[i] || [];
      if (node && node.isConnected) {
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, Math.min(node.nodeValue.length, offset + 1));
        const r = range.getBoundingClientRect();
        if (r.width || r.height) {
          const y = (edge === "end" ? r.bottom : r.top) + scrollY;
          const dist = Math.abs(y - nearY);
          if (dist < bestDist) {
            best = y;
            bestDist = dist;
          }
        }
      }
      at = pt.text.indexOf(want, at + 1);
    }
    return best;
  }

  // A selection → its two text anchors (first and last words).
  function selectionAnchors(selection) {
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const text = squeeze(range.toString());
    if (!text) return null;
    const rects = [...range.getClientRects()].filter((r) => r.width || r.height);
    if (!rects.length) return null;
    const top = Math.min(...rects.map((r) => r.top)) + scrollY;
    const bottom = Math.max(...rects.map((r) => r.bottom)) + scrollY;
    const words = text.split(" ");
    const first = words.slice(0, 8).join(" ").slice(0, 80);
    const last = words.slice(-8).join(" ").slice(-80);
    return { a: { y: top, q: { text: first } }, b: { y: bottom, q: { text: last } }, text };
  }

  globalThis.VimscopePageSections = { ...helpers, showBand, hideBand, clearLines, findText, selectionAnchors, squeeze };
})();
