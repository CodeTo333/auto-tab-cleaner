(function () {
  // The media menu (page-nav's g m, or s on a video in the e list): an
  // lf / ranger-style set of columns over a video or audio's settings —
  // play, speed, volume, mute, captions, quality, audio track, loop, jump,
  // picture-in-picture, fullscreen — plus the player's own buttons, and on
  // YouTube its own settings menu (ambient mode, sleep timer, stable
  // volume, …) mirrored as a column.
  //
  //   j/k move · l/Enter/→ open or apply · h/←/Backspace back · gg/G
  //   / search (n/N next) · +/- nudge (speed, volume, jump) · Space
  //   play/pause · m mute · dd takes an entry out, p / P put it back below
  //   / above (saved per site) · q/Esc close
  //
  // Most of it is the plain HTMLMediaElement API, which works on any site.
  // YouTube's quality, captions and audio tracks only exist in its player
  // object, which lives in the page's own JavaScript world: background.js
  // runs ytPlayerOp there for us (vimscope:yt_player).
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop — hence the guard).
  if (globalThis.VimscopeMediaMenu) return;

  const STYLE = `
    .panel {
      position: fixed; box-sizing: border-box; display: flex; flex-direction: column;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; border-radius: 8px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55); pointer-events: auto;
      font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    .head { padding: 6px 10px; border-bottom: 1px solid #313244; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .head .title { color: #cba6f7; font-weight: bold; }
    .head .path { opacity: 0.7; }
    .cols { flex: 1; display: flex; min-height: 0; }
    .col { overflow: hidden; padding: 4px 0; border-right: 1px solid #313244; min-width: 0; }
    .col:last-child { border-right: 0; }
    .col.parent { flex: 0 0 24%; opacity: 0.55; }
    .col.cur { flex: 0 0 40%; }
    .col.preview { flex: 1; opacity: 0.8; }
    .row { display: flex; gap: 8px; padding: 1px 10px; white-space: nowrap; }
    .row .l { flex: 1; overflow: hidden; text-overflow: ellipsis; }
    .row .v { color: #a6adc8; overflow: hidden; text-overflow: ellipsis; max-width: 55%; }
    .row .mark { width: 1ch; color: #a6e3a1; }
    .row.sel { background: #45475a; }
    .col.cur .row.sel { background: #cba6f7; color: #1e1e2e; }
    .col.cur .row.sel .v, .col.cur .row.sel .mark { color: #1e1e2e; }
    .row.menu .l::after { content: " ▸"; opacity: 0.6; }
    .empty { padding: 2px 10px; opacity: 0.6; font-style: italic; }
    .foot { padding: 4px 10px; border-top: 1px solid #313244; opacity: 0.65; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .note { color: #a6e3a1; }
    mark { background: #f9e2af; color: #1e1e2e; border-radius: 2px; padding: 0 1px; }
  `;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const collapse = (t) => (t || "").replace(/\s+/g, " ").trim();

  function shadowOf(el) {
    try {
      const sr = globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el);
      return sr && typeof sr.querySelectorAll === "function" ? sr : el.shadowRoot || null;
    } catch {
      return el.shadowRoot || null;
    }
  }

  function deepQueryAll(root, css) {
    const out = [];
    const visit = (r) => {
      out.push(...r.querySelectorAll(css));
      for (const el of r.querySelectorAll("*")) {
        const sr = shadowOf(el);
        if (sr) visit(sr);
      }
    };
    visit(root);
    return [...new Set(out)];
  }

  function isYouTube() {
    return /(^|\.)youtube\.com$/.test(location.hostname);
  }

  function visibleArea(el) {
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    return w * h;
  }

  // The one to act on: what's playing, else the biggest on screen.
  function pickMedia() {
    if (isYouTube()) {
      const yt = document.querySelector("#movie_player video, .html5-video-player video");
      if (yt) return yt;
    }
    const all = deepQueryAll(document, "video, audio");
    if (!all.length) return null;
    const score = (el) => (!el.paused && !el.ended ? 1e9 : 0) + visibleArea(el) + (el.readyState > 0 ? 1 : 0);
    return all.sort((a, b) => score(b) - score(a))[0];
  }

  // The player around a video: the biggest ancestor that's still about
  // the video's size (its controls sit inside it).
  function playerOf(media) {
    const yt = media.closest?.(".html5-video-player");
    if (yt) return yt;
    const v = media.getBoundingClientRect();
    if (!v.width) return media.parentElement || media;
    let best = media.parentElement || media;
    for (let n = media.parentElement; n && n !== document.body; n = n.parentElement || n.getRootNode()?.host) {
      const r = n.getBoundingClientRect();
      if (r.width > v.width * 1.3 + 40 || r.height > v.height * 1.7 + 100) break;
      best = n;
    }
    return best;
  }

  const fmtTime = (sec) => {
    if (!Number.isFinite(sec)) return "live";
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  };
  const fmtRate = (r) => `${+r.toFixed(2)}×`;
  const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

  // The first column's order: quality and captions first (the ones most
  // often changed). dd / p / P move entries; the order is saved per site
  // as { host: [id, …] }.
  const DEFAULT_ORDER = ["quality", "captions", "play", "speed", "volume", "mute", "audio", "loop", "jump", "pip", "fullscreen", "buttons", "ytmenu"];
  const ORDER_KEY = "vimscopeMediaMenuOrder";
  // The choices under an entry (quality's, speed's, …) can be moved the
  // same way: { host: { entryId: [choiceId, …] } }.
  const CHOICE_ORDER_KEY = "vimscopeMediaMenuChoiceOrder";

  // The saved order of what's there now (natural: its own order), plus
  // anything the saved one doesn't have yet — each placed after the one
  // before it naturally, or (when it's the first, say a video's new top
  // quality) before the next one that is placed.
  function mergeOrder(saved, natural = DEFAULT_ORDER) {
    const out = Array.isArray(saved) ? [...new Set(saved.filter((id) => natural.includes(id)))] : [];
    natural.forEach((id, i) => {
      if (out.includes(id)) return;
      let at = -1;
      for (let j = i - 1; j >= 0 && at < 0; j--) {
        const k = out.indexOf(natural[j]);
        if (k >= 0) at = k + 1;
      }
      for (let j = i + 1; j < natural.length && at < 0; j++) {
        const k = out.indexOf(natural[j]);
        if (k >= 0) at = k;
      }
      out.splice(at < 0 ? out.length : at, 0, id);
    });
    return out;
  }

  function open(opts) {
    const media = opts.target || pickMedia();
    if (!media) {
      opts.notify?.("No video or audio on this page");
      opts.onClose();
      return null;
    }
    const player = playerOf(media);
    const youtube = isYouTube() && !!media.closest?.(".html5-video-player");
    if (youtube) player.setAttribute("data-vimscope-player", "");

    const host = document.createElement("div");
    host.id = "vimscope-media-menu-host";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const panel = document.createElement("div");
    panel.className = "panel";
    const head = document.createElement("div");
    head.className = "head";
    const cols = document.createElement("div");
    cols.className = "cols";
    const foot = document.createElement("div");
    foot.className = "foot";
    panel.append(head, cols, foot);
    shadow.append(style, panel);
    document.documentElement.append(host);

    const s = {
      closed: false,
      yt: null, // YouTube player state (ytPlayerOp "state")
      stack: [], // [{ id, title, nodes, cursor }]
      preview: null, // { node, nodes }
      pendingG: false,
      note: "",
      busy: false,
      openedYtMenu: false,
      ticker: 0,
      order: mergeOrder(null), // every root id, in display order
      cut: null, // id taken out with dd, waiting for p / P
      cutChoice: null, // { parent, node } — a choice taken out with dd
      choiceOrder: {}, // { entryId: [choiceId, …] } for this site
      pendingD: false,
      search: null // { query, from } while typing after /
    };
    const host_ = location.hostname || "file";

    // ---- YouTube's player, through background.js ----
    async function yt(op, arg = null) {
      if (!youtube) return null;
      const res = await opts.send({ type: "vimscope:yt_player", op, arg });
      return res && res.ok ? res.result : null;
    }

    // ---- YouTube's own settings menu, mirrored ----
    const ytMenu = () => player.querySelector(".ytp-settings-menu");
    const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none";

    async function ytMenuOpen() {
      if (shown(ytMenu())) return true;
      const button = player.querySelector(".ytp-settings-button");
      if (!button) return false;
      opts.simulateClick(button);
      s.openedYtMenu = true;
      for (let i = 0; i < 20 && !shown(ytMenu()); i++) await sleep(50);
      await sleep(80);
      return shown(ytMenu());
    }

    function ytPanelItems() {
      const menu = ytMenu();
      if (!menu) return [];
      const panels = [...menu.querySelectorAll(".ytp-panel")].filter(shown);
      const panelEl = panels[panels.length - 1] || menu;
      return [...panelEl.querySelectorAll(".ytp-menuitem")].filter(shown);
    }

    async function ytBackToMain() {
      for (let i = 0; i < 3; i++) {
        const back = [...(ytMenu()?.querySelectorAll(".ytp-panel-back-button, .ytp-panel-header button") || [])].find(shown);
        if (!back) return;
        opts.simulateClick(back);
        await sleep(280);
      }
    }

    function ytItemNode(el, depth) {
      const label = collapse(el.querySelector(".ytp-menuitem-label")?.textContent) || collapse(el.textContent);
      const content = el.querySelector(".ytp-menuitem-content");
      const role = el.getAttribute("role");
      const checked = el.getAttribute("aria-checked");
      const id = `ytm:${depth}:${label}`;
      if (el.getAttribute("aria-haspopup") === "true") {
        return {
          id,
          label,
          value: collapse(content?.textContent),
          children: async () => {
            opts.simulateClick(el);
            const first = label;
            for (let i = 0; i < 20; i++) {
              await sleep(60);
              const items = ytPanelItems();
              if (items.length && !items.some((x) => collapse(x.querySelector(".ytp-menuitem-label")?.textContent) === first)) break;
            }
            await sleep(60);
            return ytPanelItems().map((x) => ytItemNode(x, depth + 1));
          },
          sideEffects: true
        };
      }
      if (role === "menuitemcheckbox") {
        return { id, label, value: checked === "true" ? "on" : "off", run: async () => { opts.simulateClick(el); await sleep(200); } };
      }
      return {
        id,
        label,
        on: checked === "true",
        value: collapse(content?.textContent),
        run: async () => {
          opts.simulateClick(el);
          await sleep(300);
          // A choice in a sub-panel: YouTube goes back to the main one.
          if (depth > 0) return "up";
        }
      };
    }

    async function ytMenuNodes() {
      if (!(await ytMenuOpen())) return [{ id: "x", label: "YouTube's settings button isn't there", run: null }];
      await ytBackToMain();
      return ytPanelItems().map((el) => ytItemNode(el, 0));
    }

    function closeYtMenu() {
      if (!s.openedYtMenu) return;
      s.openedYtMenu = false;
      if (shown(ytMenu())) {
        const button = player.querySelector(".ytp-settings-button");
        if (button) opts.simulateClick(button);
      }
    }

    // ---- The player's own buttons ----
    function playerButtons() {
      const els = deepQueryAll(
        player,
        "button, [role=button], [role=menuitem], [role=menuitemcheckbox], [role=checkbox], [role=switch], [role=slider], input[type=range]"
      ).filter((el) => !el.disabled && el.getClientRects().length && !el.closest?.(".ytp-settings-menu"));
      const seen = new Set();
      const nodes = [];
      for (const el of els) {
        const label = collapse(opts.labelOf(el)) || collapse(el.getAttribute("aria-label")) || "(icon)";
        const pressed = el.getAttribute("aria-pressed") ?? el.getAttribute("aria-checked");
        const isSlider = el.getAttribute("role") === "slider" || el.type === "range";
        const value = isSlider
          ? collapse(el.getAttribute("aria-valuetext")) || collapse(el.getAttribute("aria-valuenow") ?? el.value)
          : pressed === "true"
          ? "on"
          : pressed === "false"
          ? "off"
          : "";
        let key = label;
        for (let i = 2; seen.has(key); i++) key = `${label} ${i}`;
        seen.add(key);
        nodes.push({
          id: "btn:" + key,
          label: key,
          value,
          run: isSlider
            ? null
            : async () => {
                opts.simulateClick(el);
                await sleep(200);
              },
          nudge:
            el.type === "range"
              ? (dir) => {
                  const step = parseFloat(el.step) || (parseFloat(el.max) - parseFloat(el.min)) / 20 || 1;
                  el.value = String(parseFloat(el.value) + dir * step);
                  el.dispatchEvent(new Event("input", { bubbles: true }));
                  el.dispatchEvent(new Event("change", { bubbles: true }));
                }
              : null
        });
      }
      return nodes.length ? nodes : [{ id: "none", label: "No buttons in this player", run: null }];
    }

    // ---- Settings ----
    async function setRate(r) {
      if (youtube && (await yt("setRate", r)) !== null) return;
      media.playbackRate = r;
    }
    async function setVolume(v) {
      v = Math.max(0, Math.min(1, v));
      if (youtube && (await yt("setVolume", Math.round(v * 100))) !== null) return;
      media.volume = v;
      if (v > 0 && media.muted) media.muted = false;
    }
    async function setMuted(m) {
      if (youtube && (await yt("mute", m)) !== null) return;
      media.muted = m;
    }
    const volume = () => (youtube && s.yt && Number.isFinite(s.yt.volume) ? s.yt.volume / 100 : media.volume);
    const muted = () => (youtube && s.yt && typeof s.yt.muted === "boolean" ? s.yt.muted : media.muted);
    const rate = () => (youtube && s.yt && Number.isFinite(s.yt.rate) ? s.yt.rate : media.playbackRate);

    function captionNodes() {
      if (youtube && s.yt && s.yt.tracks && s.yt.tracks.length) {
        const cur = s.yt.track || "";
        return [
          { id: "cc:off", label: "Off", on: !cur, run: () => yt("setCaptions", null) },
          ...s.yt.tracks.map((t) => ({
            id: "cc:" + t.id,
            label: t.name,
            on: cur === t.id,
            run: () => yt("setCaptions", t.id)
          }))
        ];
      }
      const tracks = [...(media.textTracks || [])].filter((t) => t.kind === "subtitles" || t.kind === "captions");
      if (!tracks.length) return null;
      return [
        {
          id: "cc:off",
          label: "Off",
          on: tracks.every((t) => t.mode !== "showing"),
          run: () => tracks.forEach((t) => (t.mode = "disabled"))
        },
        ...tracks.map((t, i) => ({
          id: "cc:" + i,
          label: t.label || t.language || `Track ${i + 1}`,
          on: t.mode === "showing",
          run: () => tracks.forEach((x) => (x.mode = x === t ? "showing" : "disabled"))
        }))
      ];
    }

    function rootNodes() {
      const nodes = [];
      const y = youtube ? s.yt : null;
      nodes.push({
        id: "play",
        label: "Play / pause",
        value: media.paused ? "paused" : "playing",
        run: () => (media.paused ? media.play().catch(() => {}) : media.pause())
      });
      const rates = y && y.rates && y.rates.length ? y.rates : RATES;
      nodes.push({
        id: "speed",
        label: "Speed",
        value: fmtRate(rate()),
        children: () => {
          const r = rate();
          const list = rates.includes(r) ? rates : [...rates, r].sort((a, b) => a - b);
          return list.map((x) => ({ id: "rate:" + x, label: fmtRate(x), on: Math.abs(x - r) < 0.001, run: () => setRate(x) }));
        },
        nudge: (dir) => setRate(Math.max(0.0625, Math.min(16, Math.round((rate() + dir * 0.25) * 100) / 100)))
      });
      nodes.push({
        id: "volume",
        label: "Volume",
        value: `${Math.round(volume() * 100)}%${muted() ? " (muted)" : ""}`,
        children: () => {
          const cur = Math.round(volume() * 100);
          const list = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 5, 0];
          if (!list.includes(cur)) list.push(cur);
          list.sort((a, b) => b - a);
          return list.map((v) => ({ id: "vol:" + v, label: `${v}%`, on: v === cur, run: () => setVolume(v / 100) }));
        },
        nudge: (dir) => setVolume(Math.round(volume() * 100 + dir * 5) / 100)
      });
      nodes.push({ id: "mute", label: "Mute", value: muted() ? "on" : "off", run: () => setMuted(!muted()) });
      const cc = captionNodes();
      if (cc) {
        const on = cc.find((c) => c.on);
        nodes.push({ id: "captions", label: "Captions", value: on ? on.label : "off", children: () => captionNodes() || [] });
      } else if (youtube) {
        nodes.push({ id: "captions", label: "Captions", value: "none for this video", children: () => [] });
      }
      if (y && y.qualities && y.qualities.length) {
        const cur = y.quality;
        const curLabel = y.qualities.find((q) => q.id === cur)?.label || cur || "auto";
        nodes.push({
          id: "quality",
          label: "Quality",
          value: curLabel + (y.preferred && y.preferred !== "auto" ? "" : " (auto)"),
          children: () =>
            y.qualities.map((q) => ({ id: "q:" + q.id, label: q.label, on: q.id === (y.preferred && y.preferred !== "auto" ? y.preferred : "auto") || (q.id === "auto" && (!y.preferred || y.preferred === "auto")), run: () => yt("setQuality", q.id) }))
        });
      }
      if (y && y.audioTracks && y.audioTracks.length > 1) {
        nodes.push({
          id: "audio",
          label: "Audio track",
          value: y.audioTracks.find((t) => t.id === y.audioTrack)?.name || "",
          children: () => y.audioTracks.map((t) => ({ id: "a:" + t.id, label: t.name, on: t.id === y.audioTrack, run: () => yt("setAudio", t.id) }))
        });
      } else if (!youtube && media.audioTracks && media.audioTracks.length > 1) {
        const tracks = [...media.audioTracks];
        nodes.push({
          id: "audio",
          label: "Audio track",
          value: tracks.find((t) => t.enabled)?.label || "",
          children: () => tracks.map((t, i) => ({ id: "a:" + i, label: t.label || t.language || `Track ${i + 1}`, on: t.enabled, run: () => tracks.forEach((x) => (x.enabled = x === t)) }))
        });
      }
      nodes.push({ id: "loop", label: "Loop", value: media.loop ? "on" : "off", run: () => (media.loop = !media.loop) });
      nodes.push({
        id: "jump",
        label: "Jump to",
        value: `${fmtTime(media.currentTime)} / ${fmtTime(media.duration)}`,
        children: () => {
          const d = media.duration;
          const seek = (t) => () => {
            media.currentTime = Math.max(0, Number.isFinite(d) ? Math.min(d - 0.1, t) : t);
          };
          const list = [
            { id: "j:start", label: "The start", run: seek(0) },
            { id: "j:-30", label: "Back 30s", run: () => seek(media.currentTime - 30)() },
            { id: "j:-10", label: "Back 10s", run: () => seek(media.currentTime - 10)() },
            { id: "j:+10", label: "Forward 10s", run: () => seek(media.currentTime + 10)() },
            { id: "j:+30", label: "Forward 30s", run: () => seek(media.currentTime + 30)() }
          ];
          if (Number.isFinite(d)) {
            for (let p = 10; p <= 90; p += 10) list.push({ id: "j:" + p, label: `${p}% (${fmtTime((d * p) / 100)})`, run: seek((d * p) / 100) });
          }
          return list;
        },
        nudge: (dir) => {
          media.currentTime = Math.max(0, media.currentTime + dir * 5);
        }
      });
      if (media.tagName === "VIDEO" && document.pictureInPictureEnabled) {
        nodes.push({
          id: "pip",
          label: "Picture-in-picture",
          value: document.pictureInPictureElement === media ? "on" : "off",
          run: async () => {
            try {
              if (document.pictureInPictureElement) await document.exitPictureInPicture();
              else await media.requestPictureInPicture();
            } catch (e) {
              noteText("Picture-in-picture: " + (e.message || e));
            }
          }
        });
      }
      if (media.tagName === "VIDEO") {
        nodes.push({
          id: "fullscreen",
          label: "Fullscreen",
          value: document.fullscreenElement ? "on" : "off",
          run: async () => {
            const ytButton = youtube && player.querySelector(".ytp-fullscreen-button");
            try {
              if (ytButton) opts.simulateClick(ytButton);
              else if (document.fullscreenElement) await document.exitFullscreen();
              else await (player.requestFullscreen ? player : media).requestFullscreen();
            } catch (e) {
              noteText("Fullscreen: " + (e.message || e));
            }
          }
        });
      }
      nodes.push({ id: "buttons", label: "Player buttons", children: () => playerButtons() });
      if (youtube) nodes.push({ id: "ytmenu", label: "YouTube settings menu", children: () => ytMenuNodes(), sideEffects: true });
      const byId = new Map(nodes.map((n) => [n.id, n]));
      return s.order.filter((id) => id !== s.cut && byId.has(id)).map((id) => byId.get(id));
    }

    // ---- Columns ----
    // Choices that can be moved: under the first column's entries, not
    // YouTube's own menu (it's its own order).
    const movable = (node) => !!node && !node.sideEffects && !String(node.id).startsWith("ytm");

    async function childrenOf(node) {
      let kids;
      try {
        kids = (await node.children()) || [];
      } catch {
        return [];
      }
      if (!movable(node)) return kids;
      const saved = s.choiceOrder[node.id];
      if (saved) {
        const byId = new Map(kids.map((k) => [k.id, k]));
        kids = mergeOrder(saved, kids.map((k) => k.id)).map((id) => byId.get(id));
      }
      if (s.cutChoice && s.cutChoice.parent === node.id) kids = kids.filter((k) => k.id !== s.cutChoice.node.id);
      return kids;
    }

    function curLevel() {
      return s.stack[s.stack.length - 1];
    }
    function curNode() {
      const lv = curLevel();
      return lv ? lv.nodes[lv.cursor] : null;
    }

    function rowEl(node, selected) {
      const row = document.createElement("div");
      row.className = "row" + (selected ? " sel" : "") + (node.children ? " menu" : "");
      const mark = document.createElement("span");
      mark.className = "mark";
      mark.textContent = node.on ? "●" : "";
      const l = document.createElement("span");
      l.className = "l";
      const q = (s.search ? s.search.query : s.hl || "").toLowerCase();
      const at = q ? node.label.toLowerCase().indexOf(q) : -1;
      if (at >= 0) {
        const m = document.createElement("mark");
        m.textContent = node.label.slice(at, at + q.length);
        l.append(node.label.slice(0, at), m, node.label.slice(at + q.length));
      } else l.textContent = node.label;
      row.append(mark, l);
      if (node.value) {
        const v = document.createElement("span");
        v.className = "v";
        v.textContent = node.value;
        row.append(v);
      }
      return row;
    }

    function rowsThatFit() {
      return Math.max(3, Math.floor((cols.clientHeight || 260) / 19.5) - 1);
    }

    function columnEl(cls, level, cursor) {
      const col = document.createElement("div");
      col.className = "col " + cls;
      if (!level || !level.nodes) return col;
      if (!level.nodes.length) {
        const e = document.createElement("div");
        e.className = "empty";
        e.textContent = level.loading ? "…" : "empty";
        col.append(e);
        return col;
      }
      const rowsFit = rowsThatFit();
      const start = Math.max(0, Math.min(cursor - Math.floor(rowsFit / 2), level.nodes.length - rowsFit));
      level.nodes.slice(start, start + rowsFit).forEach((n, i) => col.append(rowEl(n, start + i === cursor)));
      return col;
    }

    function paint() {
      if (s.closed) return;
      const label = collapse(document.title).slice(0, 60);
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = media.tagName === "AUDIO" ? "audio" : "video";
      const path = document.createElement("span");
      path.className = "path";
      path.textContent = "  " + s.stack.map((l) => l.title).join(" ▸ ") + (label ? `  — ${label}` : "");
      head.replaceChildren(title, path);
      const lv = curLevel();
      const parent = s.stack[s.stack.length - 2];
      const node = curNode();
      let previewLevel = null;
      if (node && node.children) {
        previewLevel = s.preview && s.preview.node.id === node.id ? { nodes: s.preview.nodes } : { nodes: [], loading: true };
      }
      cols.replaceChildren(
        columnEl("parent", parent, parent ? parent.cursor : 0),
        columnEl("cur", lv, lv ? lv.cursor : 0),
        columnEl("preview", previewLevel, previewLevel ? Math.max(0, previewLevel.nodes.findIndex((n) => n.on)) : 0)
      );
      foot.replaceChildren();
      if (s.note) {
        const n = document.createElement("span");
        n.className = "note";
        n.textContent = s.note + "  ";
        foot.append(n);
      }
      if (s.search) foot.append(`/${s.search.query}▏  ${s.search.entries ? "" : "(reading the choices…) "}Enter keeps it · Esc goes back`);
      else
        foot.append(
          (s.cut || s.cutChoice ? `holding "${s.cut || s.cutChoice.node.label}": p puts it below, P above · ` : "") +
            "j/k move · Ctrl+d/u half · l open/apply · h back · / search, n/N · +/- nudge · Space play · m mute · dd/p move · q close"
        );
    }

    function noteText(t) {
      s.note = t;
      paint();
    }

    // Preview the highlighted node's children — not for ones whose
    // children cost something (opening YouTube's menu).
    let previewToken = 0;
    async function loadPreview() {
      const node = curNode();
      s.preview = null;
      if (!node || !node.children) return paint();
      if (node.sideEffects) {
        s.preview = { node, nodes: [{ id: "-", label: "l to open" }] };
        return paint();
      }
      const token = ++previewToken;
      paint();
      const nodes = await childrenOf(node);
      if (token !== previewToken || s.closed) return;
      s.preview = { node, nodes };
      paint();
    }

    function place() {
      const w = Math.min(760, innerWidth - 32);
      const h = Math.min(320, innerHeight - 32);
      const r = media.getBoundingClientRect();
      let left = (innerWidth - w) / 2;
      let top = innerHeight - h - 24;
      if (r.width >= w && r.height >= h + 40 && r.top >= 0 && r.bottom <= innerHeight) {
        left = r.left + (r.width - w) / 2;
        top = r.bottom - h - 56;
      }
      Object.assign(panel.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
    }

    // Rebuild every level from the root, keeping the path and cursors by id.
    async function refresh() {
      if (youtube) s.yt = await yt("state");
      if (s.closed) return;
      const path = s.stack.map((l) => ({ id: l.id, cursorId: l.nodes[l.cursor]?.id, cursor: l.cursor, nodes: l.nodes }));
      const levels = [{ id: "root", title: "settings", nodes: rootNodes(), cursor: 0 }];
      for (let i = 0; i < path.length; i++) {
        const lv = levels[i];
        const at = lv.nodes.findIndex((n) => n.id === path[i].cursorId);
        lv.cursor = at >= 0 ? at : Math.min(path[i].cursor, Math.max(0, lv.nodes.length - 1));
        const next = path[i + 1];
        if (!next) break;
        const node = lv.nodes.find((n) => n.id === next.id);
        if (!node || !node.children) break;
        // Opening YouTube's menu again would click things: keep what we have.
        const nodes = node.sideEffects ? next.nodes : await childrenOf(node);
        levels.push({ id: node.id, title: node.label, nodes, cursor: 0 });
      }
      s.stack = levels;
      await loadPreview();
    }

    async function enter() {
      const node = curNode();
      if (!node) return;
      if (node.children) {
        noteText("");
        const nodes = await childrenOf(node);
        if (s.closed) return;
        const on = nodes.findIndex((n) => n.on);
        s.stack.push({ id: node.id, title: node.label, nodes, cursor: Math.max(0, on) });
        return loadPreview();
      }
      return run(node);
    }

    async function run(node) {
      if (!node.run) return noteText(node.value ? `${node.label}: ${node.value}` : "Nothing to do there");
      if (s.busy) return;
      s.busy = true;
      try {
        const result = await node.run();
        s.note = `${node.label} ✓`;
        if (result === "up") {
          // YouTube went back to its main panel by itself: so do we.
          s.stack.pop();
          const top = curLevel();
          if (top && top.id === "ytmenu") top.nodes = await ytMenuNodes();
        } else if (curLevel()?.id === "ytmenu") {
          curLevel().nodes = ytPanelItems().map((el) => ytItemNode(el, 0));
        }
        await sleep(60);
        await refresh();
      } finally {
        s.busy = false;
      }
    }

    async function back() {
      if (s.stack.length <= 1) return;
      const left = s.stack.pop();
      if (left.id.startsWith("ytm:")) await ytBackToMain();
      if (left.id === "ytmenu") closeYtMenu();
      loadPreview();
    }

    function moveTo(i) {
      const lv = curLevel();
      if (!lv || !lv.nodes.length) return;
      lv.cursor = Math.max(0, Math.min(lv.nodes.length - 1, i));
      loadPreview();
    }

    async function nudge(dir) {
      let node = curNode();
      // In a choice list: nudge the setting it belongs to.
      if (!node?.nudge && s.stack.length > 1) {
        const parent = s.stack[s.stack.length - 2];
        node = parent.nodes[parent.cursor];
      }
      if (!node || !node.nudge) return noteText("+/- works on speed, volume and jump");
      await node.nudge(dir);
      await sleep(60);
      await refresh();
    }

    // / : search every entry and the choices under them ("eng" → Captions ▸
    // English), the cursor jumping to the first match as you type, the
    // matched text in yellow; n / N go on to the next / previous match.
    // YouTube's own menu isn't searched (opening it clicks things).
    async function buildIndex() {
      const entries = [];
      const roots = s.stack[0].nodes;
      for (let i = 0; i < roots.length; i++) {
        const node = roots[i];
        entries.push({ path: [i], node });
        if (!node.children || node.sideEffects) continue;
        const kids = await childrenOf(node);
        kids.forEach((kid, j) => entries.push({ path: [i, j], node: kid, parent: node, kids }));
      }
      return entries;
    }

    const isMatch = (entry, q) => !!q && entry.node.label.toLowerCase().includes(q.toLowerCase());

    function goTo(entry) {
      const root = s.stack[0];
      root.cursor = entry.path[0];
      s.stack = [root];
      if (entry.path.length > 1) s.stack.push({ id: entry.parent.id, title: entry.parent.label, nodes: entry.kids, cursor: entry.path[1] });
      loadPreview();
    }

    // Where the cursor is, as an index into the entries (for n / N).
    function hereInIndex(entries) {
      const path = s.stack.map((l) => l.cursor).slice(0, 2);
      const at = entries.findIndex((e) => e.path.length === path.length && e.path.every((x, i) => x === path[i]));
      return at >= 0 ? at : entries.findIndex((e) => e.path[0] === path[0]);
    }

    function searchStep() {
      const q = s.search.query;
      if (!q || !s.search.entries) return paint();
      const hit = s.search.entries.find((e) => isMatch(e, q));
      if (hit) {
        s.note = "";
        goTo(hit);
      } else {
        s.note = "No match";
        paint();
      }
    }

    async function startSearch() {
      s.search = { query: "", entries: null, saved: s.stack.map((l) => ({ ...l })) };
      paint();
      const entries = await buildIndex();
      if (!s.search) return;
      s.search.entries = entries;
      searchStep();
    }

    function handleSearchKey(event) {
      const k = event.key;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return;
      if (k === "Escape") {
        s.stack = s.search.saved;
        s.search = null;
        s.hl = "";
        s.note = "";
        return loadPreview();
      }
      if (k === "Enter") {
        s.hl = s.search.query;
        s.lastEntries = s.search.entries;
        s.search = null;
        return paint();
      }
      if (k === "Backspace") s.search.query = s.search.query.slice(0, -1);
      else if (event.ctrlKey && k === "u") s.search.query = "";
      else if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) s.search.query += k;
      else return;
      if (!s.search.query) {
        s.stack = s.search.saved.map((l) => ({ ...l }));
        return loadPreview();
      }
      searchStep();
    }

    async function searchAgain(step) {
      if (!s.hl) return noteText("/ searches first");
      const entries = await buildIndex();
      const hits = entries.map((e, i) => (isMatch(e, s.hl) ? i : -1)).filter((i) => i >= 0);
      if (!hits.length) return noteText("No match");
      const here = hereInIndex(entries);
      const next = step > 0 ? hits.find((i) => i > here) ?? hits[0] : [...hits].reverse().find((i) => i < here) ?? hits[hits.length - 1];
      goTo(entries[next]);
    }

    function saveOrder() {
      chrome.storage.local
        .get(ORDER_KEY)
        .then((result) => {
          const all = result[ORDER_KEY] && typeof result[ORDER_KEY] === "object" ? result[ORDER_KEY] : {};
          all[host_] = s.order;
          return chrome.storage.local.set({ [ORDER_KEY]: all });
        })
        .catch(() => {});
    }

    function saveChoiceOrder() {
      chrome.storage.local
        .get(CHOICE_ORDER_KEY)
        .then((result) => {
          const all = result[CHOICE_ORDER_KEY] && typeof result[CHOICE_ORDER_KEY] === "object" ? result[CHOICE_ORDER_KEY] : {};
          all[host_] = s.choiceOrder;
          return chrome.storage.local.set({ [CHOICE_ORDER_KEY]: all });
        })
        .catch(() => {});
    }

    // dd / p in a list of choices (quality's: Auto first, say).
    function parentEntry() {
      const parent = s.stack[s.stack.length - 2];
      return parent ? parent.nodes[parent.cursor] : null;
    }

    function cutChoice() {
      const lv = curLevel();
      const node = curNode();
      if (!node) return;
      if (s.stack.length > 2 || !movable(parentEntry())) return noteText("YouTube's own menu keeps its order — dd works in the first two columns");
      s.cutChoice = { parent: lv.id, node };
      lv.nodes = lv.nodes.filter((n) => n !== node);
      lv.cursor = Math.max(0, Math.min(lv.cursor, lv.nodes.length - 1));
      noteText(`Took out ${node.label}`);
      loadPreview();
    }

    function putChoice(above) {
      const lv = curLevel();
      const held = s.cutChoice;
      if (s.stack.length !== 2 || lv.id !== held.parent) {
        const from = s.stack[0].nodes.find((n) => n.id === held.parent);
        return noteText(`p puts "${held.node.label}" back among ${from ? from.label : "its own list"}'s choices`);
      }
      s.cutChoice = null;
      const at = lv.nodes.length ? lv.cursor + (above ? 0 : 1) : 0;
      lv.nodes.splice(at, 0, held.node);
      lv.cursor = at;
      s.choiceOrder[held.parent] = lv.nodes.map((n) => n.id);
      saveChoiceOrder();
      noteText("Moved — saved for " + host_);
      loadPreview();
    }

    function cutEntry() {
      if (s.cut || s.cutChoice) return noteText(`Put "${s.cut || s.cutChoice.node.label}" down first (p / P)`);
      if (s.stack.length > 1) return cutChoice();
      const node = curNode();
      if (!node) return;
      s.cut = node.id;
      const lv = curLevel();
      lv.nodes = rootNodes();
      lv.cursor = Math.min(lv.cursor, lv.nodes.length - 1);
      noteText(`Took out ${node.label}`);
      loadPreview();
    }

    function putEntry(above) {
      if (s.cutChoice) return putChoice(above);
      if (!s.cut) return noteText("Nothing taken out — dd takes one out");
      if (s.stack.length > 1) return noteText("p puts it back in the first column — h back to it");
      const id = s.cut;
      s.cut = null;
      const lv = curLevel();
      const here = curNode();
      s.order = s.order.filter((x) => x !== id);
      const at = here ? s.order.indexOf(here.id) + (above ? 0 : 1) : s.order.length;
      s.order.splice(at, 0, id);
      saveOrder();
      lv.nodes = rootNodes();
      lv.cursor = Math.max(0, lv.nodes.findIndex((n) => n.id === id));
      noteText("Moved — saved for " + host_);
      loadPreview();
    }

    function handleKey(event) {
      event.preventDefault();
      event.stopPropagation();
      if (s.closed) return;
      if (s.search) return handleSearchKey(event);
      const k = event.key;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return;
      if (s.pendingG) {
        s.pendingG = false;
        if (plain && k === "g") return moveTo(0);
      }
      if (s.pendingD) {
        s.pendingD = false;
        if (plain && k === "d") return cutEntry();
      }
      const lv = curLevel();
      if (plain && k === "d") {
        s.pendingD = true;
        return;
      }
      if (plain && k === "p") return putEntry(false);
      if (plain && k === "P") return putEntry(true);
      if (plain && k === "/") return startSearch();
      if (plain && (k === "n" || k === "N")) return searchAgain(k === "n" ? 1 : -1);
      if (event.ctrlKey && (k === "d" || k === "u")) {
        const half = Math.max(1, Math.floor(rowsThatFit() / 2));
        return moveTo(lv.cursor + (k === "d" ? half : -half));
      }
      if (k === "Escape" || (plain && k === "q")) return close();
      if (k === "ArrowDown" || (plain && k === "j") || (event.ctrlKey && k === "n")) return moveTo(lv.cursor + 1);
      if (k === "ArrowUp" || (plain && k === "k") || (event.ctrlKey && k === "p")) return moveTo(lv.cursor - 1);
      if (k === "Home") return moveTo(0);
      if (k === "End" || (plain && k === "G")) return moveTo(lv.nodes.length - 1);
      if (plain && k === "g") {
        s.pendingG = true;
        return;
      }
      if (k === "Enter" || k === "ArrowRight" || (plain && k === "l")) return enter();
      if (k === "ArrowLeft" || k === "Backspace" || (plain && k === "h")) return back();
      if (plain && (k === "+" || k === "=")) return nudge(1);
      if (plain && (k === "-" || k === "_")) return nudge(-1);
      if (plain && k === " ") return run(rootNodes().find((n) => n.id === "play"));
      if (plain && k === "m") return run(rootNodes().find((n) => n.id === "mute"));
    }

    function close() {
      if (s.closed) return;
      s.closed = true;
      clearInterval(s.ticker);
      closeYtMenu();
      host.remove();
      window.removeEventListener("resize", place);
      opts.onClose();
    }

    place();
    window.addEventListener("resize", place);
    s.stack = [{ id: "root", title: "settings", nodes: rootNodes(), cursor: 0 }];
    paint();
    Promise.resolve(chrome.storage.local.get([ORDER_KEY, CHOICE_ORDER_KEY]))
      .catch(() => ({}))
      .then((result) => {
        const all = result && result[ORDER_KEY];
        if (all && typeof all === "object" && Array.isArray(all[host_])) s.order = mergeOrder(all[host_]);
        const choices = result && result[CHOICE_ORDER_KEY];
        const mine = choices && typeof choices === "object" ? choices[host_] : null;
        if (mine && typeof mine === "object") {
          for (const [id, list] of Object.entries(mine)) if (Array.isArray(list)) s.choiceOrder[id] = list.filter((x) => typeof x === "string");
        }
      })
      .finally(() => refresh());
    // The time and play state move on their own.
    s.ticker = setInterval(() => {
      if (s.busy || s.closed || !media.isConnected) return;
      const root = s.stack[0];
      const fresh = rootNodes();
      root.nodes = root.nodes.map((n) => fresh.find((f) => f.id === n.id) || n);
      paint();
    }, 1000);

    return {
      handleKey,
      close,
      isOpen: () => !s.closed,
      // For tests.
      get columns() {
        return s.stack.map((l) => ({ id: l.id, cursor: l.cursor, labels: l.nodes.map((n) => `${n.on ? "● " : ""}${n.label}${n.value ? " = " + n.value : ""}`) }));
      },
      get marked() {
        return [...cols.querySelectorAll("mark")].map((m) => m.textContent);
      },
      get previewText() {
        return cols.lastChild ? cols.lastChild.textContent : "";
      },
      get note() {
        return s.note;
      },
      refresh
    };
  }

  // Run in the page's own world (background.js's vimscope:yt_player) —
  // must be self-contained. The player is the element media-menu marked.
  function ytPlayerOp(op, arg) {
    const p = document.querySelector("[data-vimscope-player]") || document.getElementById("movie_player");
    if (!p || typeof p.getPlaybackRate !== "function") return null;
    const safe = (f, d = null) => {
      try {
        const v = f();
        return v === undefined ? d : v;
      } catch {
        return d;
      }
    };
    const trackId = (t) => (t.vss_id || t.vssId || "") + "|" + (t.languageCode || "");
    const captionTracks = () => {
      let list = safe(() => p.getOption("captions", "tracklist", { includeAsr: true }), []) || [];
      if (!list.length) {
        const raw = safe(() => p.getPlayerResponse().captions.playerCaptionsTracklistRenderer.captionTracks, []) || [];
        list = raw.map((t) => ({
          languageCode: t.languageCode,
          vss_id: t.vssId,
          kind: t.kind,
          displayName: (t.name && (t.name.simpleText || (t.name.runs || []).map((r) => r.text).join(""))) || t.languageCode
        }));
      }
      return list;
    };
    const audioName = (t) =>
      safe(() => t.getLanguageInfo().getName()) || safe(() => t.toString()) || String(safe(() => t.id, "track"));
    switch (op) {
      case "state": {
        const cur = safe(() => p.getOption("captions", "track"), {}) || {};
        const qualityData = safe(() => p.getAvailableQualityData(), []) || [];
        let qualities = qualityData.length
          ? qualityData.map((q) => ({ id: q.quality, label: q.qualityLabel || q.quality }))
          : (safe(() => p.getAvailableQualityLevels(), []) || []).map((q) => ({ id: q, label: q }));
        if (qualities.length && !qualities.some((q) => q.id === "auto")) qualities.push({ id: "auto", label: "Auto" });
        qualities = qualities.map((q) => (q.id === "auto" ? { id: "auto", label: "Auto" } : q));
        const audio = safe(() => p.getAvailableAudioTracks(), []) || [];
        const curAudio = safe(() => p.getAudioTrack());
        return {
          rate: safe(() => p.getPlaybackRate()),
          rates: safe(() => p.getAvailablePlaybackRates(), []),
          volume: safe(() => p.getVolume()),
          muted: safe(() => p.isMuted()),
          quality: safe(() => p.getPlaybackQuality()),
          preferred: safe(() => p.getPreferredQuality?.()) || safe(() => p.getPlaybackQualityLabel?.()) || "",
          qualities,
          tracks: captionTracks().map((t) => ({ id: trackId(t), name: t.displayName || t.languageName || t.languageCode })),
          track: cur && cur.languageCode ? trackId(cur) : "",
          audioTracks: audio.map((t) => ({ id: String(safe(() => t.id, audioName(t))), name: audioName(t) })),
          audioTrack: curAudio ? String(safe(() => curAudio.id, audioName(curAudio))) : ""
        };
      }
      case "setRate":
        p.setPlaybackRate(arg);
        return true;
      case "setVolume":
        p.setVolume(arg);
        if (arg > 0 && safe(() => p.isMuted())) p.unMute();
        return true;
      case "mute":
        if (arg) p.mute();
        else p.unMute();
        return true;
      case "setQuality":
        safe(() => p.setPlaybackQualityRange(arg, arg));
        safe(() => p.setPlaybackQuality(arg));
        return true;
      case "setCaptions": {
        if (!arg) {
          if (safe(() => p.isSubtitlesOn?.())) safe(() => p.toggleSubtitles());
          safe(() => p.setOption("captions", "track", {}));
          safe(() => p.unloadModule("captions"));
          return true;
        }
        safe(() => p.loadModule("captions"));
        const t = captionTracks().find((x) => trackId(x) === arg);
        if (!t) return false;
        safe(() => p.setOption("captions", "track", t));
        if (safe(() => p.isSubtitlesOn?.()) === false) safe(() => p.toggleSubtitles());
        return true;
      }
      case "setAudio": {
        const t = (safe(() => p.getAvailableAudioTracks(), []) || []).find((x) => String(safe(() => x.id, audioName(x))) === arg);
        if (!t) return false;
        p.setAudioTrack(t);
        return true;
      }
      default:
        return null;
    }
  }

  globalThis.VimscopeMediaMenu = { open, pickMedia, ytPlayerOp, mergeOrder, DEFAULT_ORDER, ORDER_KEY, CHOICE_ORDER_KEY };
})();
