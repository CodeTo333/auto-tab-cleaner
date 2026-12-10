(function () {
  // Element browser for page navigation (page-nav.js's `e`): every link,
  // button, video and audio element the page has loaded so far, as a list
  // docked to the side of the page, moved through with the same keys as
  // tabs and bookmarks mode. The cursor's element is scrolled into view and
  // outlined on the page as you go, so the list doubles as a way to walk
  // the page itself.
  //
  //   j/k ↓/↑ Ctrl+n/p   move (a count works: 5j)
  //   gg / G             first / last
  //   Ctrl+d / Ctrl+u    10 rows down / up
  //   /                  fuzzy search (Enter keeps it, Esc clears it)
  //   Tab / Shift+Tab    cycle All → Links → Media → Buttons → Inputs (not
  //                      when opened on one kind — browseLinks / browseMedia
  //                      / browseButtons / browseInputs / browseAll lock
  //                      the list to it)
  //   Enter / l / o      follow the link, press the button, play/pause
  //                      media, put the cursor in the input box
  //   Shift+Enter / O    open the link (or image) in a new background tab
  //                      (stays open)
  //   Space              on a link or image: select it (for d / Enter /
  //                      B below) and go down a row; otherwise click it and stay open
  //                      (Space again undoes a like); plays / pauses
  //                      video and audio; on an input box, the same as
  //                      Enter
  //   Enter              with links selected: download them
  //   d                  download the selected (or the cursor's link /
  //                      image) — background.js's chrome.downloads
  //   B                  bookmark the selected links (or the cursor's):
  //                      into Ctrl+D's quick folder (else the Bookmarks
  //                      bar), several into a new folder named after the
  //                      page
  //   *                  select every file link in the list (pdf, pptx,
  //                      zip… — fileExtOf()), or every link and image if
  //                      none are files; * again unselects them
  //   p                  previews on/off (options page too)
  //   m                  mute / unmute media
  //   y                  copy the link's URL
  //   b                  bookmark this element: the bookmark opens the
  //                      page and scrolls to it (page-nav.js)
  //   M                  mark this element: M, then a key (" then the key
  //                      comes back to it, like m marks)
  //   f                  focus the element and close
  //   r                  rescan now (it also rescans by itself as the page
  //                      adds content — infinite scroll, lazy loading)
  //   H / J / K / L      dock: toward the side the list is already on
  //                      halves it that way (L L L: a quarter, then an
  //                      eighth of the width, on the right; K K: the top
  //                      quarter); toward the other side moves it there at
  //                      the same size. _ full height, | full width, =
  //                      back to the default size and place (options page,
  //                      which can also make it reopen where you left it).
  //   .                  hide the list (keys keep working, the outline and
  //                      a small "3/40" tag stay); . again brings it back
  //   a                  auto-fit on/off: reshape around the highlighted
  //                      element so the list never covers it (options too)
  //   q / Esc            close (either clears a search first, staying on
  //                      the element you were on, then the selection)
  //
  // page-nav.js routes every key here through handleKey() while it's open
  // (handleModalKey), and hands over its element walker, click simulation
  // and clipboard helpers so all of page navigation finds and clicks
  // things the same way. resolveMove (the same one the ? panel gets) lets
  // remapped page scroll keys move the cursor too.
  //
  // opts.source swaps the page's links & co. for someone else's items —
  // site-modes.js's list view (Tab in a site mode): its collect() gives
  // the rows, its handleKey() sees each key first.
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop, so it can run twice in one tab — hence the guard).
  if (globalThis.VimscopePageElements) return;

  const MAX_ITEMS = 3000;
  // Text blocks have their own cap, so a wordy page can't crowd out the
  // links and buttons further down.
  const MAX_TEXT_ITEMS = 1500;
  const HALF_PAGE = 10;
  const RESCAN_THROTTLE_MS = 1000;
  const FILTERS = ["all", "link", "media", "button", "input", "text"];
  // Which kinds the menu lists at all (options page "Element list", or z
  // then a kind's letter inside it): { link, media, button, input, text },
  // each on unless false. A kind that's off is left out of All and the
  // Tab cycle — except when the menu was opened on just that kind.
  const KINDS_KEY = "vimscopeElementsKinds";
  const KIND_LETTERS = { l: "link", m: "media", b: "button", i: "input", t: "text" };
  const MARGIN = 12;
  const MIN_WIDTH = 220;
  const MIN_HEIGHT = 100;
  // Settings (options.html, "Element list"):
  //   DEFAULT_DOCK_KEY  where and how big it opens — { x, w, y, h } below
  //   REMEMBER_DOCK_KEY reopen where you last left it instead (default off)
  //   AUTO_FIT_KEY      reshape around the highlighted element so the list
  //                     never covers it (default off; a toggles it too)
  // and DOCK_KEY, the last dock, for REMEMBER_DOCK_KEY.
  const DOCK_KEY = "vimscopeElementsDock";
  const DEFAULT_DOCK_KEY = "vimscopeElementsDefaultDock";
  const REMEMBER_DOCK_KEY = "vimscopeElementsRememberDock";
  const AUTO_FIT_KEY = "vimscopeElementsAutoFit";
  // Previews beside each row (a mini copy of the button, the video's
  // current frame, the image). Default on; p toggles it too.
  const PREVIEWS_KEY = "vimscopeElementsPreviews";

  // { x: "left" | "right" | "center" | "full", w: fraction of the width,
  //   y: "top" | "bottom" | "center" | "full", h: fraction of the height }
  // Built-in default: bottom-right, half the height, 40% of the width.
  const BUILT_IN_DOCK = { x: "right", w: 0.4, y: "bottom", h: 0.5 };

  function cleanDock(d) {
    const out = { ...BUILT_IN_DOCK };
    if (!d || typeof d !== "object") return out;
    if (["left", "right", "center", "full"].includes(d.x)) out.x = d.x;
    if (["top", "bottom", "center", "full"].includes(d.y)) out.y = d.y;
    if (Number.isFinite(d.w) && d.w > 0 && d.w <= 1) out.w = d.w;
    if (Number.isFinite(d.h) && d.h > 0 && d.h <= 1) out.h = d.h;
    if (out.x === "full") out.w = 1;
    if (out.y === "full") out.h = 1;
    return out;
  }

  const settings = { defaultDock: { ...BUILT_IN_DOCK }, remember: false, autoFit: false, previews: true, lastDock: null, kinds: {} };
  const kindOn = (kind) => settings.kinds[kind] !== false;
  function applySettings(r) {
    if (!r) return;
    if (DEFAULT_DOCK_KEY in r) settings.defaultDock = cleanDock(r[DEFAULT_DOCK_KEY]);
    if (REMEMBER_DOCK_KEY in r) settings.remember = !!r[REMEMBER_DOCK_KEY];
    if (AUTO_FIT_KEY in r) settings.autoFit = !!r[AUTO_FIT_KEY];
    if (PREVIEWS_KEY in r) settings.previews = r[PREVIEWS_KEY] !== false;
    if (DOCK_KEY in r) settings.lastDock = r[DOCK_KEY] ? cleanDock(r[DOCK_KEY]) : null;
    if (KINDS_KEY in r) settings.kinds = r[KINDS_KEY] && typeof r[KINDS_KEY] === "object" ? { ...r[KINDS_KEY] } : {};
  }
  try {
    chrome.storage.local.get([DOCK_KEY, DEFAULT_DOCK_KEY, REMEMBER_DOCK_KEY, AUTO_FIT_KEY, PREVIEWS_KEY, KINDS_KEY]).then(applySettings, () => {});
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      applySettings(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.newValue])));
    });
  } catch {
    // No extension context (tests): the built-in defaults.
  }
  function store(values) {
    try {
      chrome.storage.local.set(values).catch(() => {});
    } catch {
      // As above.
    }
  }

  const FILTER_LABELS = { all: "All", link: "Links", button: "Buttons", media: "Media", input: "Inputs", text: "Text" };
  const KIND_LABELS = { link: "link", button: "button", media: "video", input: "input", text: "text", item: "" };

  // Blocks of text: paragraphs, headings, list items, quotes, code, table
  // cells and the like with some text in them; or any other element with
  // a good run of text of its own (sites that put text in plain divs and
  // spans). Not links, buttons or form fields — those are their own kinds.
  const TEXT_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE", "PRE", "DT", "DD", "FIGCAPTION", "TD", "TH", "CAPTION", "LEGEND"]);
  const NOT_TEXT = new Set(["A", "BUTTON", "LABEL", "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "SELECT", "OPTION", "INPUT", "svg", "SVG", "TEMPLATE", "HEAD", "TITLE"]);
  function ownText(el) {
    let t = "";
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue;
    return collapse(t);
  }
  // The text in el that isn't inside a link, button or form field in it
  // — a paragraph that's only a link and a button isn't a block of text.
  const CONTROL = "a[href], button, [role='button'], input, select, textarea, label";
  function looseText(el, enough) {
    let t = "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (p && p !== el && p.closest(CONTROL) && el.contains(p.closest(CONTROL))) continue;
      t += n.nodeValue;
      if (t.length > enough * 4) break;
    }
    return collapse(t);
  }
  function isTextBlock(el) {
    if (NOT_TEXT.has(el.tagName)) return false;
    // Headings count however short; other blocks need a sentence's worth.
    if (/^H[1-6]$/.test(el.tagName)) return looseText(el, 1).length >= 1;
    if (TEXT_TAGS.has(el.tagName)) return looseText(el, 12).length >= 12;
    return ownText(el).length >= 40;
  }
  // Virtual list: rows are a fixed height and only the ones in (or near)
  // the list's scroll window exist, so thousands of items cost the same
  // as thirty.
  const ROW_H = 28;
  const OVERSCAN = 8;
  const PREVIEW_MAX_W = 120;
  const PREVIEW_MAX_H = ROW_H - 6;
  // Images count as media when they stand on their own (not inside a
  // listed link, which already covers them) and are either big enough to
  // be content or animated (GIFs, YouTube's animated comment images).
  const MIN_IMAGE = 40;
  const ANIMATED_IMAGE = /\.gif(?:$|[?#])|animated|\.apng(?:$|[?#])/i;
  const SVG_NS = "http://www.w3.org/2000/svg";

  const BUTTON_SELECTOR = [
    "button",
    "summary",
    "input[type=button]",
    "input[type=submit]",
    "input[type=reset]",
    "input[type=image]",
    "[role=button]",
    "[role=link]",
    "[role=menuitem]",
    "[role=tab]",
    "[role=switch]",
    "[role=checkbox]"
  ].join(",");

  // Boxes you can type into (or pick from): text-like inputs, textareas,
  // selects, contenteditable roots, role=textbox/searchbox.
  const TEXT_INPUT_TYPES = new Set([
    "", "text", "search", "email", "url", "tel", "password", "number",
    "date", "datetime-local", "month", "week", "time"
  ]);

  function isInputBox(el) {
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return !el.readOnly;
    if (tag === "INPUT") return !el.readOnly && TEXT_INPUT_TYPES.has((el.getAttribute("type") || "").toLowerCase());
    const ce = el.getAttribute("contenteditable");
    if (ce !== null && ce !== "false") return !el.parentElement?.isContentEditable;
    const role = el.getAttribute("role");
    return role === "textbox" || role === "searchbox";
  }

  const STYLE = `
    .panel {
      position: fixed; box-sizing: border-box;
      display: flex; flex-direction: column; pointer-events: auto;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
      font: 13px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      overflow: hidden;
    }
    .header { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 8px 12px; border-bottom: 1px solid #313244; }
    .title { color: #cba6f7; font-weight: bold; }
    .filter { opacity: 0.5; }
    .filter.on { opacity: 1; color: #1e1e2e; background: #cba6f7; border-radius: 3px; padding: 0 5px; }
    .search { padding: 4px 12px; border-bottom: 1px solid #313244; color: #f9e2af; white-space: pre; overflow: hidden; }
    .search .caret { display: inline-block; width: 0.6em; background: #f9e2af; animation: blink 1s steps(1) infinite; }
    @keyframes blink { 50% { opacity: 0; } }
    .list { flex: 1 0 ${ROW_H}px; overflow-y: auto; position: relative; }
    .spacer { position: relative; }
    .row {
      position: absolute; left: 0; right: 0; height: ${ROW_H}px; box-sizing: border-box;
      display: flex; gap: 8px; align-items: center; padding: 0 12px; cursor: pointer; white-space: nowrap;
    }
    .preview {
      flex: none; display: flex; align-items: center; justify-content: center; position: relative;
      max-width: ${PREVIEW_MAX_W}px; height: ${PREVIEW_MAX_H}px; overflow: hidden; pointer-events: none;
    }
    .preview:empty { display: none; }
    .preview img.thumb, .preview canvas { max-height: ${PREVIEW_MAX_H}px; max-width: ${PREVIEW_MAX_W}px; border-radius: 3px; }
    .row.active { background: #313244; }
    .row.selected { box-shadow: inset 3px 0 0 #f9e2af; }
    .row.selected .text { color: #f9e2af; }
    .sel { flex: none; width: 0.8em; color: #f9e2af; }
    .filter.selcount { opacity: 1; color: #f9e2af; }
    .kind { flex: none; width: 4.2em; font-size: 0.8em; }
    .kind.link { color: #89b4fa; }
    .kind.button { color: #f9e2af; }
    .kind.media { color: #f38ba8; }
    .kind.input { color: #a6e3a1; }
    .kind.textblock { color: #cba6f7; }
    .kind.item { display: none; }
    .on-state { color: #a6e3a1; font-size: 0.85em; }
    .text { overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; max-width: 70%; }
    .url { overflow: hidden; text-overflow: ellipsis; flex: 1 1 0; opacity: 0.5; font-size: 0.9em; }
    .empty { padding: 6px 12px; opacity: 0.5; }
    .notice { flex: none; padding: 4px 12px; color: #a6e3a1; border-top: 1px solid #313244; }
    .notice:empty { display: none; }
    /* In a short panel the help line gives up its room before the list
       does: the cursor's row is never squeezed out of sight. */
    /* One short line, never wrapping: it mustn't eat the list's room in a small dock. */
    .kinds { flex: none; display: flex; gap: 4px; padding: 2px 12px; border-bottom: 1px solid #313244; overflow: hidden; white-space: nowrap; }
    .kindtoggle {
      flex: none; font: inherit; font-size: 0.7em; color: #cdd6f4; background: #313244; border: 1px solid #45475a;
      border-radius: 3px; padding: 0 5px; cursor: pointer; line-height: 1.35;
    }
    .kindtoggle:hover { border-color: #89b4fa; }
    .kindtoggle.off { opacity: 0.45; text-decoration: line-through; }
    .help { flex: 0 1 auto; min-height: 0; overflow: hidden; padding: 4px 12px; font-size: 0.8em; opacity: 0.45; border-top: 1px solid #313244; }
    .pill {
      position: fixed; right: 12px; bottom: 12px; max-width: 45vw; box-sizing: border-box;
      padding: 3px 10px; border-radius: 6px; pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
      font: 12px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    .pill .pos { color: #cba6f7; }
    .mark {
      position: fixed; pointer-events: none; border: 2px solid #f9e2af; border-radius: 4px;
      background: rgba(249, 226, 175, 0.15); box-shadow: 0 0 0 2px rgba(30, 30, 46, 0.6);
    }
  `;

  function collapse(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "";
    const s = Math.floor(seconds % 60);
    const m = Math.floor(seconds / 60) % 60;
    const h = Math.floor(seconds / 3600);
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  function shortUrl(href) {
    try {
      const u = new URL(href);
      const sameHost = u.host === location.host;
      return (sameHost ? "" : u.host) + u.pathname + u.search + u.hash;
    } catch {
      return href;
    }
  }

  function isAnimatedImage(el) {
    return ANIMATED_IMAGE.test(el.currentSrc || el.src || "");
  }

  function kindOf(el) {
    const tag = el.tagName;
    if (tag === "VIDEO" || tag === "AUDIO" || tag === "IMG") return "media";
    if (isInputBox(el)) return "input";
    if (tag === "A" && el.hasAttribute("href")) {
      const href = el.getAttribute("href").trim();
      if (/^javascript:/i.test(href)) return "button";
      return "link";
    }
    if (el.matches(BUTTON_SELECTOR)) return "button";
    return null;
  }

  function labelOf(el, kind) {
    if (kind === "text") return collapse(el.textContent).slice(0, 150);
    if (el.tagName === "IMG") {
      const name = collapse(el.alt) || collapse(el.title) || collapse(el.getAttribute("aria-label"));
      return (name || (isAnimatedImage(el) ? "animated image" : "image")).slice(0, 150);
    }
    if (kind === "media") {
      const name =
        collapse(el.getAttribute("aria-label")) ||
        collapse(el.title) ||
        decodeURIComponent((el.currentSrc || el.src || "").split(/[?#]/)[0].split("/").pop() || "") ||
        (el.tagName === "VIDEO" ? "video" : "audio");
      return name.slice(0, 150);
    }
    if (kind === "input") {
      const labelled = (el.getAttribute("aria-labelledby") || "")
        .split(/\s+/)
        .map((id) => id && el.getRootNode().getElementById?.(id)?.textContent)
        .filter(Boolean)
        .join(" ");
      const name =
        collapse(el.getAttribute("aria-label")) ||
        collapse(labelled) ||
        collapse(el.labels?.[0]?.innerText) ||
        collapse(el.getAttribute("placeholder") || el.getAttribute("aria-placeholder")) ||
        collapse(el.title) ||
        collapse(el.getAttribute("name"));
      return (name || (el.tagName === "SELECT" ? "(dropdown)" : "(text box)")).slice(0, 150);
    }
    const text =
      collapse(el.getAttribute("aria-label")) ||
      collapse(el.innerText) ||
      collapse(el.value) ||
      collapse(el.title) ||
      collapse(el.querySelector?.("img[alt]")?.alt) ||
      collapse(el.querySelector?.("[title]")?.title);
    if (text) return text.slice(0, 200);
    // An icon-only button: whatever it shows when hovered, as a backup.
    const hint = hoverHint(el);
    return hint ? `(icon) ${hint}`.slice(0, 200) : "";
  }

  // What an icon-only button calls itself somewhere other than its
  // aria-label / visible text: its tooltip, hidden text (a label that only
  // shows at wider sizes), an SVG <title>, a labelled wrapper, a tooltip
  // element next to it, or — last — its own or its component's name.
  const TOOLTIP_ATTRS = [
    "data-tooltip", "data-tooltip-text", "data-tooltip-title", "data-title-no-tooltip", "data-title",
    "data-original-title", "data-tip", "data-label", "tooltip", "aria-description", "title"
  ];
  function hoverHint(el) {
    const attrOf = (node) => {
      for (const a of TOOLTIP_ATTRS) {
        const v = collapse(node.getAttribute?.(a));
        if (v) return v;
      }
      return "";
    };
    const own = attrOf(el);
    if (own) return own;
    const described = (el.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .map((id) => id && el.getRootNode().getElementById?.(id)?.textContent)
      .filter(Boolean)
      .join(" ");
    if (collapse(described)) return collapse(described).slice(0, 80);
    const hidden = collapse(el.textContent);
    if (hidden && hidden.length <= 60) return hidden;
    const svgTitle = collapse(el.querySelector?.("svg title")?.textContent);
    if (svgTitle) return svgTitle;
    for (const child of el.querySelectorAll?.("[aria-label], [title], [data-tooltip], [data-title-no-tooltip]") || []) {
      const v = collapse(child.getAttribute("aria-label")) || attrOf(child);
      if (v) return v;
    }
    // Up a few wrappers: a labelled one, or a tooltip element beside it
    // (YouTube's tp-yt-paper-tooltip, role=tooltip).
    let node = el;
    for (let depth = 0; depth < 4 && node; depth++) {
      const parent = node.parentElement || node.getRootNode()?.host;
      if (!parent || parent === document.body) break;
      const v = collapse(parent.getAttribute("aria-label")) || attrOf(parent);
      if (v) return v;
      for (const tip of parent.querySelectorAll(":scope > tp-yt-paper-tooltip, :scope > [role=tooltip], :scope > yt-tooltip")) {
        const t = collapse(tip.textContent);
        if (t && t.length <= 80) return t;
      }
      node = parent;
    }
    // Its component's or its own name: ytd-download-button-renderer →
    // "download".
    for (let n = el, depth = 0; n && depth < 5; n = n.parentElement, depth++) {
      const name = humanName(n);
      if (name) return name;
    }
    return "";
  }

  const NAME_NOISE = /^(ytd|yt|tp|paper|button|btn|renderer|view|model|shape|icon|wrapper|container|inner|outer|default|next|spec|style|svg|el|component|c|js|ui)$/;
  function humanName(n) {
    const from = [];
    if (n.tagName.includes("-")) from.push(n.tagName.toLowerCase());
    if (n.id && !/\d{3}/.test(n.id)) from.push(n.id);
    for (const raw of from) {
      const words = raw
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[-_\s]+/)
        .filter((w) => w && !NAME_NOISE.test(w) && !/^\d+$/.test(w));
      if (words.length && words.length <= 3) return words.join(" ");
    }
    return "";
  }

  // Toggle buttons say whether they're on (a YouTube like, a checkbox),
  // so a Space-click shows its result in the row.
  function isOn(el) {
    return el.getAttribute?.("aria-pressed") === "true" || el.getAttribute?.("aria-checked") === "true";
  }

  // What's in an input box, for the row's right-hand column.
  function inputValue(el) {
    if (el.tagName === "SELECT") return collapse(el.selectedOptions?.[0]?.textContent);
    if (el.tagName === "INPUT" && el.type === "password") return el.value ? "••••••" : "";
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return collapse(el.value).slice(0, 120);
    return collapse(el.innerText).slice(0, 120);
  }

  function inputTag(el) {
    if (el.tagName === "SELECT") return "select";
    if (el.tagName === "TEXTAREA" || el.isContentEditable) return "text";
    if (el.tagName === "INPUT") return (el.getAttribute("type") || "text").toLowerCase().slice(0, 8);
    return "input";
  }

  function mediaTag(el) {
    if (el.tagName === "IMG") return isAnimatedImage(el) ? "gif" : "image";
    return el.tagName.toLowerCase();
  }

  // ---- Previews ------------------------------------------------------
  // A mini copy of a button: its subtree rebuilt with each node's computed
  // style inlined (the copy lives in our shadow root, where the page's
  // stylesheets don't reach), then scaled down to fit the row. Custom
  // elements become plain div/span so the page's own component code never
  // runs on the copies; SVG is kept as SVG, <use> resolved inline.
  const MINI_PROPS = [
    "display", "box-sizing", "width", "height", "min-width", "min-height",
    "padding-top", "padding-right", "padding-bottom", "padding-left",
    "margin-top", "margin-right", "margin-bottom", "margin-left",
    "border-top", "border-right", "border-bottom", "border-left", "border-radius",
    "background-color", "background-image", "background-size", "background-position", "background-repeat",
    "color", "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing",
    "text-transform", "text-align", "white-space", "overflow", "text-overflow",
    "flex-direction", "flex-wrap", "align-items", "justify-content", "gap", "flex-grow", "flex-shrink", "flex-basis", "order",
    "grid-template-columns", "grid-template-rows",
    "position", "top", "left", "right", "bottom", "transform", "opacity", "visibility", "vertical-align",
    "fill", "stroke", "stroke-width", "object-fit"
  ];
  const SVG_PROPS = ["fill", "stroke", "stroke-width", "fill-rule", "opacity", "color", "width", "height", "display", "transform"];
  const SKIP_TAGS = /^(script|style|link|meta|template|noscript|iframe|video|audio|object|embed|canvas|title)$/;

  function cloneStyled(src, budget) {
    if (src.nodeType === Node.TEXT_NODE) return document.createTextNode(src.textContent);
    if (src.nodeType !== Node.ELEMENT_NODE || --budget.n < 0) return null;
    const tag = src.localName;
    if (SKIP_TAGS.test(tag)) return null;
    const cs = getComputedStyle(src);
    if (cs.display === "none") return null;
    const svg = src.namespaceURI === SVG_NS;
    let out;
    if (svg && tag === "use") {
      const ref = (src.getAttribute("href") || src.getAttribute("xlink:href") || "").replace(/^#/, "");
      const target = ref && (src.getRootNode().getElementById?.(ref) || document.getElementById(ref));
      out = document.createElementNS(SVG_NS, "g");
      if (target) for (const child of target.childNodes) out.append(child.cloneNode(true));
      return out;
    }
    if (svg) {
      out = document.createElementNS(SVG_NS, tag);
      for (const a of src.attributes) {
        if (/^on/i.test(a.name) || a.name === "id" || a.name === "class" || a.name === "style") continue;
        try {
          out.setAttribute(a.name, a.value);
        } catch {
          // An attribute name SVG won't take; the copy just lacks it.
        }
      }
    } else if (tag === "img") {
      out = document.createElement("img");
      out.src = src.currentSrc || src.src;
      out.alt = "";
    } else if (tag === "input" || tag === "select") {
      // Never a password's real value; a select shows only its choice.
      out = document.createElement("span");
      out.textContent =
        tag === "select"
          ? src.selectedOptions?.[0]?.textContent || ""
          : src.type === "password"
            ? "•".repeat(Math.min(src.value.length, 12))
            : src.value || src.placeholder || "";
    } else {
      out = document.createElement(cs.display.startsWith("inline") ? "span" : "div");
    }
    for (const prop of svg ? SVG_PROPS : MINI_PROPS) out.style.setProperty(prop, cs.getPropertyValue(prop));
    if (tag === "img" || tag === "input" || tag === "select") return out;
    const children =
      tag === "slot" ? src.assignedNodes({ flatten: true }) : src.shadowRoot ? src.shadowRoot.childNodes : src.childNodes;
    for (const child of children) {
      const copy = cloneStyled(child, budget);
      if (copy) out.append(copy);
      if (budget.n < 0) break;
    }
    return out;
  }

  function miniOf(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const copy = cloneStyled(el, { n: 150 });
    if (!copy) return null;
    const scale = Math.min(1, PREVIEW_MAX_H / r.height, PREVIEW_MAX_W / r.width);
    const wrap = document.createElement("div");
    wrap.style.cssText = `position: relative; flex: none; overflow: hidden; width: ${r.width * scale}px; height: ${r.height * scale}px;`;
    copy.style.position = "absolute";
    copy.style.left = "0";
    copy.style.top = "0";
    copy.style.margin = "0";
    copy.style.width = `${r.width}px`;
    copy.style.height = `${r.height}px`;
    copy.style.transformOrigin = "0 0";
    copy.style.transform = `scale(${scale})`;
    wrap.append(copy);
    return wrap;
  }

  // A video's current frame (drawImage works on cross-origin video too —
  // the canvas just becomes unreadable, which nothing here needs), else
  // its poster.
  function drawFrame(video, canvas) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (video.readyState < 2 || !vw || !vh) return false;
    const h = PREVIEW_MAX_H;
    const w = Math.min(PREVIEW_MAX_W, Math.round((vw / vh) * h));
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== w * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    try {
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      return true;
    } catch {
      return false;
    }
  }

  function thumbImg(src) {
    const img = document.createElement("img");
    img.className = "thumb";
    img.src = src;
    img.alt = "";
    return img;
  }

  function buildPreview(item) {
    const { el, kind } = item;
    if (!el.isConnected) return null;
    if (el.tagName === "VIDEO") {
      const canvas = document.createElement("canvas");
      if (drawFrame(el, canvas)) return canvas;
      return el.poster ? thumbImg(el.poster) : null;
    }
    if (el.tagName === "IMG") return thumbImg(el.currentSrc || el.src);
    if (kind === "button" || kind === "input") return miniOf(el);
    if (kind === "link") {
      // Thumbnail links (a video's picture): the picture itself.
      const img = el.querySelector("img");
      const r = img?.getBoundingClientRect();
      if (img && r && r.width >= 24 && r.height >= 24 && (img.currentSrc || img.src)) return thumbImg(img.currentSrc || img.src);
    }
    return null;
  }

  function mediaState(el) {
    if (el.tagName === "IMG") return "";
    const state = el.paused ? "paused" : "playing";
    const muted = el.muted ? " · muted" : "";
    const time = el.duration ? ` · ${formatTime(el.currentTime)}/${formatTime(el.duration)}` : "";
    return state + muted + time;
  }

  // opts: { walkElements, isVisibleBox, simulateClick, copyText, send,
  //         fuzzyScore, resolveMove, onClose, source? }
  // A link to a file rather than a page: its path ends in an extension
  // that isn't a web page's (.pdf, .pptx, .zip — not .html, .php, .aspx).
  // Returns the extension, lower-cased, or null.
  const PAGE_EXTS = /^(html?|xhtml|shtml|php\d?|aspx?|jspx?|cgi|pl|cfm|do|action)$/i;
  function fileExtOf(href) {
    let u;
    try {
      u = new URL(href, location.href);
    } catch {
      return null;
    }
    if (!/^(https?|ftp|file):$/.test(u.protocol)) return null;
    let last = u.pathname.split("/").pop() || "";
    try {
      last = decodeURIComponent(last);
    } catch {}
    const m = /\.([a-z0-9]{1,8})$/i.exec(last);
    if (!m || !/[a-z]/i.test(m[1]) || PAGE_EXTS.test(m[1])) return null;
    return m[1].toLowerCase();
  }
  // An <a> that's a file: by its extension, or a download attribute.
  function fileLinkExt(el) {
    if (!el || el.tagName !== "A" || !el.href) return null;
    const ext = fileExtOf(el.href);
    if (ext) return ext;
    return el.hasAttribute("download") && /^(https?|ftp|file):/i.test(el.href) ? "file" : null;
  }

  function open(opts) {
    const host = document.createElement("div");
    host.id = "vimscope-elements-host";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
    // Closed, so walkElements() (which follows open shadow roots) never
    // lists the browser's own rows, and the MutationObserver on the page
    // never sees them change.
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const mark = document.createElement("div");
    mark.className = "mark";
    const panelEl = document.createElement("div");
    panelEl.className = "panel";
    const headerEl = document.createElement("div");
    headerEl.className = "header";
    const searchEl = document.createElement("div");
    searchEl.className = "search";
    const listEl = document.createElement("div");
    listEl.className = "list";
    const noticeEl = document.createElement("div");
    noticeEl.className = "notice";
    const helpEl = document.createElement("div");
    helpEl.className = "help";
    const source = opts.source || null;
    helpEl.textContent = source
      ? source.help || "/ search · q close"
      : "Enter open · Space select link / click · Enter/d download selected · B bookmark · S section (start, end) · * select files · ⇧Enter/O new tab · y copy · / search · " +
        (opts.locked ? "" : "Tab filter · ") +
        "s media settings · z then l/m/b/i/t hide or show links/media/buttons/inputs/text · n/N next/prev · r rescan · . hide · HJKL dock · _ | full · = reset · a fit · p previews · q close";
    // The kinds, on or off (paintKinds()).
    const kindsEl = document.createElement("div");
    kindsEl.className = "kinds";
    panelEl.append(headerEl, kindsEl, searchEl, listEl, noticeEl, helpEl);
    // Shown instead of the list while it's hidden with "."
    const pillEl = document.createElement("div");
    pillEl.className = "pill";
    pillEl.style.display = "none";
    shadow.append(style, mark, panelEl, pillEl);
    document.documentElement.append(host);

    const ui = {
      closed: false,
      items: [], // { el, kind, text, url }
      visible: [], // indexes into items, in display order
      cursor: 0, // position in visible
      filter: !source && FILTERS.includes(opts.filter) ? opts.filter : "all",
      locked: !!opts.locked || !!source,
      query: "",
      searching: false,
      hidden: false,
      pendingG: false,
      count: "",
      dirty: false,
      lastScan: 0,
      rescanTimer: null,
      frame: 0,
      // Links and images picked with Space or *, by element (rows are
      // rebuilt on every rescan; the elements stay).
      selected: new Set()
    };

    // A kind listed this time: on in the settings, or the one kind this
    // menu was opened on.
    const listed = (kind) => kindOn(kind) || (ui.locked && ui.filter === kind);

    function collect() {
      if (source) return source.collect().slice(0, MAX_ITEMS);
      const items = [];
      const included = new Set();
      // Text blocks listed — apart from included: a link inside a
      // paragraph is still listed itself, but text inside a link, a button
      // or another text block isn't.
      const includedText = new Set();
      let others = 0;
      let texts = 0;
      for (const el of opts.walkElements(document.documentElement)) {
        if (others >= MAX_ITEMS && texts >= MAX_TEXT_ITEMS) break;
        let kind = kindOf(el);
        if (!kind && listed("text") && texts < MAX_TEXT_ITEMS && isTextBlock(el)) kind = "text";
        if (!kind || el.disabled || !listed(kind)) continue;
        if (kind === "text" ? texts >= MAX_TEXT_ITEMS : others >= MAX_ITEMS) continue;
        if (kind === "text") {
          let inside = false;
          for (let a = el.parentElement, depth = 0; a && depth < 10; a = a.parentElement, depth++) {
            if (included.has(a) || includedText.has(a)) {
              inside = true;
              break;
            }
          }
          if (inside || !opts.isVisibleBox(el)) continue;
          includedText.add(el);
          texts++;
          items.push({ el, kind, text: labelOf(el, kind), url: "" });
          continue;
        }
        if (!opts.isVisibleBox(el)) continue;
        if (el.tagName === "IMG") {
          // Inside a link we list: the link covers it (a thumbnail).
          let inLink = false;
          for (let a = el.parentElement, depth = 0; a && depth < 8; a = a.parentElement, depth++) {
            if (included.has(a) && a.tagName === "A") {
              inLink = true;
              break;
            }
          }
          if (inLink) continue;
          const r = el.getBoundingClientRect();
          if (!isAnimatedImage(el) && (r.width < MIN_IMAGE || r.height < MIN_IMAGE)) continue;
        }
        // A button inside a link (or a role=button inside a <button>) is
        // one thing on screen; list the outer one.
        if (kind !== "media") {
          let nested = false;
          for (let a = el.parentElement, depth = 0; a && depth < 6; a = a.parentElement, depth++) {
            if (included.has(a)) {
              nested = true;
              break;
            }
          }
          if (nested) continue;
        }
        const url = kind === "link" ? el.href : kind === "media" ? el.currentSrc || el.src || "" : "";
        const text = labelOf(el, kind);
        // A thumbnail link right before its title link (the same href) —
        // one entry, labelled with whichever has the better text.
        const prev = items[items.length - 1];
        if (kind === "link" && prev && prev.kind === "link" && prev.url === url) {
          if (text.length > prev.text.length) prev.text = text;
          included.add(el);
          continue;
        }
        if (kind === "link" && !text && !url) continue;
        included.add(el);
        others++;
        items.push({ el, kind, text, url });
      }
      return items;
    }

    function itemHaystack(item) {
      return `${item.text} ${item.url ? shortUrl(item.url) : ""}`;
    }

    // Moves the page to the cursor's element only when that's a different
    // element than before (a search finding something) — not when a rescan
    // or clearing a search leaves you on the same one, and not on opening
    // (noScroll), which picks its start from where the page already is.
    function applyFilter(keepEl, noScroll = false) {
      const before = keepEl || current()?.el || null;
      const matches = [];
      ui.items.forEach((item, i) => {
        if (ui.filter !== "all" && item.kind !== ui.filter) return;
        if (!ui.query) return matches.push({ i, score: 0 });
        const score = opts.fuzzyScore(ui.query, itemHaystack(item));
        if (score !== null) matches.push({ i, score });
      });
      // Searching sorts best match first, as tabs mode's / does; with no
      // query the list stays in page order.
      if (ui.query) matches.sort((a, b) => b.score - a.score || a.i - b.i);
      ui.visible = matches.map((m) => m.i);
      if (keepEl) {
        const at = ui.visible.findIndex((i) => ui.items[i].el === keepEl);
        if (at >= 0) ui.cursor = at;
      }
      ui.cursor = Math.max(0, Math.min(ui.cursor, ui.visible.length - 1));
      buildRows(!noScroll && (current()?.el || null) !== before);
    }

    function current() {
      const i = ui.visible[ui.cursor];
      return i === undefined ? null : ui.items[i];
    }

    function rowLabel(item) {
      if (item.kind === "media" && item.el.tagName !== "IMG") return `${item.text} — ${mediaState(item.el)}`;
      if (item.kind === "item") return item.text || "(no text)";
      return item.text || (item.kind === "button" ? "(icon)" : "(no text)");
    }

    const spacer = document.createElement("div");
    spacer.className = "spacer";
    const emptyEl = document.createElement("div");
    emptyEl.className = "empty";
    listEl.append(spacer, emptyEl);
    let rendered = new Map(); // position → row element
    let renderQueued = false;
    listEl.addEventListener(
      "scroll",
      () => {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(() => {
          renderQueued = false;
          if (!ui.closed) renderWindow();
        });
      },
      { passive: true }
    );

    function makeRow(pos) {
      const item = ui.items[ui.visible[pos]];
      const row = document.createElement("div");
      const picked = ui.selected.has(item.el);
      row.className = "row" + (pos === ui.cursor ? " active" : "") + (picked ? " selected" : "");
      row.style.top = `${pos * ROW_H}px`;
      const kind = document.createElement("span");
      // "textblock", not "text": .text is the label column.
      kind.className = `kind ${item.kind === "text" ? "textblock" : item.kind}`;
      kind.textContent =
        item.kind === "media" ? mediaTag(item.el) : item.kind === "input" ? inputTag(item.el) : KIND_LABELS[item.kind];
      const preview = document.createElement("span");
      preview.className = "preview";
      if (settings.previews) fillPreview(item, preview);
      const text = document.createElement("span");
      text.className = "text";
      text.textContent = rowLabel(item);
      const sel = document.createElement("span");
      sel.className = "sel";
      sel.textContent = picked ? "●" : "";
      const parts = ui.selected.size ? [sel, kind, preview, text] : [kind, preview, text];
      if (item.kind !== "media" && isOn(item.el)) {
        const on = document.createElement("span");
        on.className = "on-state";
        on.textContent = "✓ on";
        parts.push(on);
      }
      const url = document.createElement("span");
      url.className = "url";
      url.textContent = item.kind === "link" ? shortUrl(item.url) : item.kind === "input" ? inputValue(item.el) : "";
      parts.push(url);
      row.append(...parts);
      row.addEventListener("mousedown", (event) => {
        event.preventDefault();
        setCursor(pos);
      });
      row.addEventListener("dblclick", () => activate(false));
      return row;
    }

    // Only the rows in the scroll window (plus a margin) exist.
    function renderWindow() {
      const top = listEl.scrollTop;
      const height = listEl.clientHeight || 600;
      const first = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
      const last = Math.min(ui.visible.length - 1, Math.ceil((top + height) / ROW_H) + OVERSCAN);
      const next = new Map();
      const fragment = document.createDocumentFragment();
      for (let pos = first; pos <= last; pos++) {
        const row = makeRow(pos);
        next.set(pos, row);
        fragment.append(row);
      }
      spacer.replaceChildren(fragment);
      rendered = next;
      drainPreviews();
    }

    function buildRows(scrollPage = true) {
      spacer.style.height = `${ui.visible.length * ROW_H}px`;
      emptyEl.style.display = ui.visible.length ? "none" : "";
      emptyEl.textContent = ui.items.length
        ? "No matches"
        : source
          ? source.emptyText || "Nothing here yet"
          : "No links, buttons, media or inputs on this page yet";
      scrollRowIntoView();
      renderWindow();
      paintHeader();
      paintCursor(scrollPage);
    }

    function scrollRowIntoView() {
      const top = ui.cursor * ROW_H;
      const height = listEl.clientHeight;
      if (!height) return;
      if (top < listEl.scrollTop) listEl.scrollTop = top;
      else if (top + ROW_H > listEl.scrollTop + height) listEl.scrollTop = top + ROW_H - height;
    }

    // ---- Previews: built a few at a time between frames, cached per
    // element, so scrolling the list never waits on them.
    const previewCache = new WeakMap(); // element → preview node
    let previewQueue = [];
    let previewTimer = null;

    function fillPreview(item, slot) {
      const cached = previewCache.get(item.el);
      if (cached !== undefined) {
        if (cached) slot.append(cached);
        return;
      }
      previewQueue.push({ item, slot });
    }

    function drainPreviews() {
      if (previewTimer || !previewQueue.length) return;
      previewTimer = setTimeout(() => {
        previewTimer = null;
        const until = performance.now() + 8;
        while (previewQueue.length && performance.now() < until) {
          const { item, slot } = previewQueue.shift();
          if (!slot.isConnected) continue;
          if (previewCache.has(item.el)) {
            const cached = previewCache.get(item.el);
            if (cached) slot.append(cached);
            continue;
          }
          let node = null;
          try {
            node = buildPreview(item);
          } catch {
            node = null;
          }
          previewCache.set(item.el, node);
          if (node) slot.append(node);
        }
        if (previewQueue.length) drainPreviews();
      }, 0);
    }

    // Playing videos' frames move: redraw the rendered ones twice a second.
    const frameTimer = setInterval(() => {
      if (!settings.previews) return;
      for (const pos of rendered.keys()) {
        const item = ui.items[ui.visible[pos]];
        if (!item || item.el.tagName !== "VIDEO" || item.el.paused) continue;
        const node = previewCache.get(item.el);
        if (node && node.tagName === "CANVAS") drawFrame(item.el, node);
      }
    }, 500);

    function paintHeader() {
      const counts = { all: ui.items.length, link: 0, button: 0, media: 0, input: 0, text: 0, item: 0 };
      for (const item of ui.items) counts[item.kind]++;
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = source ? source.title : "Page elements";
      const filters = (ui.locked ? [ui.filter] : FILTERS.filter((f) => f === "all" || kindOn(f))).map((f) => {
        const span = document.createElement("span");
        span.className = "filter" + (f === ui.filter ? " on" : "");
        span.textContent = source ? `${counts.all} ${source.countLabel || "items"}` : `${FILTER_LABELS[f]} ${counts[f]}`;
        return span;
      });
      const position = document.createElement("span");
      position.className = "filter";
      position.textContent = ui.visible.length ? `${ui.cursor + 1}/${ui.visible.length}` : "0/0";
      const extra = [];
      if (ui.selected.size) {
        const sel = document.createElement("span");
        sel.className = "filter selcount";
        sel.textContent = `${ui.selected.size} selected`;
        extra.push(sel);
      }
      headerEl.replaceChildren(title, ...filters, ...extra, position);
      paintKinds();
      if (ui.hidden) {
        const item = current();
        const pos = document.createElement("span");
        pos.className = "pos";
        pos.textContent = `${position.textContent} `;
        pillEl.replaceChildren(pos, document.createTextNode(`${item ? rowLabel(item) : ""} · . shows the list`));
      }
      searchEl.style.display = ui.searching || ui.query ? "" : "none";
      searchEl.textContent = "/" + ui.query;
      if (ui.searching) {
        const caret = document.createElement("span");
        caret.className = "caret";
        caret.textContent = " ";
        searchEl.append(caret);
      }
    }

    function paintCursor(scrollPage) {
      const before = listEl.scrollTop;
      scrollRowIntoView();
      if (listEl.scrollTop !== before || !rendered.has(ui.cursor)) renderWindow();
      else for (const [pos, row] of rendered) row.classList.toggle("active", pos === ui.cursor);
      const item = current();
      if (scrollPage && item && item.el.isConnected) {
        item.el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      }
      if (settings.autoFit) applyDock();
      placeMark();
      paintHeader();
    }

    function setCursor(pos) {
      if (!ui.visible.length) return;
      ui.cursor = Math.max(0, Math.min(ui.visible.length - 1, pos));
      noticeEl.textContent = "";
      paintCursor(true);
    }

    function move(delta) {
      setCursor(ui.cursor + delta);
    }

    // The outline follows its element every frame — the page scrolls, the
    // layout shifts, a sticky header moves things — without needing to
    // know why.
    function placeMark() {
      const item = current();
      const r =
        item && item.el.isConnected ? (source && source.rectOf ? source.rectOf(item.el) : item.el.getBoundingClientRect()) : null;
      if (r && (r.width || r.height)) {
        mark.style.display = "block";
        mark.style.left = `${r.left - 3}px`;
        mark.style.top = `${r.top - 3}px`;
        mark.style.width = `${r.width + 2}px`;
        mark.style.height = `${r.height + 2}px`;
      } else {
        mark.style.display = "none";
      }
    }

    function trackMark() {
      if (ui.closed) return;
      placeMark();
      ui.frame = requestAnimationFrame(trackMark);
    }

    function rescan() {
      clearTimeout(ui.rescanTimer);
      ui.rescanTimer = null;
      ui.dirty = false;
      ui.lastScan = Date.now();
      const keep = current()?.el;
      const before = ui.items.length;
      ui.items = collect();
      applyFilter(keep);
      return ui.items.length - before;
    }

    // Lazy loading / infinite scroll: new content turns up as the cursor
    // walks the page down. Rescan when the page's DOM changes, at most
    // once a second, keeping the cursor on the same element.
    const observer = new MutationObserver(() => {
      if (ui.closed || ui.rescanTimer) return;
      const wait = Math.max(0, RESCAN_THROTTLE_MS - (Date.now() - ui.lastScan));
      ui.rescanTimer = setTimeout(rescan, wait);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    // The notice line takes room from the list, so the cursor's row can end
    // up under it: scroll the list again once it's showing.
    function notice(text) {
      noticeEl.textContent = text;
      const before = listEl.scrollTop;
      scrollRowIntoView();
      if (listEl.scrollTop !== before || !rendered.has(ui.cursor)) renderWindow();
    }

    // Re-read the cursor's element after acting on it — new label, new
    // on/off state, a fresh preview — and redraw its row.
    function refreshRow() {
      const item = current();
      if (!item) return;
      if (item.el.isConnected) item.text = labelOf(item.el, item.kind);
      if (item.el.tagName !== "VIDEO") previewCache.delete(item.el);
      const row = rendered.get(ui.cursor);
      if (row) {
        const fresh = makeRow(ui.cursor);
        row.replaceWith(fresh);
        rendered.set(ui.cursor, fresh);
        drainPreviews();
      }
    }

    function toggleMedia(el) {
      if (el.paused) {
        const played = el.play();
        if (played && played.catch) played.catch(() => notice("The page blocked playback"));
      } else {
        el.pause();
      }
      setTimeout(refreshRow, 50);
    }

    // The buttons under the header: each kind, on or off (click, or z
    // then its letter).
    function paintKinds() {
      if (source || ui.locked) {
        kindsEl.style.display = "none";
        return;
      }
      kindsEl.style.display = "";
      kindsEl.replaceChildren(
        ...Object.entries(KIND_LETTERS).map(([letter, kind]) => {
          const b = document.createElement("button");
          b.className = "kindtoggle" + (kindOn(kind) ? "" : " off");
          b.dataset.kind = kind;
          b.title = `${kindOn(kind) ? "Hide" : "Show"} ${FILTER_LABELS[kind].toLowerCase()} (z ${letter})`;
          b.textContent = `z${letter} ${FILTER_LABELS[kind]}`;
          b.addEventListener("mousedown", (event) => event.preventDefault());
          b.addEventListener("click", () => toggleKind(kind));
          return b;
        })
      );
    }

    // Hides or shows a kind — saved, so it's the options page's setting too.
    function toggleKind(kind) {
      if (source || ui.locked) return;
      const on = !kindOn(kind);
      settings.kinds = { ...settings.kinds, [kind]: on };
      store({ [KINDS_KEY]: settings.kinds });
      const keep = current()?.el;
      if (!on && ui.filter === kind) ui.filter = "all";
      ui.items = collect();
      applyFilter(keep && ui.items.some((it) => it.el === keep) ? keep : null);
      if (!current()) setCursor(0);
      notice(`${FILTER_LABELS[kind]} ${on ? "shown" : "hidden"} — z ${Object.keys(KIND_LETTERS).find((l) => KIND_LETTERS[l] === kind)} ${on ? "hides" : "shows"} ${on ? "them" : "them again"}`);
    }

    function activate(newTab) {
      const item = current();
      if (!item) return;
      const { el, kind } = item;
      if (!el.isConnected) {
        notice("That element is gone — rescanning");
        rescan();
        return;
      }
      if (el.tagName === "VIDEO" || el.tagName === "AUDIO") return toggleMedia(el);
      if (kind === "input") return focusInput(el);
      // A block of text: selected, so v takes it into visual mode and y
      // copies it.
      if (kind === "text") {
        close();
        try {
          const range = document.createRange();
          range.selectNodeContents(el);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } catch {}
        return;
      }
      if (newTab) {
        const url = kind === "link" ? el.href : el.tagName === "IMG" ? el.currentSrc || el.src : "";
        // http(s) only (background.js's pageLinkOk() refuses the rest anyway).
        if (/^https?:/.test(url)) {
          opts.send({ type: "vimscope:open_background_tab", url });
          notice(`Opened in a background tab: ${shortUrl(url)}`);
        } else {
          notice("Only links and images open in a new tab");
        }
        return;
      }
      close();
      opts.simulateClick(el);
    }

    // --- Selecting, downloading, bookmarking ----------------------------

    // What d / Enter / B act on for an item: a link's URL, an image's.
    function itemUrl(item) {
      if (item.kind === "link") return item.url || "";
      if (item.el.tagName === "IMG") return item.el.currentSrc || item.el.src || "";
      return "";
    }
    // Space selects any link (so Space Space walks a run) and any image;
    // d / B then skip what they can't fetch (mailto:, javascript:).
    const fetchable = (item) => /^(https?|ftp|file|data):/i.test(itemUrl(item));
    const selectable = (item) => !source && (item.kind === "link" || (item.el.tagName === "IMG" && !!itemUrl(item)));
    function selectedItems() {
      // In page order, whatever the list's search order.
      return ui.items.filter((item) => ui.selected.has(item.el));
    }
    function repaintRows() {
      renderWindow();
      paintHeader();
    }
    // Space: select (or unselect) and go on to the next row, so Space
    // Space Space picks a run — as in tabs mode.
    function toggleSelected(item) {
      if (ui.selected.has(item.el)) ui.selected.delete(item.el);
      else ui.selected.add(item.el);
      const text = ui.selected.size ? `${ui.selected.size} selected — Enter or d downloads, B bookmarks, Esc clears` : "Nothing selected";
      if (ui.cursor < ui.visible.length - 1) move(1);
      repaintRows();
      notice(text);
    }
    // *: every file link in the list as it stands (filter, search), or
    // every link and image when there are no files in it.
    function selectFiles() {
      const shown = ui.visible.map((i) => ui.items[i]).filter((item) => selectable(item) && fetchable(item));
      const files = shown.filter((item) => fileLinkExt(item.el) || (item.el.tagName === "IMG" && item.kind === "media"));
      const pick = files.filter((item) => item.kind === "link").length ? files.filter((item) => item.kind === "link") : shown;
      if (!pick.length) return notice("Nothing here to select — * picks links and images");
      if (pick.every((item) => ui.selected.has(item.el))) {
        pick.forEach((item) => ui.selected.delete(item.el));
        notice(`Unselected ${pick.length}`);
      } else {
        pick.forEach((item) => ui.selected.add(item.el));
        const isFiles = pick === files || pick.every((item) => fileLinkExt(item.el));
        notice(`${ui.selected.size} selected${isFiles ? ` (${extSummary(pick.map((item) => fileLinkExt(item.el)))})` : ""} — Enter or d downloads, B bookmarks`);
      }
      repaintRows();
    }
    function targets() {
      if (ui.selected.size) return selectedItems().filter(fetchable);
      const item = current();
      return item && selectable(item) && fetchable(item) ? [item] : [];
    }
    function download() {
      const list = targets();
      if (!list.length) return notice(ui.selected.size ? "None of those can be downloaded (mail or script links)" : "d downloads links and images — Space selects them");
      const urls = [...new Set(list.map(itemUrl))];
      opts.download(urls);
      notice(`Downloading ${urls.length} file${urls.length === 1 ? "" : "s"}…`);
      ui.selected.clear();
      repaintRows();
    }
    function bookmarkLinks() {
      const list = targets().filter((item) => /^(https?|ftp|file):/i.test(itemUrl(item)));
      if (!list.length) return notice("B bookmarks links — Space selects them");
      const seen = new Set();
      const links = [];
      for (const item of list) {
        const url = itemUrl(item);
        if (seen.has(url)) continue;
        seen.add(url);
        links.push({ url, title: item.text || shortUrl(url) });
      }
      opts.send({ type: "vimscope:bookmark_links", links, folderTitle: document.title || location.hostname }).then((r) => {
        if (ui.closed) return;
        notice(
          r && r.ok
            ? `Bookmarked ${r.count} link${r.count === 1 ? "" : "s"} to ${r.folder}`
            : "Couldn't bookmark them"
        );
      });
      ui.selected.clear();
      repaintRows();
    }

    // Space: click it where it is and stay open — like a button, Space
    // again to unlike. Media plays / pauses instead.
    function clickInPlace() {
      const item = current();
      if (!item) return;
      if (selectable(item) && item.el.tagName !== "VIDEO" && item.el.tagName !== "AUDIO") return toggleSelected(item);
      const { el } = item;
      if (!el.isConnected) {
        notice("That element is gone — rescanning");
        rescan();
        return;
      }
      if (el.tagName === "VIDEO" || el.tagName === "AUDIO") return toggleMedia(el);
      if (item.kind === "input") return focusInput(el);
      opts.simulateClick(el);
      notice(`Clicked ${item.text ? `"${item.text.slice(0, 60)}"` : "it"} — Space again to click it again`);
      // Give the page a moment to update the button (pressed state, label).
      setTimeout(() => {
        if (!ui.closed && current() === item) refreshRow();
      }, 250);
    }

    // An input box: close, then put the cursor at the end of what's
    // there, so typing carries on (a select opens its options instead).
    function focusInput(el) {
      close();
      el.focus({ preventScroll: true });
      try {
        if (el.tagName === "SELECT") el.showPicker?.();
        else if (typeof el.setSelectionRange === "function" && /^(text|search|url|tel|password|)$/.test(el.type || "")) {
          el.setSelectionRange(el.value.length, el.value.length);
        } else if (el.tagName === "TEXTAREA") el.setSelectionRange(el.value.length, el.value.length);
        else if (el.isContentEditable) {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } catch {
        // showPicker without a user gesture, or an input type without a
        // caret: focused is enough.
      }
    }

    function copyUrl() {
      const item = current();
      if (item && item.kind === "text") {
        const text = collapse(item.el.textContent);
        opts.copyText(text, "Copied");
        return notice(`Copied ${text.length} characters`);
      }
      if (item && item.kind === "input") {
        const value = inputValue(item.el);
        if (!value) return notice("It's empty");
        opts.copyText(value, "Copied");
        return notice(`Copied ${value.length} characters`);
      }
      if (!item || !item.url) return notice("Nothing to copy here");
      opts.copyText(item.url, "Copied");
      notice(`Copied ${item.url}`);
    }

    function focusCurrent() {
      const item = current();
      close();
      if (!item) return;
      if (!item.el.hasAttribute("tabindex") && !/^(A|BUTTON|INPUT|SUMMARY|VIDEO|AUDIO)$/.test(item.el.tagName)) {
        item.el.setAttribute("tabindex", "-1");
      }
      item.el.focus({ preventScroll: true });
    }

    function cycleFilter(step) {
      if (source) return;
      if (ui.locked) return notice(`Showing ${FILTER_LABELS[ui.filter].toLowerCase()} only — e lists everything and cycles`);
      const shown = FILTERS.filter((f) => f === "all" || kindOn(f));
      const at = Math.max(0, shown.indexOf(ui.filter));
      ui.filter = shown[(at + step + shown.length) % shown.length];
      const keep = current()?.el;
      applyFilter(keep);
      // The element you were on may not be in the new filter: land on the
      // nearest one in page order instead of jumping to the top.
      if (keep && current()?.el !== keep && !ui.query) {
        const keepIndex = ui.items.findIndex((it) => it.el === keep);
        const next = ui.visible.findIndex((i) => i >= keepIndex);
        setCursor(next >= 0 ? next : ui.visible.length - 1);
      }
    }

    function setQuery(text) {
      ui.query = text;
      ui.cursor = 0;
      applyFilter(null);
    }

    // Clearing a search stays on the element you were on (the list goes
    // back to page order around it) rather than jumping to the top.
    function clearQuery() {
      const keep = current()?.el || null;
      ui.query = "";
      ui.cursor = 0;
      applyFilter(keep);
    }

    function handleSearchKey(event) {
      const k = event.key;
      if (k === "Escape") {
        ui.searching = false;
        return clearQuery();
      }
      if (k === "Enter") {
        ui.searching = false;
        return paintHeader();
      }
      if (k === "ArrowDown" || (event.ctrlKey && (k === "j" || k === "n"))) return move(1);
      if (k === "ArrowUp" || (event.ctrlKey && (k === "k" || k === "p"))) return move(-1);
      if (k === "Backspace") {
        if (!ui.query) {
          ui.searching = false;
          return paintHeader();
        }
        return setQuery(event.ctrlKey ? ui.query.replace(/\S*\s*$/, "") : ui.query.slice(0, -1));
      }
      if (event.ctrlKey && k === "u") return setQuery("");
      if (event.ctrlKey && k === "w") return setQuery(ui.query.replace(/\S*\s*$/, ""));
      if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) setQuery(ui.query + k);
    }

    function handleKey(event) {
      event.preventDefault();
      event.stopPropagation();
      if (ui.closed || ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(event.key)) return;
      if (ui.searching) return handleSearchKey(event);

      const k = event.key;
      const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;

      if (ui.pendingG) {
        ui.pendingG = false;
        ui.count = "";
        if (plain && k === "g") return setCursor(0);
      }
      // z then l / m / b / i / t: hide or show that kind (toggleKind()).
      if (ui.pendingZ) {
        ui.pendingZ = false;
        if (plain && KIND_LETTERS[k]) return toggleKind(KIND_LETTERS[k]);
        return notice("z then l links · m media · b buttons · i inputs · t text");
      }
      if (plain && k === "z" && !source && !ui.locked) {
        ui.pendingZ = true;
        return notice("Hide or show: l links · m media · b buttons · i inputs · t text");
      }
      if (plain && /^[0-9]$/.test(k) && (ui.count || k !== "0")) {
        ui.count += k;
        return;
      }
      const n = ui.count ? Math.min(parseInt(ui.count, 10), 9999) : 1;
      ui.count = "";

      if (k === "Escape" || (plain && k === "q" && (ui.query || ui.selected.size))) {
        if (ui.query) return clearQuery();
        if (ui.selected.size) {
          ui.selected.clear();
          notice("Selection cleared");
          return repaintRows();
        }
        return close();
      }
      if (source && source.handleKey(event, current())) return;
      if (plain && k === "q") return close();
      if (k === "ArrowDown" || (plain && k === "j") || (ctrl && (k === "n" || k === "j"))) return move(n);
      if (k === "ArrowUp" || (plain && k === "k") || (ctrl && (k === "p" || k === "k"))) return move(-n);
      if (ctrl && k === "d") return move(HALF_PAGE * n);
      if (ctrl && k === "u") return move(-HALF_PAGE * n);
      if (ctrl && k === "f") return move(HALF_PAGE * 2 * n);
      if (ctrl && k === "b") return move(-HALF_PAGE * 2 * n);
      if (k === "Home") return setCursor(0);
      if (k === "End" || (plain && k === "G")) return setCursor(ui.visible.length - 1);
      if (plain && k === "g") {
        ui.pendingG = true;
        return;
      }
      // n / N: the next / previous one, round the ends.
      if (plain && (k === "n" || k === "N") && ui.visible.length) {
        const len = ui.visible.length;
        return setCursor((((ui.cursor + (k === "n" ? n : -n)) % len) + len) % len);
      }
      if (plain && k === "/") {
        if (ui.hidden) toggleHidden();
        ui.searching = true;
        return paintHeader();
      }
      if (plain && k === ".") return toggleHidden();
      if (k === "Tab") return cycleFilter(event.shiftKey ? -1 : 1);
      if (k === "Enter" && !event.shiftKey && ui.selected.size) return download();
      if (k === "Enter") return activate(event.shiftKey);
      if (!source && plain && k === "d") return download();
      if (!source && plain && k === "B") return bookmarkLinks();
      if (!source && plain && k === "*") return selectFiles();
      if (plain && (k === "l" || k === "o")) return activate(false);
      if (plain && k === "O") return activate(true);
      if (plain && k === " ") return clickInPlace();
      if (plain && k === "p") {
        settings.previews = !settings.previews;
        store({ [PREVIEWS_KEY]: settings.previews });
        renderWindow();
        return notice(settings.previews ? "Previews on" : "Previews off");
      }
      if (plain && k === "m") {
        const item = current();
        if (!item || !/^(VIDEO|AUDIO)$/.test(item.el.tagName)) return notice("m mutes video and audio");
        item.el.muted = !item.el.muted;
        return refreshRow();
      }
      if (plain && k === "s") {
        const item = current();
        if (!item || !/^(VIDEO|AUDIO)$/.test(item.el.tagName) || !opts.openMediaMenu) return notice("s opens a video or audio's settings");
        const el = item.el;
        close();
        return opts.openMediaMenu(el);
      }
      if (plain && k === "y") return copyUrl();
      // b / M: bookmark or mark the element itself (page-nav.js finds it
      // again by its text, link and place on the page).
      if (plain && (k === "b" || k === "M")) {
        const item = current();
        const hand = k === "b" ? opts.bookmarkElement : opts.markElement;
        if (!item || !hand) return;
        const label = item.text || item.url || item.kind;
        close();
        return hand(item.el, label);
      }
      // S: a page section — this element its start, then S on another its
      // end (page-nav.js's sectionElement(); the menu stays open between).
      if (plain && k === "S") {
        const item = current();
        if (!item || !opts.sectionElement) return;
        const step = opts.sectionElement(item.el);
        if (step === "start") return notice("Section starts here — move to where it ends and S again (Esc on the page cancels)");
        if (step === "done") return close();
        return;
      }
      if (plain && k === "f") return focusCurrent();
      if (plain && k === "r") {
        const added = rescan();
        return notice(added > 0 ? `${added} new` : "Rescanned");
      }
      if (plain && "HJKL".includes(k) && k.length === 1) return moveDock(k);
      if (plain && (k === "=" || k === "|" || k === "_")) return expandDock(k);
      if (plain && k === "a") {
        settings.autoFit = !settings.autoFit;
        store({ [AUTO_FIT_KEY]: settings.autoFit });
        applyDock();
        return notice(settings.autoFit ? "Auto-fit on: the list moves out of the way of what's highlighted" : "Auto-fit off");
      }
      // Remapped page scroll keys (the ? panel's resolver).
      const result = opts.resolveMove ? opts.resolveMove(event) : null;
      if (!result) return;
      if (result.close) return close();
      if (result.to === "top") return setCursor(0);
      if (result.to === "bottom") return setCursor(ui.visible.length - 1);
      if (result.delta) move(result.delta * n);
    }

    // "." — the list out of the way (the outline and keys stay), and back.
    function toggleHidden() {
      ui.hidden = !ui.hidden;
      panelEl.style.display = ui.hidden ? "none" : "";
      pillEl.style.display = ui.hidden ? "" : "none";
      if (!ui.hidden) {
        lastPanelHeight = -1;
        applyDock();
      }
      paintHeader();
    }

    // The viewport without its scrollbars — what position: fixed lays out in.
    // The visible area, minus scrollbars. On a page with no <!doctype>
    // (quirks mode) the root's clientHeight is the whole document's height,
    // which put the dock below the screen; there it's body's that is the
    // viewport.
    const viewRoot = () => (document.compatMode === "BackCompat" && document.body) || document.documentElement;
    const viewW = () => viewRoot().clientWidth || window.innerWidth;
    const viewH = () => viewRoot().clientHeight || window.innerHeight;

    let dock = cleanDock(settings.remember && settings.lastDock ? settings.lastDock : settings.defaultDock);

    function saveDock() {
      settings.lastDock = { ...dock };
      store({ [DOCK_KEY]: dock });
    }

    // The dock's own rectangle, ignoring auto-fit.
    function dockRect() {
      const roomW = Math.max(1, viewW() - 2 * MARGIN);
      const roomH = Math.max(1, viewH() - 2 * MARGIN);
      const width = Math.min(roomW, Math.max(MIN_WIDTH, dock.w * roomW));
      const height = Math.min(roomH, Math.max(MIN_HEIGHT, dock.h * roomH));
      const left =
        dock.x === "left" || dock.x === "full" ? MARGIN : dock.x === "center" ? Math.round((viewW() - width) / 2) : viewW() - MARGIN - width;
      const top =
        dock.y === "top" || dock.y === "full" ? MARGIN : dock.y === "center" ? Math.round((viewH() - height) / 2) : viewH() - MARGIN - height;
      return { left, top, width, height };
    }

    const GAP = 8;
    function overlaps(a, r) {
      return (
        a.left < r.right + GAP && a.left + a.width > r.left - GAP && a.top < r.bottom + GAP && a.top + a.height > r.top - GAP
      );
    }

    // Auto-fit: if the dock would cover the highlighted element, shape the
    // list into the biggest free space beside, above or below it instead —
    // no bigger than the dock, pushed toward the dock's own sides.
    function fitAround(base, r) {
      if (!overlaps(base, r)) return base;
      const W = viewW();
      const H = viewH();
      const regions = [
        { left: MARGIN, top: MARGIN, right: r.left - GAP, bottom: H - MARGIN }, // left of it
        { left: r.right + GAP, top: MARGIN, right: W - MARGIN, bottom: H - MARGIN }, // right
        { left: MARGIN, top: MARGIN, right: W - MARGIN, bottom: r.top - GAP }, // above
        { left: MARGIN, top: r.bottom + GAP, right: W - MARGIN, bottom: H - MARGIN } // below
      ];
      let best = null;
      for (const g of regions) {
        const roomW = g.right - g.left;
        const roomH = g.bottom - g.top;
        const width = Math.min(base.width, roomW);
        const height = Math.min(base.height, roomH);
        if (width < MIN_WIDTH || height < MIN_HEIGHT) continue;
        const left = dock.x === "left" ? g.left : dock.x === "right" ? g.right - width : Math.max(g.left, Math.min(base.left, g.right - width));
        const top = dock.y === "top" ? g.top : dock.y === "bottom" ? g.bottom - height : Math.max(g.top, Math.min(base.top, g.bottom - height));
        const rect = { left, top, width, height };
        if (!best || width * height > best.width * best.height) best = rect;
      }
      return best || base;
    }

    let lastPanelHeight = -1;
    function applyDock() {
      let rect = dockRect();
      const item = current();
      if (settings.autoFit && item && item.el.isConnected) {
        const r = item.el.getBoundingClientRect();
        if (r.width || r.height) rect = fitAround(rect, r);
      }
      const st = panelEl.style;
      st.width = `${rect.width}px`;
      st.height = `${rect.height}px`;
      st.left = `${rect.left}px`;
      st.top = `${rect.top}px`;
      // Small docks keep their room for rows: no help line.
      helpEl.style.display = rect.width < 400 || rect.height < 260 ? "none" : "";
      // The list's height changed: a different set of rows is in view.
      if (rect.height !== lastPanelHeight) {
        lastPanelHeight = rect.height;
        scrollRowIntoView();
        if (!ui.closed) renderWindow();
      }
    }

    // Toward the side it's on: halve that way. Toward the other: move
    // there, same size. Full width / height counts as neither side, so
    // from there it halves straight away.
    function moveDock(k) {
      const horizontal = k === "H" || k === "L";
      const side = { H: "left", L: "right", K: "top", J: "bottom" }[k];
      const axis = horizontal ? "x" : "y";
      const size = horizontal ? "w" : "h";
      if (dock[axis] === side || dock[axis] === "full") {
        const room = (horizontal ? viewW() : viewH()) - 2 * MARGIN;
        const half = dock[size] / 2;
        if (half * room < (horizontal ? MIN_WIDTH : MIN_HEIGHT)) {
          return notice(horizontal ? "It can't get any narrower" : "It can't get any shorter");
        }
        dock[size] = half;
      }
      dock[axis] = side;
      notice("");
      saveDock();
      applyDock();
    }

    // Vim's Ctrl-W keys: _ full height, | full width, = back to the
    // default size and place from settings.
    function expandDock(k) {
      if (k === "_") Object.assign(dock, { y: "full", h: 1 });
      if (k === "|") Object.assign(dock, { x: "full", w: 1 });
      if (k === "=") dock = cleanDock(settings.defaultDock);
      notice("");
      saveDock();
      applyDock();
    }

    window.addEventListener("resize", applyDock);

    function close() {
      if (ui.closed) return;
      window.removeEventListener("resize", applyDock);
      ui.closed = true;
      observer.disconnect();
      clearTimeout(ui.rescanTimer);
      cancelAnimationFrame(ui.frame);
      clearInterval(frameTimer);
      clearTimeout(previewTimer);
      host.remove();
      opts.onClose();
    }

    // Start where you are: on the element nearest the middle of the
    // screen (whatever the filter — links, buttons, inputs, media), not at
    // the top of the page. Its row is put in the middle of the list too,
    // so what's above and below it on the page shows around it.
    function nearestCenter() {
      const cx = innerWidth / 2;
      const cy = innerHeight / 2;
      let best = -1;
      let bestScore = Infinity;
      ui.visible.forEach((i, pos) => {
        const el = ui.items[i].el;
        if (!el.isConnected) return;
        const r = source && source.rectOf ? source.rectOf(el) : el.getBoundingClientRect();
        if (!r || (!r.width && !r.height)) return;
        // Distance from the screen's middle to the nearest point of the box;
        // vertical distance counts most (the list is in page order).
        const dx = Math.max(r.left - cx, 0, cx - r.right);
        const dy = Math.max(r.top - cy, 0, cy - r.bottom);
        const score = dy * 4 + dx;
        if (score < bestScore) {
          bestScore = score;
          best = pos;
        }
      });
      return best;
    }

    ui.items = collect();
    ui.lastScan = Date.now();
    applyFilter(null, true);
    const startAt = source && source.startEl ? ui.visible.findIndex((i) => ui.items[i].el === source.startEl) : -1;
    ui.cursor = Math.max(0, startAt >= 0 ? startAt : nearestCenter());
    applyDock();
    {
      const height = listEl.clientHeight;
      if (height) listEl.scrollTop = Math.max(0, ui.cursor * ROW_H - (height - ROW_H) / 2);
    }
    paintCursor(false);
    trackMark();

    return {
      handleKey,
      close,
      rescan,
      notice,
      refresh: () => {
        if (ui.closed) return;
        rescan();
        refreshRow();
      },
      isOpen: () => !ui.closed,
      // For tests.
      get items() {
        return ui.items;
      },
      kindsButton: (kind) => kindsEl.querySelector(`[data-kind="${kind}"]`),
      get visibleKinds() {
        return ui.visible.map((i) => ui.items[i].kind);
      },
      get noticeText() {
        return noticeEl.textContent;
      },
      get current() {
        return current();
      },
      get filter() {
        return ui.filter;
      },
      get hidden() {
        return ui.hidden;
      },
      get panelRect() {
        return panelEl.getBoundingClientRect();
      },
      get renderedRows() {
        return [...rendered.values()];
      },
      get selected() {
        return selectedItems();
      },
      get noticeText() {
        return noticeEl.textContent;
      }
    };
  }

  // "12 pdf, 10 pptx, 3 ppt" — most first.
  function extSummary(exts) {
    const counts = new Map();
    for (const e of exts) if (e) counts.set(e, (counts.get(e) || 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([e, n]) => `${n} ${e}`).join(", ");
  }

  globalThis.VimscopePageElements = { open, labelOf, hoverHint, fileExtOf, fileLinkExt, extSummary, isTextBlock };
})();
