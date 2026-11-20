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
    { group: "Tabs", name: "reload", args: "", help: "Reload this tab" },
    { group: "Tabs", name: "reload-all", args: "", help: "Reload every tab in this window" },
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
    { group: "Tabs", name: "unload-others", args: "", help: "Unload (discard) every other tab in this window to free memory" },
    { group: "Bookmarks", name: "bookmark-window", args: "", help: "Bookmark every tab in this window (like tabs mode's b)" },
    { group: "Bookmarks", name: "bookmark-all-windows", args: "", help: "Bookmark every tab in every window (like Ctrl+B)" },
    { group: "Bookmarks", name: "save-and-restart", args: "", help: "Bookmark this window's tabs, close it, open a fresh one (like ZZ)" },
    { group: "Bookmarks", name: "save-and-close", args: "", help: "Bookmark this window's tabs, then close it (like ZX)" },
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
      case "<ms>": {
        const v = words.length === 1 ? n(words[0], 0) : null;
        return v == null ? { error: `${name} needs a number of milliseconds` } : { args: [Math.min(v, 10000)] };
      }
    }
    return { error: `${name}: bad arguments` };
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
  function completions(line, commands, extra) {
    const start = Math.max(line.lastIndexOf(";"), line.lastIndexOf("\n")) + 1;
    const segment = line.slice(start);
    const lead = segment.length - segment.trimStart().length;
    const word = segment.trimStart();
    if (/\s/.test(word)) return { start: start + lead, items: [] };
    const q = word.toLowerCase();
    const all = [
      ...(start === 0 ? (extra || []).map((e) => ({ name: e.name, detail: e.detail, kind: "command" })) : []),
      ...commands.map((c) => ({ name: c.name, detail: c.steps.replace(/\s*\n\s*/g, "; "), kind: "custom" })),
      ...STEPS.map((s) => ({ name: s.name, detail: (s.args ? s.args + " — " : "") + s.help, kind: "step" }))
    ];
    const prefix = all.filter((i) => i.name.startsWith(q));
    const inner = all.filter((i) => !i.name.startsWith(q) && i.name.includes(q));
    return { start: start + lead, items: [...prefix, ...inner] };
  }

  // The : line's dropdown. input: the text field; anchor: the element the
  // list hangs off (gets position: relative if it's static); below: list
  // under the anchor (picker bars) or above it (the page's bottom bar).
  // getCommands/extra are read fresh on each keystroke. Tab / Down and
  // Shift+Tab / Up step through the list, filling the word in; handleKey()
  // returns true for keys it used.
  // isActive: for an input shared with other prompts — the list only shows
  // while it returns true.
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
        name.style.cssText = `flex: none; color: ${item.kind === "custom" ? "#a6e3a1" : item.kind === "command" ? "#f9e2af" : "#89b4fa"};`;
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
      const result = completions(typed, getCommands(), extra);
      start = result.start;
      items = result.items;
      index = -1;
      paint();
    }

    function fill() {
      const item = items[index];
      if (!item) return;
      const rest = typed.slice(start).replace(/^\S*/, "");
      input.value = typed.slice(0, start) + item.name + rest;
      const caret = start + item.name.length;
      input.setSelectionRange(caret, caret);
      paint();
    }

    function step(delta) {
      if (!items.length) return;
      index = index < 0 ? (delta > 0 ? 0 : items.length - 1) : (index + delta + items.length) % items.length;
      fill();
    }

    input.addEventListener("input", update);

    return {
      update,
      handleKey(event) {
        if (!isActive()) return false;
        if (event.key === "Tab" || (event.key === "n" && event.ctrlKey) || (event.key === "p" && event.ctrlKey)) {
          if (!items.length) return event.key === "Tab";
          step(event.shiftKey || event.key === "p" ? -1 : 1);
          return true;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          if (!items.length) return false;
          step(event.key === "ArrowUp" ? -1 : 1);
          return true;
        }
        return false;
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
    normalize,
    load,
    nameError,
    resolveLine,
    completions,
    createCompleter
  };
})();
