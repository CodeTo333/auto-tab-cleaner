(function () {
  // Custom commands — named step lists the user defines on the keybindings
  // page ("fresh" = `close-others; new-tab 2`), run from a key binding on
  // the page or from the : command line (page, tabs mode, bookmarks mode).
  // Each step is one of the built-in actions in STEPS below; a command is
  // just a list of their names and arguments — data, never code, so
  // everything a command can do is in this package (Chrome Web Store's MV3
  // rules forbid running code the user types in). background.js runs the
  // steps (runCustomCommand()); this file is the shared catalog, parser and
  // the : line's completion dropdown. Loaded as a content script, a plain
  // <script> on extension pages, and via importScripts() in the service
  // worker — hence the guard, and no DOM use at load time.
  if (globalThis.VimscopeCustomCommands) return;

  // [{ name, steps, key }] — steps is the text as typed (`close-others;
  // new-tab 2`), key a page-navigation-style binding ("g f", "Ctrl+Y") or
  // "" for none.
  const STORAGE_KEY = "vimscopeCustomCommands";

  // args: what the step takes, for the reference list and completion
  // ("n" = a whole number, "url", "ms", or a fixed word list). Every
  // argument is optional unless marked required.
  const STEPS = [
    { group: "Open", name: "new-tab", args: "[n] [url]", help: "Open n new tabs (default 1) right of this one — blank, or the url" },
    { group: "Open", name: "go", args: "<url>", help: "Load url (or search for the words) in this tab" },
    { group: "Open", name: "goto", args: "<url>", help: "Open url in a new tab next to this one (goto youtube.com)" },
    { group: "Open", name: "duplicate", args: "[n]", help: "Duplicate this tab n times" },
    { group: "Open", name: "restore", args: "[n]", help: "Reopen the n most recently closed tabs (like Ctrl+Shift+T)" },
    { group: "Open", name: "new-window", args: "[url]", help: "Open a new window (blank, or the url)" },
    { group: "Close", name: "close-tab", args: "[n]", help: "Close this tab, plus n − 1 more to its right" },
    { group: "Close", name: "close-left", args: "[n]", help: "Close n tabs to the left of this one (all, without n)" },
    { group: "Close", name: "close-right", args: "[n]", help: "Close n tabs to the right of this one (all, without n)" },
    { group: "Close", name: "close-others", args: "", help: "Close every other tab in this window (pinned ones too)" },
    { group: "Close", name: "close-all", args: "", help: "Close every tab in this window, leaving one new tab" },
    { group: "Close", name: "close-duplicates", args: "", help: "Close tabs whose URL another tab in this window already has" },
    { group: "Close", name: "close-window", args: "", help: "Close this window" },
    { group: "Tabs", name: "tab", args: "<n>", help: "Go to the nth tab (1 is the first; −1 the last)" },
    { group: "Tabs", name: "next-tab", args: "[n]", help: "Go n tabs right (wraps around)" },
    { group: "Tabs", name: "prev-tab", args: "[n]", help: "Go n tabs left (wraps around)" },
    { group: "Tabs", name: "move-left", args: "[n]", help: "Move this tab n places left" },
    { group: "Tabs", name: "move-right", args: "[n]", help: "Move this tab n places right" },
    { group: "Tabs", name: "move-first", args: "", help: "Move this tab to the start (after any pinned tabs)" },
    { group: "Tabs", name: "move-last", args: "", help: "Move this tab to the end" },
    { group: "Tabs", name: "move-to-new-window", args: "", help: "Move this tab into a new window of its own" },
    { group: "Tabs", name: "merge-windows", args: "", help: "Move every other window's tabs into this window" },
    { group: "Tabs", name: "sort-tabs", args: "[url|title]", help: "Sort this window's unpinned tabs by URL (default) or title" },
    { group: "Reload & load", name: "reload", args: "[tabs]", help: "Reload this tab — or tabs by number (reload 2 5 7-9), or in tabs mode the selected tabs" },
    { group: "Reload & load", name: "hard-reload", args: "[tabs]", help: "Reload skipping the cache, like Ctrl+Shift+R — this tab, tabs by number, or tabs mode's selection" },
    { group: "Reload & load", name: "load", args: "[tabs]", help: "Fully load asleep (discarded) and cached-placeholder tabs — this tab, tabs by number, or tabs mode's selection" },
    { group: "Reload & load", name: "reload-all", args: "[everywhere]", help: "Reload every tab in this window (everywhere: in every window) — asks first" },
    { group: "Reload & load", name: "hard-reload-all", args: "[everywhere]", help: "Reload every tab skipping the cache, like Ctrl+Shift+R, in this window (everywhere: every window) — asks first" },
    { group: "Reload & load", name: "load-all", args: "[everywhere]", help: "Fully load every asleep or cached-placeholder tab in this window (everywhere: every window) — asks first" },
    { group: "Tabs", name: "pin", args: "", help: "Pin this tab" },
    { group: "Tabs", name: "unpin", args: "", help: "Unpin this tab" },
    { group: "Tabs", name: "toggle-pin", args: "", help: "Pin or unpin this tab" },
    { group: "Tabs", name: "mute", args: "", help: "Mute this tab" },
    { group: "Tabs", name: "unmute", args: "", help: "Unmute this tab" },
    { group: "Tabs", name: "mute-all", args: "", help: "Mute every tab in this window" },
    { group: "Tabs", name: "unmute-all", args: "", help: "Unmute every tab in this window" },
    { group: "Tabs", name: "play-pause", args: "", help: "Play or pause the video/audio in this tab" },
    { group: "Tabs", name: "pause-media", args: "", help: "Pause the video/audio in this tab" },
    { group: "Tabs", name: "pause-other-media", args: "", help: "Pause what's playing in every other tab, or resume them if nothing is" },
    { group: "Reload & load", name: "autoload", args: "[pause|resume|toggle|status]", help: "Pause or resume the slow loader for Cached tabs (options page) for this browser session; no argument toggles it" },
    { group: "Tabs", name: "unload-others", args: "", help: "Unload (discard) every other tab in this window to free memory" },
    { group: "Bookmarks", name: "bookmark-window", args: "", help: "Bookmark every tab in this window (like tabs mode's b)" },
    { group: "Bookmarks", name: "bookmark-all-windows", args: "", help: "Bookmark every tab in every window (like Ctrl+B)" },
    { group: "Bookmarks", name: "save-and-restart", args: "", help: "Bookmark this window's tabs, close it, open a fresh one (like ZZ)" },
    { group: "Bookmarks", name: "save-and-close", args: "", help: "Bookmark this window's tabs, then close it (like ZX)" },
    { group: "Settings", name: "config", args: "[config]", help: "Switch to another config (a whole set of settings and keys): kotus-defaults, vimscope-defaults, my-config, or one of your own (Options → Configs). No name: says which one is in use" },
    { group: "Settings", name: "settings", args: "", help: "Open Vimscope's settings page (or go to it, if it's open) — g o on a page" },
    { group: "Settings", name: "supporter", args: "[key|remove]", help: "Add your Ko-fi supporter key (supporter VS1.…), which hides the donate buttons; remove takes it off; nothing says which key is in use" },
    { group: "Settings", name: "set", args: "<setting> [value]", help: "Change a vimscope setting: on / off / toggle, one of its choices, a number or a colour (set escape-always-leaves on, set marks-line-numbers relative); no value flips it or steps to its next choice" },
    { group: "Page", name: "send-site-key", args: "<keys>", help: "Send keys to the page itself, as if typed there: <Esc>, <Enter>, <Tab>, <C-a> (Ctrl+A), <S-Tab>, or a letter, Shift+N… — several in a row too" },
    { group: "Page", name: "press-key", args: "<keys>", help: "Send keys to the page itself, as if typed there — a site's own shortcut vimscope has taken (press-key c: YouTube's captions). Shift+N, Ctrl+ArrowLeft, Space, Enter… several in a row too" },
    { group: "Other", name: "wait", args: "<ms>", help: "Pause before the next step (up to 10000 ms)" }
  ];
  const STEP_BY_NAME = new Map(STEPS.map((s) => [s.name, s]));
  const NAME_RE = /^[a-z][a-z0-9_-]*$/i;
  // How deep a command may call other custom commands (a step can name one).
  const MAX_DEPTH = 5;

  // One step's arguments, checked against its spec → { args } or { error }.
  function checkArgs(step, words) {
    const name = step.name;
    const isInt = (w) => /^-?\d+$/.test(w);
    const n = (w, min) => {
      if (!isInt(w)) return null;
      const v = parseInt(w, 10);
      return v >= min ? v : null;
    };
    switch (step.args) {
      case "":
        return words.length ? { error: `${name} takes no arguments` } : { args: [] };
      case "[n]": {
        if (words.length > 1) return { error: `${name} takes at most one number` };
        if (!words.length) return { args: [] };
        const v = n(words[0], 1);
        return v == null ? { error: `${name}: "${words[0]}" isn't a number of 1 or more` } : { args: [Math.min(v, 100)] };
      }
      case "<n>": {
        if (words.length !== 1 || !isInt(words[0]) || words[0] === "0") return { error: `${name} needs a tab number (1, 2, … or −1 for the last)` };
        return { args: [parseInt(words[0], 10)] };
      }
      case "[n] [url]": {
        let count = 1;
        let rest = words;
        if (rest.length && isInt(rest[0])) {
          const v = n(rest[0], 1);
          if (v == null) return { error: `${name}: "${rest[0]}" isn't a number of 1 or more` };
          count = Math.min(v, 100);
          rest = rest.slice(1);
        }
        return { args: [count, rest.join(" ")] };
      }
      case "<url>":
        return words.length ? { args: [words.join(" ")] } : { error: `${name} needs a URL or search words` };
      case "[url]":
        return { args: [words.join(" ")] };
      case "[url|title]":
        if (words.length > 1 || (words.length && !["url", "title"].includes(words[0]))) return { error: `${name} takes "url" or "title"` };
        return { args: [words[0] || "url"] };
      case "[key|remove]":
        if (words.length > 1) return { error: "supporter takes one key (VS1.…) or remove" };
        return { args: [words[0] || ""] };
      case "[config]":
        // A config's name, as Tab offers it (any case; spaces or dashes).
        return { args: [words.join(" ")] };
      case "<setting> [value]": {
        const VS = globalThis.VimscopeSettings;
        if (!words.length) return { error: `${name} needs a setting (set escape-always-leaves on)` };
        const value = words.slice(1).join(" ");
        if (VS) {
          const setting = VS.findSetting(words[0]);
          if (!setting) return { error: `${name}: no setting "${words[0]}"` };
          const check = VS.valueFor(setting, value, setting.def);
          if (check.error) return { error: `${name}: ${check.error}` };
        }
        return { args: [words[0], value] };
      }
      case "<keys>": {
        if (!words.length) return { error: `${name} needs a key (${name} c, or ${name} <Esc>)` };
        const keys = [];
        for (const w of words) {
          const key = parseKey(w);
          if (!key) return { error: `${name}: "${w}" isn't a key (a letter, Space, Enter, ArrowLeft, F5, Shift+N, …)` };
          keys.push(key);
        }
        return { args: [keys.slice(0, 20)] };
      }
      // Tab numbers in this window, as tab <n> counts them: 3, -1 (the
      // last), 2-5 (a range).
      case "[tabs]": {
        const out = [];
        for (const w of words) {
          const range = /^(\d+)-(\d+)$/.exec(w);
          if (range) {
            const [lo, hi] = [parseInt(range[1], 10), parseInt(range[2], 10)].sort((x, y) => x - y);
            if (lo < 1) return { error: `${name}: tab numbers start at 1` };
            for (let i = lo; i <= Math.min(hi, lo + 500); i++) out.push(i);
          } else if (isInt(w) && w !== "0" && w !== "-0") out.push(parseInt(w, 10));
          else return { error: `${name}: "${w}" isn't a tab number (3, -1 for the last, or a range like 2-5)` };
        }
        return { args: [out] };
      }
      case "[pause|resume|toggle|status]": {
        const what = (words[0] || "toggle").toLowerCase();
        if (words.length > 1 || !["pause", "resume", "toggle", "status"].includes(what)) return { error: `${name} takes pause, resume, toggle or status (nothing: toggle)` };
        return { args: [what] };
      }
      case "[everywhere]":
        if (words.length > 1 || (words.length && words[0] !== "everywhere")) return { error: `${name} takes nothing, or "everywhere" for every window` };
        return { args: [words.length === 1] };
      case "<ms>": {
        const v = words.length === 1 ? n(words[0], 0) : null;
        return v == null ? { error: `${name} needs a number of milliseconds` } : { args: [Math.min(v, 10000)] };
      }
    }
    return { error: `${name}: bad arguments` };
  }

  // "c", "Shift+N", "Ctrl+ArrowLeft", "Space" → what press-key sends:
  // { key, code, keyCode, shift, ctrl, alt, meta }, or null.
  const NAMED_KEYS = {
    space: [" ", "Space", 32], enter: ["Enter", "Enter", 13], escape: ["Escape", "Escape", 27], esc: ["Escape", "Escape", 27],
    tab: ["Tab", "Tab", 9], backspace: ["Backspace", "Backspace", 8], delete: ["Delete", "Delete", 46],
    arrowleft: ["ArrowLeft", "ArrowLeft", 37], arrowup: ["ArrowUp", "ArrowUp", 38], arrowright: ["ArrowRight", "ArrowRight", 39], arrowdown: ["ArrowDown", "ArrowDown", 40],
    left: ["ArrowLeft", "ArrowLeft", 37], up: ["ArrowUp", "ArrowUp", 38], right: ["ArrowRight", "ArrowRight", 39], down: ["ArrowDown", "ArrowDown", 40],
    home: ["Home", "Home", 36], end: ["End", "End", 35], pageup: ["PageUp", "PageUp", 33], pagedown: ["PageDown", "PageDown", 34]
  };
  const PUNCT = { ",": ["Comma", 188], ".": ["Period", 190], "/": ["Slash", 191], ";": ["Semicolon", 186], "'": ["Quote", 222], "[": ["BracketLeft", 219], "]": ["BracketRight", 221], "\\": ["Backslash", 220], "-": ["Minus", 189], "=": ["Equal", 187], "`": ["Backquote", 192], "<": ["Comma", 188], ">": ["Period", 190], "?": ["Slash", 191] };
  // Vim's way of writing a key: <Esc>, <CR>, <Tab>, <BS>, <C-a> (Ctrl),
  // <S-Tab> (Shift), <A-x> (Alt), <M-x> / <D-x> (Meta), <lt> for "<" —
  // turned into this file's own "Ctrl+A" form.
  const VIM_KEY_NAMES = { cr: "enter", return: "enter", bs: "backspace", del: "delete", pgup: "pageup", pgdn: "pagedown", lt: "<", bar: "|", bslash: "\\" };
  const VIM_MODS = { c: "Ctrl", s: "Shift", a: "Alt", m: "Meta", d: "Meta" };
  function fromVimKey(word) {
    const m = /^<(.+)>$/.exec(word);
    if (!m) return word;
    let inner = m[1];
    const mods = [];
    for (let mm; (mm = /^([csamd])-(.+)$/i.exec(inner)); inner = mm[2]) mods.push(VIM_MODS[mm[1].toLowerCase()]);
    return [...mods, VIM_KEY_NAMES[inner.toLowerCase()] || inner].join("+");
  }
  // The keys the : line lists for send-site-key / press-key.
  const SITE_KEYS = [
    ["<Esc>", "Escape"], ["<Enter>", "Enter"], ["<Tab>", "Tab"], ["<S-Tab>", "Shift+Tab"], ["<Space>", "Space"],
    ["<BS>", "Backspace"], ["<Del>", "Delete"], ["<Up>", "Arrow up"], ["<Down>", "Arrow down"], ["<Left>", "Arrow left"],
    ["<Right>", "Arrow right"], ["<Home>", "Home"], ["<End>", "End"], ["<PageUp>", "Page up"], ["<PageDown>", "Page down"],
    ...Array.from({ length: 12 }, (_, i) => [`<F${i + 1}>`, `F${i + 1}`]),
    ["<C-a>", "Ctrl + a letter (any: <C-x>, <C-ArrowLeft>…)"], ["<S-a>", "Shift + a key"], ["<A-a>", "Alt + a key"], ["<M-a>", "Meta (⌘ / Windows key) + a key"]
  ];

  function parseKey(word) {
    word = fromVimKey(String(word));
    const parts = String(word).split("+");
    let base = parts.pop();
    if (base === "" && parts.length && parts[parts.length - 1] === "") {
      parts.pop();
      base = "+";
    }
    const mods = { shift: false, ctrl: false, alt: false, meta: false };
    for (const m of parts) {
      const lower = m.toLowerCase();
      if (lower === "shift") mods.shift = true;
      else if (lower === "ctrl" || lower === "control") mods.ctrl = true;
      else if (lower === "alt") mods.alt = true;
      else if (lower === "meta" || lower === "cmd") mods.meta = true;
      else return null;
    }
    const named = NAMED_KEYS[base.toLowerCase()];
    if (named && base.length > 1) return { key: named[0], code: named[1], keyCode: named[2], ...mods };
    if (/^f([1-9]|1[0-2])$/i.test(base)) {
      const n = parseInt(base.slice(1), 10);
      return { key: "F" + n, code: "F" + n, keyCode: 111 + n, ...mods };
    }
    if ([...base].length !== 1) return null;
    if (/^[a-z]$/i.test(base)) {
      const upper = base.toUpperCase();
      const shift = mods.shift || base === upper;
      return { key: shift ? upper : base.toLowerCase(), code: "Key" + upper, keyCode: upper.charCodeAt(0), ...mods, shift };
    }
    if (/^[0-9]$/.test(base)) return { key: base, code: "Digit" + base, keyCode: 48 + Number(base), ...mods };
    const p = PUNCT[base];
    return { key: base, code: p ? p[0] : "", keyCode: p ? p[1] : base.toUpperCase().charCodeAt(0), ...mods };
  }

  // Runs in the page's own world (background.js's press-key): the keys
  // dispatched at whatever has focus, keydown / keypress / keyup, keyCode
  // and which set as well (older handlers, YouTube's among them, read
  // those). The data-vimscope-pressing attribute tells vimscope's own
  // listeners to let these through untouched.
  function pressKeysInPage(keys) {
    const root = document.documentElement;
    root.setAttribute("data-vimscope-pressing", "");
    try {
      for (const k of keys) {
        const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body || root;
        const fire = (type) => {
          const event = new KeyboardEvent(type, {
            key: k.key,
            code: k.code,
            shiftKey: k.shift,
            ctrlKey: k.ctrl,
            altKey: k.alt,
            metaKey: k.meta,
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window
          });
          const code = type === "keypress" ? k.key.charCodeAt(0) : k.keyCode;
          for (const prop of ["keyCode", "which"]) Object.defineProperty(event, prop, { get: () => code });
          if (type === "keypress") Object.defineProperty(event, "charCode", { get: () => code });
          return target.dispatchEvent(event);
        };
        const go = fire("keydown");
        if (go && k.key.length === 1 && !k.ctrl && !k.meta) fire("keypress");
        fire("keyup");
      }
    } finally {
      root.removeAttribute("data-vimscope-pressing");
    }
    return true;
  }

  // Steps text → { steps: [{ name, args, custom? }], errors: [string] }.
  // Steps are separated by ";" or new lines. A step may also name another
  // custom command (customNames), which runs its steps there.
  function parse(text, customNames) {
    const steps = [];
    const errors = [];
    const customs = new Set(customNames || []);
    for (const raw of String(text || "").split(/[;\n]/)) {
      const words = raw.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const [name, ...rest] = words;
      const lower = name.toLowerCase();
      const step = STEP_BY_NAME.get(lower);
      if (step) {
        const checked = checkArgs(step, rest);
        if (checked.error) errors.push(checked.error);
        else steps.push({ name: lower, args: checked.args });
      } else if (customs.has(lower)) {
        if (rest.length) errors.push(`${name} is a custom command — it takes no arguments`);
        else steps.push({ name: lower, custom: true });
      } else {
        errors.push(`Unknown step "${name}"`);
      }
    }
    return { steps, errors };
  }

  // Normalizes what's in storage: drops nameless entries, lowercases names.
  function normalize(list) {
    return (Array.isArray(list) ? list : [])
      .filter((c) => c && typeof c.name === "string" && c.name.trim())
      .map((c) => ({ name: c.name.trim().toLowerCase(), steps: String(c.steps || ""), key: String(c.key || "").trim() }));
  }

  async function load() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return normalize(result[STORAGE_KEY]);
  }

  // What's wrong with a name, or "" if it's fine. reserved: the built-in
  // : commands of wherever it's typed (w, q, …), which a custom command
  // can't shadow.
  const RESERVED = ["w", "q", "wq", "q!", "x"];
  function nameError(name, others) {
    if (!name) return "needs a name";
    if (!NAME_RE.test(name)) return "names start with a letter and use letters, digits, - and _";
    if (STEP_BY_NAME.has(name)) return `"${name}" is already a step`;
    if (RESERVED.includes(name)) return `":${name}" is already a command`;
    if ((others || []).includes(name)) return "another command has this name";
    return "";
  }

  // What a : line holds → the message background.js runs, or { error }.
  // A custom command's name runs its steps; anything else is read as steps
  // typed in directly (`:close-others; new-tab 2`).
  function resolveLine(line, commands) {
    const text = String(line || "").trim();
    if (!text) return { error: "" };
    const names = commands.map((c) => c.name);
    const parsed = parse(text, names);
    if (parsed.errors.length) return { error: parsed.errors[0] };
    return { steps: parsed.steps };
  }

  // Completion candidates for a : line: the first word against custom
  // command names, step names and the host's own commands (extra). Once a
  // ";" starts a new step, completes that step instead. → { start, items:
  // [{ name, detail, kind }] }, start being where the word being
  // completed begins.
  // After a step's name and a space: its arguments. A fixed set of words
  // (autoload's pause / resume / toggle / status, sort-tabs' url / title,
  // the -all steps' everywhere) are listed to pick from, each saying what
  // it does; anything else (a number, a URL, keys) gets one line saying
  // what it takes, which Tab doesn't fill in (hint: true).
  const CHOICE_HELP = {
    autoload: {
      pause: "Stop loading Cached tabs in the background, until resume or the browser restarts",
      resume: "Start loading them again",
      toggle: "Pause if it's running, resume if it's paused (what plain :autoload does)",
      status: "Say whether it's on, paused or off, and how many Cached tabs are left"
    },
    "sort-tabs": { url: "By address (the default)", title: "By title" },
    "reload-all": { everywhere: "Every window, not just this one" },
    "hard-reload-all": { everywhere: "Every window, not just this one" },
    "load-all": { everywhere: "Every window, not just this one" }
  };
  const ARG_HINTS = {
    "<n>": "a tab number: 1, 2, … or -1 for the last",
    "[n]": "optional: how many (default 1)",
    "[n] [url]": "optional: how many, then a URL or search words",
    "<url>": "a URL or search words",
    "[url]": "optional: a URL or search words",
    "[tabs]": "optional: tab numbers — 3, -1 for the last, a range like 2-5; none: this tab (or tabs mode's selection)",
    "<keys>": "keys to send: <Esc>, <C-a>, c, Shift+N, Ctrl+ArrowLeft, Space, Enter… (several, space-separated)",
    "<setting> [value]": "a setting, then on / off / toggle or one of its choices",
    "[config]": "a config: kotus-defaults, vimscope-defaults, my-config, or one of yours",
    "[key|remove]": "your supporter key (VS1.…, pasted whole), or remove; nothing: says which key is in use",
    "<ms>": "milliseconds to wait (up to 10000)"
  };
  // Ranked against what's typed, as names are.
  function rankChoices(q, list, kind = "arg") {
    return list
      .map((c, order) => ({ c, order, rank: matchRank(q.toLowerCase(), c.name.toLowerCase()) }))
      .filter((x) => x.rank)
      .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.order - b.order)
      .map((x) => ({ name: x.c.name, detail: x.c.detail || "", kind }));
  }

  // The configs for :config's Tab list, from storage (configs.js's
  // vimscopeConfigs), so completing needs no round trip. slug: the name
  // as typed ("Kotu's Defaults" → kotus-defaults).
  const configSlug = (name) => String(name).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let configState = null;
  try {
    const load = (v) => (configState = v || {});
    chrome.storage.local.get("vimscopeConfigs").then((r) => load(r.vimscopeConfigs), () => {});
    chrome.storage.onChanged.addListener((ch, area) => area === "local" && ch.vimscopeConfigs && load(ch.vimscopeConfigs.newValue));
  } catch (err) {}
  function configList() {
    const st = configState || {};
    const active = st.active || "mine";
    const rows = [
      { id: "kotu", name: "Kotu's Defaults", label: "recommended" },
      { id: "default", name: "Vimscope defaults", label: "" },
      { id: "mine", name: "My config", label: "" },
      ...(Array.isArray(st.named) ? st.named : []).map((c) => ({ id: c.id, name: c.name, label: c.label || "" }))
    ];
    return rows.map((c) => ({ ...c, slug: configSlug(c.name), active: c.id === active }));
  }

  function argCompletions(segment, offset) {
    const m = /^(\S+)(\s+)(.*)$/s.exec(segment);
    const step = m && STEPS.find((x) => x.name === m[1]);
    if (!step || !step.args) return { start: offset + segment.length, items: [] };
    const argsText = m[3];
    const argStart = offset + m[1].length + m[2].length;
    const VS = globalThis.VimscopeSettings;
    // config: the configs, yours and the built-in ones (configList, kept
    // from storage), the one in use marked.
    if (step.name === "config") {
      if (/\s/.test(argsText.trim())) return { start: offset + segment.length, items: [] };
      const list = configList().map((c) => ({ name: c.slug, detail: (c.active ? "in use · " : "") + c.name + (c.label ? " — " + c.label : "") }));
      return { start: argStart, items: rankChoices(argsText.trim(), list) };
    }
    // set: the setting, then its value.
    if (step.name === "set" && VS) {
      const sm = /^(\S*)(?:(\s+)(.*))?$/s.exec(argsText);
      if (sm[2] === undefined) {
        const list = VS.SETTINGS.map((x) => ({ name: VS.cliName(x), detail: x.label }));
        return { start: argStart, items: rankChoices(sm[1], list) };
      }
      const setting = VS.findSetting(sm[1]);
      const valueStart = argStart + sm[1].length + sm[2].length;
      if (!setting) return { start: valueStart, items: [{ name: "?", detail: `no setting "${sm[1]}"`, kind: "hint", hint: true }] };
      const choices = VS.valueChoices(setting);
      if (!Array.isArray(choices)) return { start: valueStart, items: [{ name: "[value]", detail: choices.hint, kind: "hint", hint: true }] };
      if (/\s/.test(sm[3])) return { start: offset + segment.length, items: [] };
      return { start: valueStart, items: rankChoices(sm[3], choices) };
    }
    // Keys for the page: the named ones, for the word being typed.
    if (step.name === "send-site-key" || step.name === "press-key") {
      const word = /(\S*)$/.exec(argsText)[1];
      const list = SITE_KEYS.map(([name, detail]) => ({ name, detail }));
      const items = rankChoices(word.replace(/^<?/, "<"), list);
      return { start: argStart + argsText.length - word.length, items: items.length ? items : [{ name: "<keys>", detail: ARG_HINTS["<keys>"], kind: "hint", hint: true }] };
    }
    const choices = /^\[([a-z]+(?:\|[a-z]+)*)\]$/.exec(step.args);
    if (choices) {
      // One word; after it, nothing more to offer.
      if (/\s/.test(argsText)) return { start: offset + segment.length, items: [] };
      const q = argsText.toLowerCase();
      const help = CHOICE_HELP[step.name] || {};
      const items = choices[1]
        .split("|")
        .map((name, order) => ({ name, order, rank: matchRank(q, name) }))
        .filter((x) => x.rank)
        .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.order - b.order)
        .map((x) => ({ name: x.name, detail: help[x.name] || "", kind: "arg" }));
      return { start: argStart, items };
    }
    return { start: argStart, items: [{ name: step.args, detail: ARG_HINTS[step.args] || step.help, kind: "hint", hint: true }] };
  }

  function completions(line, commands, extra) {
    const start = Math.max(line.lastIndexOf(";"), line.lastIndexOf("\n")) + 1;
    const segment = line.slice(start);
    const lead = segment.length - segment.trimStart().length;
    const word = segment.trimStart();
    if (/\s/.test(word)) return argCompletions(word, start + lead);
    const q = word.toLowerCase();
    const all = [
      ...(start === 0 ? (extra || []).map((e) => ({ name: e.name, detail: e.detail, kind: "command" })) : []),
      ...commands.map((c) => ({ name: c.name, detail: c.steps.replace(/\s*\n\s*/g, "; "), kind: "custom" })),
      ...STEPS.map((s) => ({ name: s.name, detail: (s.args ? s.args + " — " : "") + s.help, kind: "step" }))
    ];
    const ranked = [];
    all.forEach((item, order) => {
      const rank = matchRank(q, item.name.toLowerCase());
      if (rank) ranked.push({ item, order, rank });
    });
    ranked.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.order - b.order);
    return { start: start + lead, items: ranked.map((r) => r.item) };
  }

  // How well a typed word suggests a name — only for the dropdown (running
  // still needs the exact name). → [tier, tiebreak] (lower is better) or
  // null. Tiers: starts with it, contains it, the same ignoring - and _
  // (loadall → load-all), its letters in order (ldall → load-all), then
  // a typo or two (realod-all → reload-all).
  function matchRank(q, name) {
    if (!q) return [0, 0];
    if (name.startsWith(q)) return [0, 0];
    if (name.includes(q)) return [1, name.indexOf(q)];
    const nq = q.replace(/[-_\s]/g, "");
    const nn = name.replace(/[-_\s]/g, "");
    if (!nq) return null;
    if (nn.startsWith(nq)) return [2, 0];
    if (nn.includes(nq)) return [3, nn.indexOf(nq)];
    if (nq.length >= 2) {
      let i = 0;
      let gaps = 0;
      for (let j = 0; j < nn.length && i < nq.length; j++) {
        if (nn[j] === nq[i]) i++;
        else if (i > 0) gaps++;
      }
      if (i === nq.length && nn[0] === nq[0]) return [4, gaps];
    }
    if (nq.length >= 3) {
      const allowed = nq.length >= 5 ? 2 : 1;
      let best = Infinity;
      // Against the name's start (still typing) and the whole name.
      for (const len of new Set([nq.length - 1, nq.length, nq.length + 1, nn.length])) {
        if (len > 0 && len <= nn.length) best = Math.min(best, typoDistance(nq, nn.slice(0, len)));
      }
      if (best <= allowed) return [5, best];
    }
    return null;
  }

  // Edit distance counting a swap of two neighbours as one edit (realod →
  // reload), as typos usually are.
  function typoDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  // The : line's dropdown. input: the text field; anchor: the element the
  // list hangs off (gets position: relative if it's static); below: list
  // under the anchor (picker bars) or above it (the page's bottom bar).
  // getCommands/extra are read fresh on each keystroke. Tab / Down and
  // Shift+Tab / Up step through the list, filling the word in; handleKey()
  // returns true for keys it used.
  // isActive: for an input shared with other prompts — the list only shows
  // while it returns true.
  // : lines run, newest last — one history for the page's, tabs mode's
  // and bookmarks mode's : lines. ↑ / ↓ go back and forth through it (the
  // ones starting with what's typed, as vim's).
  const HISTORY_KEY = "vimscopeCommandHistory";
  const HISTORY_MAX = 100;
  // A supporter key isn't kept there (anyone at the computer could ↑ to it).
  function addToHistory(list, line) {
    const text = String(line || "").trim().replace(/VS1\.[A-Za-z0-9_.-]+/g, "").trim();
    if (!text) return list;
    return [...list.filter((x) => x !== text), text].slice(-HISTORY_MAX);
  }

  function createCompleter({ input, anchor, below = true, getCommands, extra = [], isActive = () => true }) {
    const list = document.createElement("div");
    list.style.cssText =
      `position: absolute; left: 0; right: 0; ${below ? "top: 100%; margin-top: 4px" : "bottom: 100%; margin-bottom: 4px"}; ` +
      "z-index: 20; display: none; max-height: 220px; overflow-y: auto; text-align: left; " +
      "background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; border-radius: 4px; " +
      "box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4); font: 12px ui-monospace, 'SF Mono', Menlo, Consolas, monospace;";
    if (getComputedStyle(anchor).position === "static") anchor.style.position = "relative";
    anchor.append(list);
    let items = [];
    let start = 0;
    let index = -1;
    let typed = "";
    let history = [];
    // While stepping through it: { draft (what was typed), at (index into
    // history) }.
    let browsing = null;
    const storage = globalThis.chrome?.storage?.local;
    function loadHistory() {
      if (!storage) return;
      Promise.resolve(storage.get(HISTORY_KEY))
        .then((r) => {
          if (Array.isArray(r && r[HISTORY_KEY])) history = r[HISTORY_KEY].filter((x) => typeof x === "string");
        })
        .catch(() => {});
    }
    loadHistory();

    function remember(line) {
      history = addToHistory(history, line);
      if (!storage) return;
      Promise.resolve(storage.get(HISTORY_KEY))
        .then((r) => {
          const saved = Array.isArray(r && r[HISTORY_KEY]) ? r[HISTORY_KEY] : [];
          return storage.set({ [HISTORY_KEY]: addToHistory(saved, line) });
        })
        .catch(() => {});
    }

    // ↑ (-1) / ↓ (+1): the previous / next line that starts with what was
    // typed before the first ↑; ↓ past the newest brings that back.
    function browse(delta) {
      if (!browsing) {
        if (delta > 0) return false;
        browsing = { draft: input.value, at: history.length };
      }
      let i = browsing.at + delta;
      while (i >= 0 && i < history.length && !history[i].startsWith(browsing.draft)) i += delta;
      if (i < 0) return true; // nothing older: stay
      browsing.at = i;
      input.value = i >= history.length ? browsing.draft : history[i];
      if (i >= history.length) browsing = null;
      input.setSelectionRange(input.value.length, input.value.length);
      items = [];
      index = -1;
      paint();
      return true;
    }

    function paint() {
      list.replaceChildren();
      list.style.display = items.length ? "block" : "none";
      items.slice(0, 50).forEach((item, i) => {
        const row = document.createElement("div");
        row.style.cssText =
          "display: flex; gap: 10px; padding: 3px 8px; white-space: nowrap; overflow: hidden; cursor: pointer;" +
          (i === index ? " background: #45475a;" : "");
        const name = document.createElement("span");
        name.textContent = item.name;
        name.style.cssText = `flex: none; color: ${item.kind === "custom" ? "#a6e3a1" : item.kind === "command" ? "#f9e2af" : item.kind === "arg" ? "#cba6f7" : item.kind === "hint" ? "#7f849c" : "#89b4fa"};`;
        const detail = document.createElement("span");
        detail.textContent = item.detail || "";
        detail.style.cssText = "opacity: 0.6; overflow: hidden; text-overflow: ellipsis;";
        row.append(name, detail);
        row.addEventListener("mousedown", (e) => {
          e.preventDefault();
          index = i;
          fill();
          input.focus();
        });
        list.append(row);
      });
      const current = list.children[index];
      if (current) current.scrollIntoView({ block: "nearest" });
    }

    function update() {
      if (!isActive()) {
        items = [];
        index = -1;
        paint();
        return;
      }
      typed = input.value;
      browsing = null;
      loadHistory();
      const result = completions(typed, getCommands(), extra);
      start = result.start;
      items = result.items;
      index = -1;
      paint();
    }

    function fill() {
      const item = items[index];
      if (!item || item.hint) return;
      const rest = typed.slice(start).replace(/^\S*/, "");
      input.value = typed.slice(0, start) + item.name + rest;
      const caret = start + item.name.length;
      input.setSelectionRange(caret, caret);
      paint();
    }

    function step(delta) {
      // Only a "what it takes" line: nothing to step to.
      if (!items.length || items.every((x) => x.hint)) return;
      index = index < 0 ? (delta > 0 ? 0 : items.length - 1) : (index + delta + items.length) % items.length;
      fill();
    }

    input.addEventListener("input", update);

    return {
      update,
      handleKey(event) {
        if (!isActive()) return false;
        // Tab / Ctrl+n / Ctrl+j forward, Shift+Tab / Ctrl+p / Ctrl+k back.
        const k = event.key.length === 1 ? event.key.toLowerCase() : event.key;
        if (k === "Tab" || (event.ctrlKey && !event.altKey && !event.metaKey && ["n", "p", "j", "k"].includes(k))) {
          if (!items.length) return k === "Tab" || k === "j" || k === "k";
          step((k === "Tab" && event.shiftKey) || k === "p" || k === "k" ? -1 : 1);
          return true;
        }
        if (event.key === "Enter") {
          remember(input.value);
          return false; // the line runs as before
        }
        if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.ctrlKey && !event.altKey && !event.metaKey) {
          // ↑ / ↓: the history (Tab / Ctrl+n / Ctrl+p step the dropdown).
          if (browse(event.key === "ArrowUp" ? -1 : 1)) return true;
          if (!items.length) return event.key === "ArrowUp" || event.key === "ArrowDown";
          step(event.key === "ArrowUp" ? -1 : 1);
          return true;
        }
        return false;
      },
      remember,
      get history() {
        return history.slice();
      },
      hide() {
        items = [];
        index = -1;
        paint();
      }
    };
  }

  // go / new-tab / new-window's url: the same rule as tabs mode's insert
  // field (picker.js's parseInsertInput()) — a URL as-is, a bare domain
  // gets https://, anything else is searched for.
  function toUrl(text) {
    if (/\s/.test(text)) return "https://search.brave.com/search?q=" + encodeURIComponent(text);
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(about|data|mailto|view-source):/i.test(text)) return text;
    if (/^localhost(:\d+)?(\/\S*)?$/i.test(text)) return "http://" + text;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(text)) return "https://" + text;
    return "https://search.brave.com/search?q=" + encodeURIComponent(text);
  }

  // Same timestamp folder names as tabs mode's b / Ctrl+B / ZZ.
  function sessionFolderName(all) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${all ? "All windows" : "Tabs"} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  globalThis.VimscopeCustomCommands = {
    toUrl,
    sessionFolderName,
    STORAGE_KEY,
    STEPS,
    MAX_DEPTH,
    parse,
    parseKey,
    pressKeysInPage,
    normalize,
    load,
    nameError,
    resolveLine,
    configSlug,
    completions,
    matchRank,
    createCompleter,
    addToHistory,
    HISTORY_KEY
  };
})();
