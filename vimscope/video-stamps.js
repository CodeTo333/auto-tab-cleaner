(function () {
  // Video timestamps: bookmarks that remember a moment in a video (a
  // point), or a stretch of it (a section, start and end), each with a
  // label and a colour.
  //
  // They're real bookmarks, in "Other bookmarks › Vimscope timestamps ›
  // <video title>" (background.js makes them), so bookmarks mode shows them
  // and opening one starts the video there. Everything about a timestamp
  // lives in the bookmark itself, so it survives moving, renaming, sync and
  // the GitHub backup:
  //   URL    the video's page + #vimscope-t=START[-END]&color=RRGGBB
  //          (YouTube: the canonical watch URL with &t=STARTs too, so
  //          YouTube starts there by itself)
  //   title  "1:23 Label" or "1:23–2:00 Label" — the label is whatever
  //          follows the time(s), so renaming it in bookmarks mode relabels it.
  //
  // This file has the pure helpers for that (also importScripts'd by
  // background.js) and the page's timestamps menu (page-nav's g T), which
  // has two views:
  //
  //   list      rows, j/k like tabs and bookmarks mode
  //   timeline  a line across the screen with each timestamp on it — a dot,
  //             or two dots and the line between them for a section, in its
  //             colour; h/l go left / right along the lane you're on,
  //             j/k down / up a lane, to the one closest to where you are
  //
  // Default keys (all rebindable: picker-keymap.js's "stamps" set,
  // keybindings.html or ? here):
  //
  //   j/k (list) · h/l along a lane, j/k lane down/up (timeline) · {n} counts
  //   gg/G · {n}gg/{n}G · ^/0 first · $ last · Ctrl+d/u half a list
  //   moving goes straight to that frame (paused, unless you've set it
  //   playing from here — then it plays on from there)
  //   Enter/Space (and l in the list) play / pause; the menu stays open
  //   Tab list ⇄ timeline · r relabel · m link the label to its colour
  //   c/C next/previous of the 16 colours · p the colour grid: 16 spots
  //   (hjkl), each cycling through 8 layers of colour with c/C, H/L every
  //   spot to the previous/next layer, {n}L all to layer n (Enter picks)
  //   ·
  //   Enter) · # type a colour · w colour wheel (click or hjkl; +/-)
  //   dd, {n}dd, dj, dk, dh, dl, dG, dgg delete · u undo · / filter
  //   ? keys · q/Esc close — the video goes back to where it was, unless
  //   you played it from here
  //
  // Every hint shown names the key bound right now (K()), not the default.
  //
  // The menu also runs page sections (page-sections.js, page-nav's g S):
  // open() takes a target — the video by default (videoTarget()), or
  // page-nav.js's page target — so the list, the timeline (a map of the
  // page there), labels, colours, filter, delete and undo are shared.
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop — hence the guard) and by background.js.
  if (globalThis.VimscopeVideoStamps) return;

  const HASH_KEY = "vimscope-t";
  const FOLDER_NAME = "Vimscope timestamps";
  // The 16 colours (c / C, and the p grid, 4 × 4 in this order).
  const NAMED_PALETTE = [
    ["red", "#ff5555"], ["orange", "#ff9e3d"], ["yellow", "#ffd93d"], ["lime", "#b5f04a"],
    ["green", "#4ade80"], ["teal", "#2dd4bf"], ["sky", "#38bdf8"], ["blue", "#3b82f6"],
    ["indigo", "#818cf8"], ["purple", "#a855f7"], ["magenta", "#e879f9"], ["pink", "#f472b6"],
    ["brown", "#b07a52"], ["white", "#ffffff"], ["grey", "#9ca3af"], ["slate", "#4b5563"]
  ];
  const PALETTE = NAMED_PALETTE.map(([, hex]) => hex);
  // The p grid's 8 layers: each of its 16 spots cycles through 8 colours
  // with c / C, one from each of these palettes (layer 1 is the 16 above).
  const LAYERS = [
    ["Vivid", PALETTE],
    ["Pastel", ["#ffb3b3", "#ffd1a8", "#fff1a8", "#dcf5b0", "#b8f0c8", "#aeeee2", "#b3e5fc", "#b3c7ff", "#c7c9ff", "#dcc3ff", "#f5c2ff", "#ffc2dd", "#dcc0a8", "#fdf6e3", "#d8dbe0", "#a3aab5"]],
    ["Deep", ["#b91c1c", "#c2410c", "#a16207", "#4d7c0f", "#15803d", "#0f766e", "#0369a1", "#1d4ed8", "#4338ca", "#7e22ce", "#a21caf", "#be185d", "#78350f", "#e5e7eb", "#6b7280", "#1f2937"]],
    ["Neon", ["#ff0040", "#ff6a00", "#ffee00", "#aaff00", "#00ff66", "#00ffd5", "#00d0ff", "#0066ff", "#5500ff", "#aa00ff", "#ff00ee", "#ff0099", "#ff3366", "#39ff14", "#00ffff", "#ccff00"]],
    ["Earth", ["#8b3a3a", "#a0522d", "#c19a6b", "#b5a642", "#6b8e23", "#556b2f", "#5f8575", "#4a6670", "#6d5d8a", "#7b5e7b", "#9c6b6b", "#c08081", "#8b5a2b", "#e8dcc4", "#a39887", "#4e4339"]],
    ["Ocean", ["#0b132b", "#1c2541", "#3a506b", "#5bc0be", "#6fffe9", "#48cae4", "#00b4d8", "#0096c7", "#0077b6", "#023e8a", "#03045e", "#90e0ef", "#caf0f8", "#2ec4b6", "#20a39e", "#11698e"]],
    ["Sunset", ["#ffcdb2", "#ffb4a2", "#e5989b", "#b5838d", "#6d6875", "#ff7b54", "#ffb26b", "#ffd56b", "#939b62", "#f94144", "#f3722c", "#f8961e", "#f9c74f", "#e76f51", "#9d0208", "#370617"]],
    ["Greys", Array.from({ length: 16 }, (_, i) => "#" + (255 - i * 17).toString(16).padStart(2, "0").repeat(3))]
  ];
  // Where a colour is in the layers: { layer, index } (first match) or null.
  function layerOf(hex) {
    const h = String(hex || "").toLowerCase();
    for (let layer = 0; layer < LAYERS.length; layer++) {
      const index = LAYERS[layer][1].indexOf(h);
      if (index >= 0) return { layer, index };
    }
    return null;
  }
  // Options page: the colour new timestamps get.
  const DEFAULT_COLOR_KEY = "vimscopeStampDefaultColor";
  const DEFAULT_COLOR = "#ffd93d";
  // Label → colour links: { "dogs": "#3b82f6" } (lower-case labels). A
  // timestamp given a linked label gets its colour.
  const LABEL_COLORS_KEY = "vimscopeStampLabelColors";
  // When a section ends while playing: a note (default on), and pausing
  // there (default off). page-nav.js watches for it.
  const SECTION_END_NOTE_KEY = "vimscopeStampSectionEndNote";
  const SECTION_END_PAUSE_KEY = "vimscopeStampSectionEndPause";
  // The view the menu opens in: the last one used.
  const VIEW_KEY = "vimscopeStampsView";
  // How h/l move on the timeline (s in the menu cycles; options page too):
  //   lanes     along the lane you're on (j/k change lane)
  //   starts    to the next / previous start, whatever lane it's on
  //   startEnd  l to the next start, h to the previous end
  const MOVES_KEY = "vimscopeTimelineMoves";
  const MOVES = ["lanes", "starts", "startEnd"];
  const MOVES_TEXT = { lanes: "along the lane you're on", starts: "by where each starts (s)", startEnd: "right by starts (s), left by ends (e)" };
  // The p grid: which layer each of its 16 spots was left on.
  const GRID_LAYERS_KEY = "vimscopeStampGridLayers";

  // ---------------------------------------------------------------------
  // Pure helpers.

  const round1 = (x) => Math.round(x * 10) / 10;

  function fmtTime(sec) {
    if (!Number.isFinite(sec)) return "?";
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  }

  function isYouTubeHost(host) {
    return /(^|\.)youtube\.com$/.test(host) || host === "youtu.be" || /(^|\.)youtube-nocookie\.com$/.test(host);
  }

  function youtubeId(u) {
    if (u.hostname === "youtu.be") return u.pathname.slice(1).split("/")[0] || null;
    if (!isYouTubeHost(u.hostname)) return null;
    const v = u.searchParams.get("v");
    if (v) return v;
    const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]+)/);
    return m ? m[1] : null;
  }

  // Which video a URL is: YouTube by its id (any of its URL shapes), the
  // rest by the address without the #fragment.
  function videoKey(url) {
    try {
      const u = new URL(url);
      const id = youtubeId(u);
      if (id) return "yt:" + id;
      return u.origin + u.pathname + u.search;
    } catch {
      return String(url || "").split("#")[0];
    }
  }

  // #vimscope-t=83.4-120&color=f38ba8 → { start, end, color } or null.
  function parseStamp(url) {
    const hash = String(url || "").split("#")[1];
    if (!hash) return null;
    const params = new URLSearchParams(hash);
    const t = params.get(HASH_KEY);
    const m = t && t.match(/^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/);
    if (!m) return null;
    const start = parseFloat(m[1]);
    const end = m[2] != null ? parseFloat(m[2]) : null;
    const c = (params.get("color") || "").toLowerCase();
    return {
      start: end != null ? Math.min(start, end) : start,
      end: end != null ? Math.max(start, end) : null,
      color: /^[0-9a-f]{6}$/.test(c) ? "#" + c : null
    };
  }

  // The bookmark URL for a timestamp on pageUrl.
  function stampUrl(pageUrl, { start, end = null, color = null }) {
    let base = String(pageUrl).split("#")[0];
    try {
      const u = new URL(base);
      const id = youtubeId(u);
      if (id) base = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}&t=${Math.floor(start)}s`;
    } catch {}
    const t = end != null ? `${round1(start)}-${round1(end)}` : `${round1(start)}`;
    const c = color ? `&color=${color.replace(/^#/, "").toLowerCase()}` : "";
    return `${base}#${HASH_KEY}=${t}${c}`;
  }

  // The video itself, for the link at the top of its timestamps folder:
  // YouTube's plain watch URL (no t=), anything else without the #fragment.
  function videoPageUrl(pageUrl) {
    const base = String(pageUrl || "").split("#")[0];
    try {
      const id = youtubeId(new URL(base));
      if (id) return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    } catch {}
    return base;
  }

  function timeText({ start, end }) {
    return end != null ? `${fmtTime(start)}–${fmtTime(end)}` : fmtTime(start);
  }

  function stampTitle(stamp) {
    const label = (stamp.label || "").trim();
    return label ? `${timeText(stamp)} ${label}` : timeText(stamp);
  }

  // The label part of a bookmark title: whatever follows its time(s).
  const TIME_RE = String.raw`\d{1,2}(?::\d{2}){1,2}`;
  const LEADING_TIMES = new RegExp(String.raw`^\s*${TIME_RE}(?:\s*[–-]\s*${TIME_RE})?\s*`);
  function labelFromTitle(title) {
    return String(title || "").replace(LEADING_TIMES, "").trim();
  }

  // Any CSS colour → "#rrggbb", or null.
  function toHex(value) {
    const v = String(value || "").trim();
    if (/^#?[0-9a-f]{6}$/i.test(v)) return ("#" + v.replace("#", "")).toLowerCase();
    if (/^#?[0-9a-f]{3}$/i.test(v)) {
      const h = v.replace("#", "");
      return ("#" + h[0] + h[0] + h[1] + h[1] + h[2] + h[2]).toLowerCase();
    }
    if (typeof document === "undefined" || !globalThis.CSS?.supports?.("color", v)) return null;
    const probe = document.createElement("div");
    probe.style.color = v;
    probe.style.display = "none";
    document.documentElement.append(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const m = rgb.match(/(\d+),\s*(\d+),\s*(\d+)/);
    return m ? "#" + [m[1], m[2], m[3]].map((n) => (+n).toString(16).padStart(2, "0")).join("") : null;
  }

  const byTime = (a, b) => a.start - b.start || (a.end ?? a.start) - (b.end ?? b.start) || String(a.id).localeCompare(String(b.id));

  // Dark or light text, whichever reads on a colour.
  function readableOn(hex) {
    const n = parseInt(String(hex || "#ffffff").slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.55 ? "#1e1e2e" : "#ffffff";
  }

  // Timeline rows: each stamp gets the lowest lane where it doesn't touch
  // another (minGap: seconds a dot takes up). → Map(stamp → lane)
  function assignLanes(stamps, minGap) {
    const lanes = []; // each: the time its last stamp ends
    const out = new Map();
    for (const s of stamps.slice().sort(byTime)) {
      const from = s.start;
      const to = Math.max(s.end ?? s.start, s.start) + minGap;
      let lane = lanes.findIndex((end) => end <= from);
      if (lane < 0) {
        lane = lanes.length;
        lanes.push(to);
      } else lanes[lane] = to;
      out.set(s, lane);
    }
    return out;
  }

  // The colour a label is linked to, or null.
  function linkedColor(links, label) {
    const k = String(label || "").trim().toLowerCase();
    return (k && links && typeof links[k] === "string" && toHex(links[k])) || null;
  }

  // HSV (h 0–360, s/v 0–1) ⇄ "#rrggbb", for the colour wheel.
  function hsvToHex(h, sat, v) {
    const f = (n) => {
      const k = (n + h / 60) % 6;
      return v - v * sat * Math.max(0, Math.min(k, 4 - k, 1));
    };
    return "#" + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
  }
  function hexToHsv(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return { h: 0, s: 0, v: 1 };
    const n = parseInt(m[1], 16);
    const r = (n >> 16) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
  }

  const helpers = { HASH_KEY, FOLDER_NAME, PALETTE, NAMED_PALETTE, LAYERS, layerOf, GRID_LAYERS_KEY, DEFAULT_COLOR, DEFAULT_COLOR_KEY, VIEW_KEY, MOVES_KEY, MOVES, LABEL_COLORS_KEY, SECTION_END_NOTE_KEY, SECTION_END_PAUSE_KEY, linkedColor, hsvToHex, hexToHsv, fmtTime, videoKey, videoPageUrl, parseStamp, stampUrl, stampTitle, timeText, labelFromTitle, toHex, assignLanes, byTime };

  // background.js loads this file too — it has no page.
  if (typeof document === "undefined") {
    globalThis.VimscopeVideoStamps = helpers;
    return;
  }


  // ---------------------------------------------------------------------
  // The menu.

  const STYLE = `
    .panel {
      position: fixed; box-sizing: border-box; display: flex; flex-direction: column;
      left: 50%; transform: translateX(-50%); bottom: 16px;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; border-radius: 8px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55); pointer-events: auto;
      font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    .panel.list { width: min(760px, calc(100vw - 32px)); max-height: 42vh; }
    .panel.timeline { width: calc(100vw - 32px); }
    .head { padding: 6px 10px; border-bottom: 1px solid #313244; line-height: 1.7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .head .title { color: #cba6f7; font-weight: bold; }
    .head .sub { opacity: 0.7; }
    .tag { color: #1e1e2e; border-radius: 3px; padding: 0 5px; margin-left: 6px; font-size: 11px; font-weight: bold; white-space: nowrap; background: #89b4fa; }
    .tag.play { background: #a6e3a1; }
    .rows { flex: 1; overflow: hidden; padding: 4px 0; min-height: 0; }
    .row { display: flex; gap: 10px; padding: 1px 10px; white-space: nowrap; height: 19px; box-sizing: border-box; align-items: center; }
    .row .rel, .row .abs { width: 3ch; text-align: right; color: #6c7086; flex: none; }
    .row .rel { color: var(--rel-color, #f38ba8); }
    .row .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    .row .dot.section { border-radius: 2px; width: 16px; }
    .row .tm { color: #a6adc8; flex: none; min-width: 11ch; }
    .row .len { color: #6c7086; flex: none; min-width: 7ch; }
    .row .lb { flex: 1; overflow: hidden; text-overflow: ellipsis; }
    .row .lb.none { opacity: 0.5; font-style: italic; }
    .row .link { color: #6c7086; flex: none; }
    .row.sel { background: #cba6f7; color: #1e1e2e; }
    .row.sel .rel, .row.sel .abs, .row.sel .tm, .row.sel .len, .row.sel .link { color: #1e1e2e; }
    .row.sel .dot { box-shadow: 0 0 0 2px #1e1e2e; }
    .empty { padding: 2px 10px; opacity: 0.6; font-style: italic; }
    .track { position: relative; margin: 10px 18px 4px; }
    .axis { position: absolute; left: 0; right: 0; height: 2px; background: #585b70; border-radius: 1px; }
    .seg { position: absolute; height: 4px; border-radius: 2px; transform: translateY(-1px); }
    .pt { position: absolute; width: 10px; height: 10px; border-radius: 50%; transform: translate(-50%, -50%); margin-top: 1px; }
    .pt { font: bold 8px/10px ui-monospace, "SF Mono", Menlo, Consolas, monospace; text-align: center; color: #1e1e2e; }
    .pt.cur { font-size: 11px; line-height: 16px; }
    .pt.cur { width: 16px; height: 16px; box-shadow: 0 0 0 2px #1e1e2e, 0 0 0 4px #ffffff; z-index: 2; }
    .seg.cur { height: 6px; transform: translateY(-2px); box-shadow: 0 0 0 1px #ffffff; z-index: 1; }
    .pt.dim, .seg.dim { opacity: 0.25; }
    .playhead { position: absolute; width: 2px; background: #ffffff; opacity: 0.55; transform: translateX(-1px); }
    .tick { position: absolute; font-size: 10px; color: #6c7086; transform: translateX(-50%); white-space: nowrap; }
    .tick::before { content: ""; position: absolute; left: 50%; top: -6px; height: 4px; width: 1px; background: #585b70; }
    .bubble {
      position: absolute; transform: translateX(-50%); white-space: nowrap; max-width: 60vw; overflow: hidden; text-overflow: ellipsis;
      background: #313244; border: 1px solid #45475a; border-radius: 5px; padding: 1px 8px; font-size: 12px;
    }
    .bubble .bt { color: #a6adc8; }
    .foot { padding: 4px 10px; border-top: 1px solid #313244; font-size: 11px; }
    .foot .help { opacity: 0.65; }
    .note { color: #a6e3a1; }
    .input { color: #f9e2af; }
    .pop {
      position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
      background: #1e1e2e; border: 1px solid #45475a; border-radius: 8px; padding: 10px 12px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55); min-width: 240px;
    }
    .pop .ptitle { color: #cba6f7; font-weight: bold; margin-bottom: 8px; }
    .grid { display: grid; grid-template-columns: repeat(4, 44px); gap: 8px; justify-content: center; }
    .sw { width: 44px; height: 32px; border-radius: 6px; box-sizing: border-box; border: 1px solid rgba(255,255,255,0.15); cursor: pointer; }
    .sw.cur { box-shadow: 0 0 0 2px #1e1e2e, 0 0 0 4px #ffffff; }
    .sw { position: relative; }
    .sw .ln { position: absolute; right: 3px; bottom: 1px; font-size: 9px; color: #fff; text-shadow: 0 0 2px #000, 0 0 2px #000; pointer-events: none; }
    .sw.was { outline: 2px dashed rgba(255,255,255,0.6); outline-offset: -6px; }
    .pinfo { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
    .pinfo .big { width: 36px; height: 22px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); }
    .phelp { margin-top: 8px; font-size: 11px; opacity: 0.65; max-width: 320px; }
    .wheel { position: relative; width: 220px; height: 220px; margin: 0 auto; cursor: crosshair; }
    .wheel canvas { display: block; border-radius: 50%; }
    .cross { position: absolute; width: 12px; height: 12px; border-radius: 50%; border: 2px solid #ffffff; box-shadow: 0 0 0 1px #000; transform: translate(-50%, -50%); pointer-events: none; }
    .vbar { height: 10px; border-radius: 5px; margin: 10px auto 0; width: 220px; position: relative; }
    .vbar .knob { position: absolute; top: -3px; width: 4px; height: 16px; background: #ffffff; border-radius: 2px; transform: translateX(-2px); box-shadow: 0 0 0 1px #000; }
  `;

  const ROW_PX = 19;
  const LANE_PX = 18;
  const WHEEL = 220;

  function pk() {
    return globalThis.VimscopePickerKeymap;
  }

  const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor";
  const settings = { relColor: "#f38ba8", view: "list", translate: null, keymap: null, links: {}, moves: "lanes", gridLayers: new Array(16).fill(0) };
  const cleanLayers = (v) => (Array.isArray(v) && v.length === 16 && v.every((x) => Number.isInteger(x) && x >= 0 && x < LAYERS.length) ? v.slice() : null);
  async function loadKeys() {
    if (!pk()) return;
    const { keymap, order } = await pk().loadKeymap("stamps");
    settings.keymap = keymap;
    settings.translate = pk().createTranslator("stamps", keymap, order);
  }
  try {
    chrome.storage.local.get([RELATIVE_NUMBER_COLOR_KEY, VIEW_KEY, MOVES_KEY, LABEL_COLORS_KEY, GRID_LAYERS_KEY]).then((r) => {
      if (MOVES.includes(r[MOVES_KEY])) settings.moves = r[MOVES_KEY];
      settings.gridLayers = cleanLayers(r[GRID_LAYERS_KEY]) || settings.gridLayers;
      if (r[RELATIVE_NUMBER_COLOR_KEY]) settings.relColor = r[RELATIVE_NUMBER_COLOR_KEY];
      if (r[VIEW_KEY] === "timeline" || r[VIEW_KEY] === "list") settings.view = r[VIEW_KEY];
      if (r[LABEL_COLORS_KEY] && typeof r[LABEL_COLORS_KEY] === "object") settings.links = r[LABEL_COLORS_KEY];
    }, () => {});
    loadKeys().catch(() => {});
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[RELATIVE_NUMBER_COLOR_KEY]) settings.relColor = changes[RELATIVE_NUMBER_COLOR_KEY].newValue || "#f38ba8";
      if (changes[MOVES_KEY]) settings.moves = MOVES.includes(changes[MOVES_KEY].newValue) ? changes[MOVES_KEY].newValue : "lanes";
      if (changes[LABEL_COLORS_KEY]) settings.links = changes[LABEL_COLORS_KEY].newValue || {};
      if (pk() && changes[pk().KEYMAP_KEY]) loadKeys().catch(() => {});
    });
  } catch {
    // No extension context (tests): the built-in defaults.
  }

  // The key an action is bound to right now, for hints. "(unbound)" if none.
  function K(name) {
    const keymap = settings.keymap || (pk() ? pk().defaultKeymap("stamps") : {});
    return keymap[name] || "(unbound)";
  }

  function matches(query, stamp) {
    const q = query.trim();
    if (!q) return true;
    const hay = `${timeText(stamp)} ${stamp.label || ""}`;
    const fuzzy = globalThis.VimscopePicker?.fuzzyScore;
    if (fuzzy) return fuzzy(q, hay) != null;
    return hay.toLowerCase().includes(q.toLowerCase());
  }

  function colorName(hex) {
    const hit = NAMED_PALETTE.find(([, h]) => h === (hex || "").toLowerCase());
    if (hit) return `${hit[0]} ${hit[1]}`;
    const at = layerOf(hex);
    return at ? `${LAYERS[at.layer][0].toLowerCase()} ${at.index + 1} ${hex}` : hex;
  }

  // A short note over the page — page-nav.js's "section ended".
  let toastHost = null;
  let toastShadow = null;
  let toastTimer = 0;
  // On a website it's drawn in Vimscope's own frame (ui-frame.js), out of
  // the page's sight; in the page only where that can't load.
  function toast(text, color = "#cba6f7", ms = 3500) {
    if (globalThis.VimscopeUiFrame?.toast(text, color, ms)) return null;
    if (!toastHost) {
      toastHost = document.createElement("div");
      toastHost.id = "vimscope-stamps-toast-host";
      toastHost.style.cssText = "all: initial; position: fixed; top: 18px; left: 50%; transform: translateX(-50%); z-index: 2147483647; pointer-events: none;";
      toastShadow = toastHost.attachShadow({ mode: "closed" });
      toastShadow.innerHTML = `<style>
        .t { font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cdd6f4; background: #1e1e2e;
             border: 1px solid #45475a; border-left: 6px solid var(--c); border-radius: 8px; padding: 8px 14px;
             box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55); white-space: nowrap; max-width: 80vw; overflow: hidden; text-overflow: ellipsis; }
      </style><div class="t"></div>`;
    }
    const el = toastShadow.querySelector(".t");
    el.textContent = text;
    el.style.setProperty("--c", color);
    if (!toastHost.isConnected) document.documentElement.append(toastHost);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastHost.remove(), ms);
    return toastHost;
  }

  // What the menu works on. The video (below) is the default; page-nav.js
  // passes a page target for page sections (sections of a page you vim
  // through), with the same shape:
  //   noun { title, one, many, of, line, lineTag, move, empty(pageKeys) }
  //   now()            where it is now (seconds / page px)
  //   extent(all)      the timeline's length
  //   posText(st), lenText(st), tick(pos), ticks(extent)
  //   order?(a, b)     the list's order (default: byTime)
  //   lineSpan?(st)    where it sits on the timeline (default: start / end)
  //   playhead()       a position to mark on the timeline, or null
  //   preview(st, s)   moving onto one (s: the menu's state; sets s.moved)
  //   activate(st, s)  Enter / Space → true when that's the menu done
  //   playing(), playTag()  a "▶ PLAYING" tag in the head
  //   activateHelp(s), backHint(s)  footer hints
  //   listen(cb) / unlisten(cb), restore(s) on q / Esc
  function videoTarget(video, opts) {
    const duration = (all) => {
      const d = video && video.duration;
      if (Number.isFinite(d) && d > 0) return d;
      const last = Math.max(0, ...all.map((st) => st.end ?? st.start));
      return Math.max(60, last * 1.05);
    };
    const playingNow = () => !!(video && !video.paused && !video.ended);
    const original = video ? { time: video.currentTime, paused: video.paused } : null;
    return {
      noun: {
        title: "Timestamps",
        one: "timestamp",
        many: "timestamps",
        of: opts.title || "this video",
        line: "timeline",
        lineTag: "TIMELINE",
        move: "go to the frame",
        empty: (pk_) => `No timestamps for this video yet — ${pk_.addTimestamp} saves one, ${pk_.addSection} a section (start, then end)`
      },
      now: () => (video ? video.currentTime : 0),
      extent: duration,
      posText: (st) => timeText(st),
      lenText: (st) => (st.end != null ? `(${fmtTime(st.end - st.start)})` : ""),
      tick: (t) => fmtTime(t),
      ticks(dur) {
        const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
        const step = steps.find((x) => dur / x <= 10) || 7200;
        const out = [];
        for (let t = 0; t < dur - step * 0.4; t += step) out.push(t);
        out.push(dur);
        return out;
      },
      playhead: () => (video ? video.currentTime : null),
      // Moving onto a timestamp shows its first frame — paused, unless it
      // was set playing from here, then it plays on from there.
      preview(st, s) {
        if (!st || !video) return;
        s.moved = true;
        try {
          if (!s.playing) video.pause();
          video.currentTime = st.start;
        } catch {}
      },
      // Enter / Space: play or pause, and the menu stays open.
      activate(st, s) {
        if (!video) return false;
        try {
          if (playingNow()) {
            video.pause();
            s.playing = false;
          } else {
            // Not yet at a timestamp (nothing moved): start from this one.
            if (st && !s.moved) {
              video.currentTime = st.start;
              s.moved = true;
            }
            s.playing = true;
            s.playedHere = true;
            const p = video.play();
            if (p && p.catch) p.catch(() => {});
          }
        } catch {}
        return false;
      },
      playing: playingNow,
      playTag: () => `▶ PLAYING · Enter/${K("play")} pauses`,
      activateHelp: () => `Enter/${K("play")} ${playingNow() ? "pause" : "play"}`,
      backHint: (s) => (s.moved && !s.playedHere ? "back" : "close"),
      listen(cb) {
        video?.addEventListener("seeked", cb);
        video?.addEventListener("play", cb);
        video?.addEventListener("pause", cb);
      },
      unlisten(cb) {
        video?.removeEventListener("seeked", cb);
        video?.removeEventListener("play", cb);
        video?.removeEventListener("pause", cb);
      },
      // q / Esc: the video goes back to where it was (and plays on if it
      // was) — unless it was played from here, then it's left where it is.
      restore(s) {
        if (!video || !original || !s.moved || s.playedHere) return;
        try {
          video.currentTime = original.time;
          if (!original.paused) {
            const p = video.play();
            if (p && p.catch) p.catch(() => {});
          }
        } catch {}
      }
    };
  }

  // opts: {
  //   target?: what it works on (see videoTarget(); default the video),
  //   video: the <video>/<audio>, title: the video's name,
  //   stamps: [{ id, start, end, color, label }],
  //   view?: "list" | "timeline" (default: the last used),
  //   update(stamp, { label?, color? }) → Promise,
  //   remove([stamps]) → Promise<restore info>,
  //   restore(info) → Promise<[stamps]> (new ids),
  //   pageKeys?: { addTimestamp, addSection } (the page's live keys, for the empty hint),
  //   openKeys(), onClose(),
  //   pickColorFor?: { id, fallback, onDone(color, how) } — a stamp just made:
  //     opens on it with the colour grid up; Enter/a click picks, Esc/q
  //     takes fallback ("how": "picked" | "fallback"); then it closes
  // }
  function open(opts) {
    const T = opts.target || videoTarget(opts.video, opts);
    const N = T.noun;
    const host = document.createElement("div");
    host.id = "vimscope-stamps-host";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const panel = document.createElement("div");
    panel.className = "panel";
    const head = document.createElement("div");
    head.className = "head";
    const body = document.createElement("div");
    const foot = document.createElement("div");
    foot.className = "foot";
    const pop = document.createElement("div");
    pop.className = "pop";
    pop.hidden = true;
    panel.append(head, body, foot, pop);
    shadow.append(style, panel);
    document.documentElement.append(host);

    const s = {
      closed: false,
      all: opts.stamps.slice().sort(T.order || byTime),
      view: opts.view === "timeline" || opts.view === "list" ? opts.view : settings.view,
      cursor: 0,
      top: 0,
      query: "",
      input: null, // { kind: "filter" | "label" | "color", text }
      picker: null, // { kind: "grid" | "wheel", stamp, was, … }
      count: "",
      pending: null, // "g" | "d" | "dg"
      opCount: "",
      deleted: [], // groups of { stamps, info }, most recent last
      note: "",
      moved: false, // moved onto one (the target's preview ran)
      playing: false, // playing from the menu: moving keeps it playing
      playedHere: false // ever played from the menu: q/Esc leave it be
    };

    const visible = () => {
      const q = s.input && s.input.kind === "filter" ? s.input.text : s.query;
      return s.all.filter((st) => matches(q, st));
    };
    const current = () => visible()[s.cursor];
    const pageSize = () => {
      if (s.view === "timeline") return 10;
      const maxH = parseFloat(getComputedStyle(panel).maxHeight);
      const chrome_ = panel.offsetHeight - body.clientHeight;
      if (Number.isFinite(maxH) && panel.offsetHeight) return Math.max(3, Math.floor((maxH - chrome_ - 8) / ROW_PX));
      return 8;
    };
    const duration = () => T.extent(s.all);
    // The colour shown for a stamp: the picker's choice while it's open.
    const colorOf = (st) => (s.picker && s.picker.stamp === st ? s.picker.color : st.color) || DEFAULT_COLOR;
    const isPlaying = () => T.playing();

    // --- painting --------------------------------------------------------
    function paint() {
      if (s.closed) return;
      const list = visible();
      s.cursor = Math.max(0, Math.min(s.cursor, list.length - 1));
      panel.className = `panel ${s.view}`;
      panel.style.setProperty("--rel-color", settings.relColor);

      head.textContent = "";
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = N.title;
      const sub = document.createElement("span");
      sub.className = "sub";
      const shown = list.length === s.all.length ? `${s.all.length}` : `${list.length} of ${s.all.length}`;
      sub.textContent = ` — ${N.of} · ${shown}`;
      head.append(title, sub);
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = s.view === "timeline" ? `${N.lineTag} · ${K("toggleView")} for list` : `LIST · ${K("toggleView")} for ${N.line}`;
      head.append(tag);
      if (isPlaying()) {
        const play = document.createElement("span");
        play.className = "tag play";
        play.textContent = T.playTag();
        head.append(play);
      }

      body.textContent = "";
      if (s.view === "list") paintList(list);
      else paintTimeline(list);
      paintFoot();
      paintPicker();
    }

    function paintList(list) {
      body.className = "rows";
      const size = pageSize();
      if (s.cursor < s.top) s.top = s.cursor;
      if (s.cursor >= s.top + size) s.top = s.cursor - size + 1;
      s.top = Math.max(0, Math.min(s.top, Math.max(0, list.length - size)));
      if (!list.length) return body.append(emptyEl());
      list.slice(s.top, s.top + size).forEach((st, i) => {
        const index = s.top + i;
        const row = document.createElement("div");
        row.className = "row" + (index === s.cursor ? " sel" : "");
        const rel = document.createElement("span");
        rel.className = "rel";
        rel.textContent = String(Math.abs(index - s.cursor));
        const abs = document.createElement("span");
        abs.className = "abs";
        abs.textContent = String(index + 1);
        const dot = document.createElement("span");
        dot.className = "dot" + (st.end != null ? " section" : "");
        dot.style.background = colorOf(st);
        const tm = document.createElement("span");
        tm.className = "tm";
        tm.textContent = T.posText(st);
        const len = document.createElement("span");
        len.className = "len";
        len.textContent = T.lenText(st);
        const lb = document.createElement("span");
        lb.className = "lb" + (st.label ? "" : " none");
        lb.textContent = st.label || "no label";
        row.append(rel, abs, dot, tm, len, lb);
        if (linkedColor(settings.links, st.label)) {
          const link = document.createElement("span");
          link.className = "link";
          link.textContent = "linked";
          row.append(link);
        }
        body.append(row);
      });
    }

    function emptyEl() {
      const empty = document.createElement("div");
      empty.className = "empty";
      const pk_ = opts.pageKeys || { addTimestamp: "g t", addSection: "g r" };
      empty.textContent = s.all.length ? `No ${N.many} match` : N.empty(pk_);
      return empty;
    }

    // The timeline's layout: where each sits on the line (its start / end,
    // or the target's lineSpan() — page sections: the percentages they were
    // saved with) and its lane (0 the bottom one; overlapping ones stack up).
    function timelineLayout() {
      const dur = duration();
      // A dot takes up ~10px; that's how close two can be before they go
      // on separate lanes.
      const widthPx = Math.max(200, innerWidth - 70);
      const spanOf = new Map(s.all.map((st) => [st, T.lineSpan ? { id: st.id, ...T.lineSpan(st) } : st]));
      const spanLanes = assignLanes([...spanOf.values()], (14 / widthPx) * dur);
      const lanes = new Map(s.all.map((st) => [st, spanLanes.get(spanOf.get(st))]));
      return { spanOf, lanes };
    }

    // Timeline moves: h/l along the lane you're on (to the next one left /
    // right on it), j/k down / up to the nearest lane that has any, onto
    // the one there closest to where you are. n times. → index or null.
    function timelineMove(dir, n) {
      const list = visible();
      const cur = current();
      if (!cur) return null;
      const { spanOf, lanes } = timelineLayout();
      const mid = (st) => {
        const sp = spanOf.get(st);
        return sp.end != null ? (sp.start + sp.end) / 2 : sp.start;
      };
      let at = cur;
      for (let i = 0; i < n; i++) {
        const lane = lanes.get(at);
        let next = null;
        if ((dir === "left" || dir === "right") && settings.moves !== "lanes") {
          // By nodes, any lane: starts both ways, or (startEnd) ends going
          // left. Ties go by list order.
          const byEnd = dir === "left" && settings.moves === "startEnd";
          const node = (st) => {
            const sp = spanOf.get(st);
            return byEnd && sp.end != null ? sp.end : sp.start;
          };
          const here = node(at);
          const idx = list.indexOf(at);
          const side = list.filter((st) => {
            if (st === at) return false;
            const v = node(st);
            return dir === "right" ? v > here || (v === here && list.indexOf(st) > idx) : v < here || (v === here && list.indexOf(st) < idx);
          });
          side.sort((x, y) => Math.abs(node(x) - here) - Math.abs(node(y) - here) || (dir === "right" ? list.indexOf(x) - list.indexOf(y) : list.indexOf(y) - list.indexOf(x)));
          next = side[0] || null;
        } else if (dir === "left" || dir === "right") {
          const here = spanOf.get(at).start;
          const same = list.filter((st) => st !== at && lanes.get(st) === lane);
          const side = same.filter((st) => (dir === "right" ? spanOf.get(st).start > here || (spanOf.get(st).start === here && list.indexOf(st) > list.indexOf(at)) : spanOf.get(st).start < here || (spanOf.get(st).start === here && list.indexOf(st) < list.indexOf(at))));
          side.sort((x, y) => Math.abs(spanOf.get(x).start - here) - Math.abs(spanOf.get(y).start - here));
          next = side[0] || null;
        } else {
          const step = dir === "up" ? 1 : -1;
          const m = mid(at);
          const lanesThere = [...new Set(list.map((st) => lanes.get(st)))].filter((l) => (step > 0 ? l > lane : l < lane));
          if (lanesThere.length) {
            const to = step > 0 ? Math.min(...lanesThere) : Math.max(...lanesThere);
            // Closest: overlapping where you are first, then nearest middle.
            const dist = (st) => {
              const sp = spanOf.get(st);
              const a = sp.start;
              const b = sp.end != null ? sp.end : sp.start;
              return m >= a && m <= b ? 0 : Math.min(Math.abs(m - a), Math.abs(m - b));
            };
            next = list.filter((st) => lanes.get(st) === to).sort((x, y) => dist(x) - dist(y) || Math.abs(mid(x) - m) - Math.abs(mid(y) - m))[0];
          }
        }
        if (!next) break;
        at = next;
      }
      return at === cur ? null : list.indexOf(at);
    }

    function paintTimeline(list) {
      body.className = "";
      if (!s.all.length) return body.append(emptyEl());
      const dur = duration();
      const pct = (t) => `${Math.max(0, Math.min(100, (t / dur) * 100))}%`;
      const track = document.createElement("div");
      track.className = "track";
      const { spanOf, lanes } = timelineLayout();
      const laneCount = Math.max(1, ...[...lanes.values()].map((l) => l + 1));
      const bubbleH = 26;
      const tracksH = laneCount * LANE_PX;
      track.style.height = `${bubbleH + tracksH + 18}px`;
      const laneY = (lane) => bubbleH + tracksH - LANE_PX / 2 - lane * LANE_PX;

      const axis = document.createElement("div");
      axis.className = "axis";
      axis.style.top = `${laneY(0)}px`;
      track.append(axis);

      // Ticks under the line: 0, the end, and round steps between.
      for (const t of T.ticks(dur)) {
        const tick = document.createElement("div");
        tick.className = "tick";
        tick.style.left = pct(t);
        tick.style.top = `${laneY(0) + 9}px`;
        tick.textContent = T.tick(t);
        track.append(tick);
      }

      const cur = current();
      const shown = new Set(list);
      for (const st of s.all) {
        const y = laneY(lanes.get(st));
        const color = colorOf(st);
        const dim = !shown.has(st) ? " dim" : "";
        const isCur = st === cur ? " cur" : "";
        const sp = spanOf.get(st);
        if (sp.end != null) {
          const seg = document.createElement("div");
          seg.className = "seg" + dim + isCur;
          seg.style.left = pct(sp.start);
          seg.style.width = `calc(${pct(sp.end)} - ${pct(sp.start)})`;
          seg.style.top = `${y - 1}px`;
          seg.style.background = color;
          track.append(seg);
        }
        for (const t of sp.end != null ? [sp.start, sp.end] : [sp.start]) {
          const pt = document.createElement("div");
          pt.className = "pt" + dim + isCur;
          // What h/l go by, marked: s on starts, e on ends.
          const isEnd = sp.end != null && t === sp.end && t !== sp.start;
          if (!isEnd && settings.moves !== "lanes") pt.textContent = "s";
          if (isEnd && settings.moves === "startEnd") pt.textContent = "e";
          if (pt.textContent) pt.style.color = readableOn(color);
          pt.style.left = pct(t);
          pt.style.top = `${y}px`;
          pt.style.background = color;
          track.append(pt);
        }
      }

      const head_ = T.playhead();
      if (head_ != null) {
        const ph = document.createElement("div");
        ph.className = "playhead";
        ph.style.left = pct(head_);
        ph.style.top = `${bubbleH}px`;
        ph.style.height = `${tracksH}px`;
        track.append(ph);
      }

      if (cur) {
        const bubble = document.createElement("div");
        bubble.className = "bubble";
        const bt = document.createElement("span");
        bt.className = "bt";
        bt.textContent = T.posText(cur);
        bubble.append(bt, cur.label ? ` ${cur.label}` : "");
        const cs = spanOf.get(cur);
        const mid = cs.end != null ? (cs.start + cs.end) / 2 : cs.start;
        const frac = Math.max(0.08, Math.min(0.92, mid / dur));
        bubble.style.left = `${frac * 100}%`;
        bubble.style.top = "0px";
        bubble.style.borderColor = colorOf(cur);
        track.append(bubble);
      }
      body.append(track);
    }

    function paintFoot() {
      foot.textContent = "";
      if (s.input) {
        const el = document.createElement("span");
        el.className = "input";
        const now = current()?.color || DEFAULT_COLOR;
        const label = { filter: "/", label: "label (Ctrl+U clears): ", color: `colour, now ${now} (#hex or a name like teal): ` }[s.input.kind];
        el.textContent = `${label}${s.input.text}▏  Enter ${s.input.kind === "filter" ? "keeps it" : "saves"} · Esc ${s.input.kind === "filter" ? "clears" : "cancels"}`;
        foot.append(el);
        return;
      }
      const pendingText = s.count + (s.pending || "") + s.opCount;
      if (s.note || pendingText) {
        const n = document.createElement("span");
        n.className = "note";
        n.textContent = [pendingText, s.note].filter(Boolean).join("  ");
        foot.append(n);
        return;
      }
      const help = document.createElement("span");
      help.className = "help";
      help.textContent = [
        s.view === "timeline"
          ? `${settings.moves === "lanes" ? `${K("left")}/${K("right")} along` : settings.moves === "starts" ? `${K("left")}/${K("right")} by starts` : `${K("right")} next start · ${K("left")} previous end`} · ${K("moveDown")}/${K("moveUp")} lane down/up · ${K("timelineMoves")} switch`
          : `${K("moveDown")}/${K("moveUp")} ${N.move}`,
        T.activateHelp(s),
        `${K("toggleView")} ${s.view === "timeline" ? "list" : N.line}`,
        `${K("relabel")} label`,
        `${K("nextColor")}/${K("prevColor")} colour`,
        `${K("colorGrid")} colours`,
        `${K("colorWheel")} wheel`,
        `${K("typeColor")} type one`,
        `${K("linkLabel")} link label`,
        `${K("filter")} filter${s.query ? ` (/${s.query})` : ""}`,
        `${K("delete")}${K("delete")} delete`,
        s.deleted.length ? `${K("undo")} undo` : "",
        `${K("keymapPanel")} keys`,
        `${K("quit")} ${T.backHint(s)}`
      ]
        .filter(Boolean)
        .join(" · ");
      foot.append(help);
    }

    // --- colour pickers ----------------------------------------------------
    function openPicker(kind) {
      const st = current();
      if (!st) return paint();
      const was = (st.color || DEFAULT_COLOR).toLowerCase();
      const p = { kind, stamp: st, was, color: was };
      if (kind === "grid") {
        // Each spot on the layer it was left on; the timestamp's own colour,
        // if it's one of them, is where the grid opens.
        p.layers = settings.gridLayers.slice();
        const at = layerOf(was);
        if (at) p.layers[at.index] = at.layer;
        p.index = at ? at.index : 0;
        p.color = gridColor(p, p.index);
      } else {
        const { h, s: sat, v } = hexToHsv(was);
        p.v = v || 1;
        // The point on the wheel for that hue and saturation.
        const r = (sat * WHEEL) / 2;
        p.x = WHEEL / 2 + r * Math.cos((h * Math.PI) / 180);
        p.y = WHEEL / 2 - r * Math.sin((h * Math.PI) / 180);
        p.color = wheelColor(p);
        p.drawnV = null;
      }
      s.picker = p;
      paint();
    }

    function gridColor(p, i) {
      return LAYERS[p.layers[i]][1][i];
    }

    function saveGridLayers(p) {
      settings.gridLayers = p.layers.slice();
      try {
        chrome.storage.local.set({ [GRID_LAYERS_KEY]: settings.gridLayers }).catch(() => {});
      } catch {}
    }

    function wheelColor(p) {
      const dx = p.x - WHEEL / 2;
      const dy = WHEEL / 2 - p.y;
      const r = Math.min(1, Math.hypot(dx, dy) / (WHEEL / 2));
      const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      return hsvToHex(h, r, p.v);
    }

    // Keeps the wheel's point on the disc.
    function clampToWheel(p) {
      const dx = p.x - WHEEL / 2;
      const dy = p.y - WHEEL / 2;
      const d = Math.hypot(dx, dy);
      const max = WHEEL / 2 - 1;
      if (d > max) {
        p.x = WHEEL / 2 + (dx / d) * max;
        p.y = WHEEL / 2 + (dy / d) * max;
      }
    }

    let wheelCanvas = null;
    function drawWheel(v) {
      if (!wheelCanvas) {
        wheelCanvas = document.createElement("canvas");
        wheelCanvas.width = wheelCanvas.height = WHEEL;
        const pick = (e) => {
          if (!s.picker || s.picker.kind !== "wheel") return;
          const r = wheelCanvas.getBoundingClientRect();
          s.picker.x = e.clientX - r.left;
          s.picker.y = e.clientY - r.top;
          clampToWheel(s.picker);
          s.picker.color = wheelColor(s.picker);
          paint();
        };
        wheelCanvas.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          wheelCanvas.setPointerCapture?.(e.pointerId);
          pick(e);
        });
        wheelCanvas.addEventListener("pointermove", (e) => {
          if (e.buttons & 1) pick(e);
        });
        // A double-click picks it, as Enter does.
        wheelCanvas.addEventListener("dblclick", () => choosePicked());
      }
      const ctx = wheelCanvas.getContext("2d");
      if (!ctx) return wheelCanvas;
      const img = ctx.createImageData(WHEEL, WHEEL);
      const c = WHEEL / 2;
      for (let y = 0; y < WHEEL; y++) {
        for (let x = 0; x < WHEEL; x++) {
          const dx = x - c;
          const dy = c - y;
          const r = Math.hypot(dx, dy) / c;
          const o = (y * WHEEL + x) * 4;
          if (r > 1) {
            img.data[o + 3] = 0;
            continue;
          }
          const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
          const hex = hsvToHex(h, r, v);
          const n = parseInt(hex.slice(1), 16);
          img.data[o] = n >> 16;
          img.data[o + 1] = (n >> 8) & 255;
          img.data[o + 2] = n & 255;
          img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return wheelCanvas;
    }

    function paintPicker() {
      const p = s.picker;
      pop.hidden = !p;
      if (!p) return;
      pop.textContent = "";
      const title = document.createElement("div");
      title.className = "ptitle";
      if (p.kind === "grid") {
        const L = p.layers[p.index];
        const same = p.layers.every((x) => x === L);
        title.textContent = `Pick a colour${p.fresh ? ` for the new ${N.one}` : ""} · ${same ? "all on " : ""}layer ${L + 1}/${LAYERS.length} ${LAYERS[L][0]}`;
      } else title.textContent = "Colour wheel";
      pop.append(title);
      if (p.kind === "grid") {
        const grid = document.createElement("div");
        grid.className = "grid";
        p.layers.forEach((layer, i) => {
          const hex = gridColor(p, i);
          const sw = document.createElement("div");
          sw.className = "sw" + (i === p.index ? " cur" : "") + (hex === p.was ? " was" : "");
          sw.style.background = hex;
          sw.title = `${colorName(hex)} · layer ${layer + 1}/${LAYERS.length}`;
          const ln = document.createElement("span");
          ln.className = "ln";
          ln.textContent = String(layer + 1);
          sw.append(ln);
          sw.addEventListener("click", () => {
            p.index = i;
            p.color = hex;
            saveGridLayers(p);
            choosePicked();
          });
          grid.append(sw);
        });
        pop.append(grid);
      } else {
        const wrap = document.createElement("div");
        wrap.className = "wheel";
        if (p.drawnV !== p.v || !wheelCanvas) {
          drawWheel(p.v);
          p.drawnV = p.v;
        }
        wrap.append(wheelCanvas);
        const cross = document.createElement("div");
        cross.className = "cross";
        cross.style.left = `${p.x}px`;
        cross.style.top = `${p.y}px`;
        wrap.append(cross);
        const vbar = document.createElement("div");
        vbar.className = "vbar";
        const full = wheelColor({ ...p, v: 1 });
        vbar.style.background = `linear-gradient(to right, #000000, ${full})`;
        const knob = document.createElement("div");
        knob.className = "knob";
        knob.style.left = `${p.v * 100}%`;
        vbar.append(knob);
        vbar.addEventListener("pointerdown", (e) => {
          const r = vbar.getBoundingClientRect();
          p.v = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          p.color = wheelColor(p);
          paint();
        });
        pop.append(wrap, vbar);
      }
      const info = document.createElement("div");
      info.className = "pinfo";
      const big = document.createElement("div");
      big.className = "big";
      big.style.background = p.color;
      const name = document.createElement("span");
      name.textContent =
        (p.kind === "grid" ? `layer ${p.layers[p.index] + 1}/${LAYERS.length} · ` : "") +
        colorName(p.color) +
        (p.color === p.was ? " (now)" : ` (was ${p.was})`);
      info.append(big, name);
      const help = document.createElement("div");
      help.className = "phelp";
      help.textContent =
        p.kind === "grid"
          ? `${K("left")}${K("moveDown")}${K("moveUp")}${K("right")} move · ${K("nextColor")}/${K("prevColor")} this spot's next/previous layer · ${K("allLayerNext")}/${K("allLayerPrev")} every spot to the next/previous layer ({n}${K("allLayerNext")}: all to layer n) · Enter/${K("play")} or a click picks · Esc/${K("quit")} ${p.fresh ? opts.pickColorFor.escHelp || "keeps it" : "cancels"}`
          : `click, or ${K("left")}${K("moveDown")}${K("moveUp")}${K("right")} a pixel ({n} for more) · ${K("brighter")}/${K("darker")} brightness · Enter/${K("play")} or a double-click picks · Esc/${K("quit")} cancels`;
      pop.append(info, help);
    }

    function choosePicked() {
      const p = s.picker;
      if (!p) return;
      s.picker = null;
      if (p.fresh) return finishFresh(p, p.color, "picked");
      if (p.color === p.was) return flashNote("Colour unchanged");
      change(p.stamp, { color: p.color }, `Colour ${colorName(p.color)}`);
    }

    // The picker opened for a stamp just made (opts.pickColorFor): its
    // colour saved, the menu closed, the caller told.
    function finishFresh(p, color, how) {
      const c = (color || p.was).toLowerCase();
      if (c !== (p.stamp.color || "").toLowerCase()) change(p.stamp, { color: c }, `Colour ${colorName(c)}`);
      close();
      opts.pickColorFor.onDone?.(c, how);
    }

    function handlePickerKey(event, count) {
      const p = s.picker;
      const k = event.key;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      const n = count ? parseInt(count, 10) : 1;
      if (k === "Escape" || (plain && k === "q")) {
        s.picker = null;
        if (p.fresh) return finishFresh(p, opts.pickColorFor.fallback, "fallback");
        return paint();
      }
      if (k === "Enter" || (plain && k === " ")) {
        if (p.kind === "grid") saveGridLayers(p);
        return choosePicked();
      }
      if (p.kind === "grid") {
        const cols = 4;
        let i = p.index;
        if ((plain && k === "h") || k === "ArrowLeft") i = Math.max(0, i - n);
        else if ((plain && k === "l") || k === "ArrowRight") i = Math.min(PALETTE.length - 1, i + n);
        else if ((plain && k === "k") || k === "ArrowUp") i = Math.max(i % cols, i - cols * n);
        else if ((plain && k === "j") || k === "ArrowDown") {
          for (let m = 0; m < n && i + cols < PALETTE.length; m++) i += cols;
        } else if (plain && (k === "c" || k === "C")) {
          // This spot to its next / previous layer.
          const dir = k === "c" ? n : -n;
          p.layers[i] = (((p.layers[i] + dir) % LAYERS.length) + LAYERS.length) % LAYERS.length;
          saveGridLayers(p);
        } else if (plain && (k === "L" || k === "H")) {
          // Every spot to one layer: the next / previous one from this
          // spot's, or layer {n}.
          const to = count
            ? Math.min(LAYERS.length, Math.max(1, n)) - 1
            : (((p.layers[i] + (k === "L" ? 1 : -1)) % LAYERS.length) + LAYERS.length) % LAYERS.length;
          p.layers.fill(to);
          saveGridLayers(p);
        } else return paint();
        p.index = i;
        p.color = gridColor(p, i);
        return paint();
      }
      // The wheel: one pixel a press ({n} for more).
      if ((plain && k === "h") || k === "ArrowLeft") p.x -= n;
      else if ((plain && k === "l") || k === "ArrowRight") p.x += n;
      else if ((plain && k === "k") || k === "ArrowUp") p.y -= n;
      else if ((plain && k === "j") || k === "ArrowDown") p.y += n;
      else if (plain && k === "+") p.v = Math.min(1, p.v + 0.05 * n);
      else if (plain && k === "-") p.v = Math.max(0, p.v - 0.05 * n);
      else return paint();
      clampToWheel(p);
      p.color = wheelColor(p);
      paint();
    }

    // --- the target (the video, or the page) -------------------------------
    function previewCurrent() {
      const st = current();
      if (!st || s.closed) return;
      T.preview(st, s);
    }

    function moveTo(index) {
      const before = current();
      const n = visible().length;
      s.cursor = Math.max(0, Math.min(index, n - 1));
      paint();
      if (current() !== before || !s.moved) previewCurrent();
    }

    // Enter / Space: the target's (video: play / pause and stay open;
    // page: go there and close).
    function togglePlay() {
      if (T.activate(current(), s)) return finish();
      paint();
    }

    const onMedia = () => {
      if (!s.input) paint();
    };
    T.listen(onMedia);
    const playTimer = setInterval(() => {
      if (isPlaying() && s.view === "timeline") onMedia();
    }, 1000);

    // --- editing -----------------------------------------------------------
    let noteTimer = 0;
    function flashNote(text, ms = 1500) {
      clearTimeout(noteTimer);
      s.note = text;
      paint();
      noteTimer = setTimeout(() => {
        if (s.closed || s.note !== text) return;
        s.note = "";
        paint();
      }, ms);
    }

    function keepCursor(stamp) {
      const i = stamp ? visible().indexOf(stamp) : -1;
      if (i >= 0) s.cursor = i;
    }

    async function change(stamp, patch, note) {
      Object.assign(stamp, patch);
      s.all.sort(T.order || byTime);
      keepCursor(stamp);
      flashNote(note);
      try {
        const r = await opts.update(stamp, patch);
        if (r && r.ok === false) flashNote(`Couldn't save it${r.error ? " — " + r.error : ""}`, 3000);
      } catch (e) {
        flashNote(`Couldn't save it — ${e.message || e}`, 3000);
      }
    }

    function stepColor(dir) {
      const st = current();
      if (!st) return paint();
      // Through the 16 of the colour's own layer (layer 1 if it's in none).
      const at = layerOf(st.color || DEFAULT_COLOR);
      const row = LAYERS[at ? at.layer : 0][1];
      const i = at ? at.index : -1;
      const next = i < 0 ? (dir > 0 ? 0 : row.length - 1) : (i + dir + row.length) % row.length;
      change(st, { color: row[next] }, `Colour ${colorName(row[next])}`);
    }

    // m: every timestamp labelled like this one gets its colour, now and
    // when labelled later (options page lists the links). Again on the
    // same colour: unlink.
    function linkLabel() {
      const st = current();
      if (!st) return paint();
      const label = (st.label || "").trim();
      if (!label) return flashNote(`Give it a label first (${K("relabel")})`, 2500);
      const key = label.toLowerCase();
      const color = (st.color || DEFAULT_COLOR).toLowerCase();
      const links = { ...settings.links };
      if (linkedColor(links, label) === color) {
        delete links[key];
        settings.links = links;
        saveLinks(links);
        return flashNote(`“${label}” isn't linked to a colour any more`, 2500);
      }
      links[key] = color;
      settings.links = links;
      saveLinks(links);
      const others = s.all.filter((x) => x !== st && (x.label || "").trim().toLowerCase() === key && (x.color || "").toLowerCase() !== color);
      for (const x of others) {
        x.color = color;
        opts.update(x, { color });
      }
      flashNote(`“${label}” → ${colorName(color)}${others.length ? ` (${others.length} more recoloured here)` : ""} — new ones labelled that get it too`, 3000);
    }
    function saveLinks(links) {
      try {
        chrome.storage.local.set({ [LABEL_COLORS_KEY]: links }).catch(() => {});
      } catch {}
    }

    function deleteRange(from, to) {
      const list = visible();
      if (!list.length) return paint();
      const lo = Math.max(0, Math.min(from, to));
      const hi = Math.min(list.length - 1, Math.max(from, to));
      const gone = list.slice(lo, hi + 1);
      s.all = s.all.filter((st) => !gone.includes(st));
      const group = { stamps: gone, info: null };
      s.deleted.push(group);
      s.cursor = lo;
      s.note = gone.length === 1 ? `Deleted 1 ${N.one} — ${K("undo")} brings it back` : `Deleted ${gone.length} ${N.many} — ${K("undo")} brings them back`;
      group.ready = Promise.resolve(opts.remove(gone)).then(
        (info) => (group.info = info),
        () => null
      );
      paint();
      previewCurrent();
    }

    async function undoDelete() {
      const group = s.deleted.pop();
      if (!group) return flashNote("Nothing to undo");
      await group.ready;
      let back = group.stamps;
      try {
        const restored = group.info ? await opts.restore(group.info) : null;
        if (Array.isArray(restored) && restored.length) back = restored;
      } catch {}
      if (s.closed) return;
      s.all.push(...back);
      s.all.sort(T.order || byTime);
      keepCursor(back[0]);
      s.note = back.length === 1 ? `The ${N.one} is back` : `${back.length} ${N.many} are back`;
      paint();
      previewCurrent();
    }

    function startInput(kind, text = "") {
      s.input = { kind, text };
      paint();
    }

    function handleInputKey(event) {
      const k = event.key;
      const inp = s.input;
      const before = current();
      if (k === "Escape") {
        s.input = null;
        if (inp.kind === "filter") s.query = "";
      } else if (k === "Enter") {
        s.input = null;
        const st = current();
        if (inp.kind === "filter") s.query = inp.text;
        else if (inp.kind === "label" && st) {
          const label = inp.text.trim();
          const linked = linkedColor(settings.links, label);
          const patch = linked && linked !== (st.color || "").toLowerCase() ? { label, color: linked } : { label };
          return change(st, patch, label ? `Labelled “${label}”${patch.color ? ` — linked colour ${colorName(linked)}` : ""}` : "Label cleared");
        } else if (inp.kind === "color" && st) {
          const color = toHex(inp.text);
          if (!color) return flashNote(`“${inp.text}” isn't a colour`, 2500);
          return change(st, { color }, `Colour ${colorName(color)}`);
        }
      } else if (k === "Backspace") {
        if (!inp.text && inp.kind === "filter") s.input = null;
        else inp.text = inp.text.slice(0, -1);
      } else if (event.ctrlKey && k === "u") inp.text = "";
      else if (inp.kind === "filter" && (k === "ArrowDown" || (event.ctrlKey && k === "j"))) s.cursor++;
      else if (inp.kind === "filter" && (k === "ArrowUp" || (event.ctrlKey && k === "k"))) s.cursor--;
      else if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        inp.text += k;
        if (inp.kind === "filter") s.cursor = 0;
      }
      paint();
      if (current() !== before) previewCurrent();
    }

    // A motion's target from the cursor, or null. count: "" for none.
    function motionTarget(k, ctrl, count, gPending) {
      const n = count ? parseInt(count, 10) : 1;
      const last = visible().length - 1;
      const next = (!ctrl && (k === "j" || (k === "l" && s.view === "timeline"))) || k === "ArrowDown" || (k === "ArrowRight" && s.view === "timeline");
      const prev = (!ctrl && (k === "k" || k === "h")) || k === "ArrowUp" || k === "ArrowLeft";
      if (next) return s.cursor + n;
      if (prev) return s.cursor - n;
      if (ctrl && k === "d") return s.cursor + Math.max(1, Math.floor(pageSize() / 2)) * n;
      if (ctrl && k === "u") return s.cursor - Math.max(1, Math.floor(pageSize() / 2)) * n;
      if (!ctrl && k === "G") return count ? n - 1 : last;
      if (!ctrl && k === "$") return last;
      if (!ctrl && (k === "^" || (k === "0" && !count))) return 0;
      if (gPending && !ctrl && k === "g") return count ? n - 1 : 0;
      return null;
    }

    function handleKey(raw) {
      if (s.input) return handleInputKey(raw);
      const event = settings.translate && !raw.key.startsWith("Arrow") ? settings.translate(raw, { digitsAreCount: true }) : raw;
      const k = event.key;
      const ctrl = !!event.ctrlKey;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      s.note = "";

      if (plain && /^[0-9]$/.test(k) && !(k === "0" && !(s.pending === "d" ? s.opCount : s.count))) {
        if (s.pending === "d") s.opCount += k;
        else if (!s.pending) s.count += k;
        return paint();
      }

      if (s.picker) {
        const count = s.count;
        s.count = "";
        return handlePickerKey(event, count);
      }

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
        // In the list, l plays — but dl still means "and the next one".
        const target = !wasG && plain && k === "l" ? s.cursor + (explicit ? parseInt(explicit, 10) : 1) : motionTarget(k, ctrl, explicit, wasG);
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
      if (s.view === "timeline" && !event.altKey && !event.metaKey && !ctrl) {
        const dir = { h: "left", ArrowLeft: "left", l: "right", ArrowRight: "right", j: "down", ArrowDown: "down", k: "up", ArrowUp: "up" }[k];
        if (dir) {
          const to = timelineMove(dir, count ? parseInt(count, 10) : 1);
          return to != null ? moveTo(to) : paint();
        }
      }
      const target = motionTarget(k, ctrl, count, false);
      if (target != null) return moveTo(target);

      if (k === "Enter" || (plain && k === " ") || (s.view === "list" && ((plain && k === "l") || k === "ArrowRight"))) return togglePlay();
      if (plain && k === "s" && s.view === "timeline") {
        settings.moves = MOVES[(MOVES.indexOf(settings.moves) + 1) % MOVES.length];
        try {
          chrome.storage.local.set({ [MOVES_KEY]: settings.moves }).catch(() => {});
        } catch {}
        return flashNote(`h/l: ${MOVES_TEXT[settings.moves]}`, 2500);
      }
      if (k === "Tab" && !ctrl) {
        s.view = s.view === "list" ? "timeline" : "list";
        settings.view = s.view;
        try {
          chrome.storage.local.set({ [VIEW_KEY]: s.view }).catch(() => {});
        } catch {}
        return paint();
      }
      if (plain && k === "r" && current()) return startInput("label", current().label || "");
      if (plain && k === "c") return stepColor(1);
      if (plain && k === "C") return stepColor(-1);
      if (plain && k === "p" && current()) return openPicker("grid");
      if (plain && k === "w" && current()) return openPicker("wheel");
      if (plain && k === "#" && current()) return startInput("color", "");
      if (plain && k === "m") return linkLabel();
      if (plain && k === "/") return startInput("filter", "");
      if (plain && k === "u") return undoDelete();
      if (plain && k === "?") return opts.openKeys?.();
      if (k === "Escape" && s.query) {
        const st = current();
        s.query = "";
        keepCursor(st);
        return paint();
      }
      if (k === "Escape" || (plain && k === "q")) return close();
      paint();
    }

    function finish() {
      if (s.closed) return false;
      s.closed = true;
      clearInterval(playTimer);
      clearTimeout(noteTimer);
      T.unlisten(onMedia);
      window.removeEventListener("resize", paint);
      host.remove();
      opts.onClose?.();
      return true;
    }

    // q / Esc: back to how it was (the target decides — see restore()).
    function close() {
      if (!finish()) return;
      T.restore(s);
    }

    // Start on the last one at or before where the video / page is.
    const now = T.now();
    const list = visible();
    let startAt = 0;
    list.forEach((st, i) => {
      if (st.start <= now + 0.05) startAt = i;
    });
    s.cursor = startAt;
    paint();
    window.addEventListener("resize", paint);
    if (opts.pickColorFor) {
      const i = visible().findIndex((st) => String(st.id) === String(opts.pickColorFor.id));
      if (i >= 0) {
        s.cursor = i;
        T.preview(visible()[i], s);
        openPicker("grid");
        s.picker.fresh = true;
        paint();
      }
    }

    const handle = {
      handleKey,
      close,
      isOpen: () => !s.closed,
      // For tests.
      get view() {
        return s.view;
      },
      get rows() {
        return visible().map((st) => `${T.posText(st)} ${st.label || ""}`.trim());
      },
      get cursor() {
        return s.cursor;
      },
      get current() {
        return current();
      },
      get picker() {
        return s.picker;
      },
      get text() {
        return shadow.textContent;
      },
      get shadow() {
        return shadow;
      },
      get footText() {
        return foot.textContent;
      }
    };
    globalThis.VimscopeVideoStamps.current = handle;
    return handle;
  }

  globalThis.VimscopeVideoStamps = { ...helpers, open, toast, videoTarget };
})();
