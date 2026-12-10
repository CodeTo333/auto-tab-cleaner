(function () {
  // Site modes: your own vim-style modes for things a particular site has
  // many of — YouTube's comments, Reddit's comments — each with its own
  // key. Pressing it on a matching page outlines the first such thing on
  // screen; j/k (and gg, G, Ctrl+d/u, counts) walk them, and the mode's
  // own keys act on the one that's outlined: l likes it, r replies to it,
  // and so on. Tab switches to a list of them (page-elements.js's docked
  // list, searchable with /) and back.
  //
  // A mode (keybindings.html, "Site modes"):
  //   name     "youtube comments"
  //   sites    site patterns, one per line (site-match.js's syntax)
  //   key      the page key that starts it, e.g. "c" — only on its sites
  //   items    CSS selector for the things to walk
  //   label    what a list row says: a comma list of selectors inside the
  //            item (texts joined with " — "), "@attr" for an attribute
  //            of the item itself; empty = the item's text
  //   view     "page" (outline on the page) or "list" — which one opens
  //   actions  one per line:  KEY [description]: step; step; …
  //
  // Steps (a target is a CSS selector, searched inside the item, open
  // shadow roots included, skipping anything that belongs to an item
  // nested inside it; "A >> B" searches B inside the item's closest A
  // instead; a selector part may end in :text("Reply") to match by its
  // text or aria-label; with no target the step acts on the item itself):
  //   click [target]     click it (the full pointer sequence)
  //   type [target]      click it, then put the cursor in the text box it
  //                      opens (a reply box) and leave the mode
  //   focus [target]     focus it and leave the mode
  //   open [target]      follow the link (the mode ends)
  //   open-tab [target]  open the link in a background tab
  //   copy [target]      copy its text (no target: the item's label)
  //   wait <ms>          pause, for a page that needs a moment
  //   run <command>      a custom command / : line (custom-commands.js)
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop, so it can run twice in one tab — hence the guard) and by
  // keybindings.html, which edits the modes.
  if (globalThis.VimscopeSiteModes) return;

  const STORAGE_KEY = "vimscopeSiteModes";
  const VIEWS = ["page", "list"];
  // Pressing the key again on the same page starts on the one you were
  // last on ("last"), or the one nearest the middle of the window.
  const STARTS = ["last", "middle"];
  // e / x on a button that loads more ("N more replies", "View more
  // comments"): the outline goes at once to the one just above it (the
  // new ones load in right below), or waits and goes to the first of them.
  const AFTER_LOADS = ["above", "first"];
  const VERBS = {
    click: "click it",
    type: "click it, then type into the box it opens",
    focus: "focus it and leave the mode",
    open: "follow the link",
    "open-tab": "open the link in a background tab",
    edit: "put the cursor at the end of it, ready to type, and leave the mode",
    copy: "copy its text",
    "toggle-attr": "add the attribute if it's missing, remove it if not (toggle-attr collapsed)",
    wait: "pause (ms)",
    run: "run a custom command"
  };

  // Best guesses at each site's markup as of late 2026 — sites change
  // theirs, so these are ordinary modes you can edit or delete.
  // The tutorial's practice video page, wherever it's hosted: built like
  // YouTube's comments, so the same mode works on it.
  const PRACTICE_PAGE = "*/*vimscope-watch.html";
  const PRESETS = [
    {
      name: "youtube comments",
      sites: "youtube.com/watch\nyoutube.com/shorts\nyoutube.com/post\n" + PRACTICE_PAGE,
      key: "c",
      items: "ytd-comment-view-model, ytd-comment-renderer",
      label: "#author-text, #content-text",
      thread: "ytd-comment-thread-renderer",
      view: "page",
      actions: [
        "l like: click #like-button button",
        "Space like: click #like-button button",
        "d dislike: click #dislike-button button",
        "r reply: type #reply-button-end button",
        "x replies: click ytd-comment-thread-renderer >> #more-replies button, ytd-comment-thread-renderer >> #less-replies button",
        "m more: click #more, #less"
      ].join("\n")
    },
    {
      name: "reddit comments",
      sites: "reddit.com/r/*/comments\nreddit.com/user",
      key: "c",
      // New Reddit (shreddit) and old.reddit.com — plus their "N more
      // replies" / "View more comments" buttons, so you can land on one
      // and press e (or x) there instead of going back up to its comment.
      items: "shreddit-comment, faceplate-partial[loading=action], div[data-more-replies-link], .thing.comment, .thing.morechildren",
      label: "@author, .tagline .author, div[slot=comment], .usertext-body .md",
      view: "page",
      actions: [
        // The vote buttons live in shreddit-comment-action-row's shadow root.
        "l upvote: click button[upvote], .midcol .arrow.up, .midcol .arrow.upmod",
        "Space upvote: click button[upvote], .midcol .arrow.up, .midcol .arrow.upmod",
        "d downvote: click button[downvote], .midcol .arrow.down, .midcol .arrow.downmod",
        'r reply: type button:text("Reply"), a:text("reply")',
        // Collapses the thread under it, or opens it back up. New Reddit's
        // comment is a <details role=article>: shutting it is the collapse
        // (its summary keeps the author line). Old Reddit: its [–] link.
        'x collapse/expand: toggle-attr open details[role=article] || click a.expand, button[aria-label*="comment thread" i], button:has-text("more comment"), button:has-text("more repl"), a:has-text("more comment"), a:has-text("more repl"), .morechildren a',
        // "3 more replies" / old Reddit's "load more comments".
        'e more replies: click button:has-text("more repl"), a:has-text("more repl"), button:has-text("more comment"), a:has-text("more comment"), .morechildren a'
      ].join("\n")
    }
  ];

  function clean(mode) {
    const str = (v) => (typeof v === "string" ? v : "");
    return {
      name: str(mode && mode.name).trim(),
      sites: str(mode && mode.sites),
      key: str(mode && mode.key).trim(),
      items: str(mode && mode.items).trim(),
      label: str(mode && mode.label).trim(),
      view: VIEWS.includes(mode && mode.view) ? mode.view : "page",
      start: STARTS.includes(mode && mode.start) ? mode.start : "last",
      afterLoad: AFTER_LOADS.includes(mode && mode.afterLoad) ? mode.afterLoad : "above",
      // What counts as one thread for { and }: the closest of these around
      // an item (YouTube: the thread renderer holding a comment and its
      // replies). Empty: the item itself, replies nested inside it.
      thread: str(mode && mode.thread).trim(),
      keys: cleanKeys(mode && mode.keys),
      actions: str(mode && mode.actions)
    };
  }

  // Never saved yet: the presets.
  function normalize(list) {
    if (list === undefined) return PRESETS.map(clean);
    return Array.isArray(list) ? list.map((m) => clean(upgrade(m))) : [];
  }

  // A saved copy of a preset (saved when a key was rebound) keeps its keys
  // but picks up later fixes to the preset: Reddit's more-replies items,
  // its collapse and more-replies steps, YouTube's threads for { and }.
  const OLD_REDDIT_ITEMS = ["shreddit-comment, .thing.comment"];
  function upgrade(m) {
    if (!m || typeof m !== "object") return m;
    const preset = PRESETS.find((p) => p.name === m.name);
    if (!preset) return m;
    const out = { ...m };
    if (m.name === "youtube comments" && typeof m.sites === "string" && m.sites.includes("youtube.com/watch") && !m.sites.includes(PRACTICE_PAGE)) {
      out.sites = m.sites.replace(/\s*$/, "\n") + PRACTICE_PAGE;
    }
    if (m.name === "reddit comments" && OLD_REDDIT_ITEMS.includes(m.items)) out.items = preset.items;
    // No thread set (an older saved copy, or one saved blank): the preset's.
    if (!m.thread && preset.thread) out.thread = preset.thread;
    if (m.name === "reddit comments" && typeof m.actions === "string") {
      const newBody = (desc) => preset.actions.split("\n").find((l) => l.replace(/^\S+\s+/, "").startsWith(desc))?.replace(/^\S+\s+/, "");
      out.actions = m.actions
        .split("\n")
        .map((line) => {
          const key = line.match(/^\s*\S+/)?.[0];
          const body = line.replace(/^\s*\S+\s+/, "");
          if (body.startsWith("collapse/expand:") && /toggle-attr collapsed|comment-children/.test(body)) return `${key} ${newBody("collapse/expand:")}`;
          if (body.startsWith("more replies:") && !body.includes("more comment")) return `${key} ${newBody("more replies:")}`;
          return line;
        })
        .join("\n");
    }
    return out;
  }

  async function load() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return normalize(result[STORAGE_KEY]);
  }

  // ---- Parsing ---------------------------------------------------------

  // Split on commas outside quotes, brackets and parentheses.
  function splitTop(text, sep) {
    const parts = [];
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (depth === 0 && text.startsWith(sep, i)) {
        parts.push(text.slice(start, i));
        start = i + sep.length;
        i += sep.length - 1;
      }
    }
    parts.push(text.slice(start));
    return parts.map((p) => p.trim()).filter(Boolean);
  }

  // One selector part: CSS, plus an optional trailing :text("…") (the
  // text or aria-label is, or starts with, it) or :has-text("…")
  // (contains it).
  function parsePart(part) {
    const m = part.match(/:(has-)?text\(\s*(["']?)(.*?)\2\s*\)\s*$/);
    if (!m) return { css: part, text: "", contains: false };
    return { css: part.slice(0, m.index).trim() || "*", text: m[3].toLowerCase(), contains: !!m[1] };
  }

  // "A >> B, C" → { scope: "A" | "", parts: [...] }. Each comma part can
  // have its own scope: "A >> B, A >> C".
  function parseTarget(target) {
    return splitTop(target, ",").map((piece) => {
      const at = piece.indexOf(" >> ");
      const scope = at >= 0 ? piece.slice(0, at).trim() : "";
      return { scope, ...parsePart(at >= 0 ? piece.slice(at + 4).trim() : piece) };
    });
  }

  function selectorError(css) {
    try {
      document.createDocumentFragment().querySelector(css);
      return "";
    } catch {
      return `"${css}" isn't a valid CSS selector`;
    }
  }

  function parseStep(text) {
    const m = text.trim().match(/^(\S+)\s*(.*)$/);
    if (!m) return { error: "empty step" };
    const verb = m[1].toLowerCase();
    const arg = m[2].trim();
    if (!(verb in VERBS)) return { error: `unknown step "${m[1]}" — try ${Object.keys(VERBS).join(", ")}` };
    if (verb === "wait") {
      const ms = parseInt(arg, 10);
      if (!(ms >= 0 && ms <= 10000)) return { error: "wait takes milliseconds, 0–10000" };
      return { verb, ms };
    }
    if (verb === "run") {
      if (!arg) return { error: "run needs a command" };
      return { verb, line: arg };
    }
    let rest = arg;
    let attr = "";
    if (verb === "toggle-attr") {
      const am = arg.match(/^([^\s"'=<>/]+)\s*(.*)$/);
      if (!am) return { error: "toggle-attr needs an attribute name" };
      attr = am[1];
      rest = am[2].trim();
    }
    const target = rest ? parseTarget(rest) : null;
    if (target) {
      for (const t of target) {
        const error = selectorError(t.css) || (t.scope && selectorError(t.scope));
        if (error) return { error };
      }
    }
    return { verb, target, attr, source: rest || "(the item)" };
  }

  // actions text → { actions: [{ key, description, steps }], errors }
  function parseActions(text) {
    const actions = [];
    const errors = [];
    (text || "").split("\n").forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.startsWith("//")) return;
      const m = line.match(/^([^\s:]+)((?:\s+[^:\s][^:]*?)?)\s*:\s*(.*)$/);
      if (!m || !m[3].trim()) {
        errors.push(`line ${i + 1}: write it as  KEY [description]: steps`);
        return;
      }
      // "a; b || c; d": run a then b; if a target isn't there, c then d.
      const alternatives = [];
      for (const alt of splitTop(m[3], "||")) {
        const steps = [];
        for (const s of splitTop(alt, ";")) {
          const step = parseStep(s);
          if (step.error) errors.push(`line ${i + 1}: ${step.error}`);
          else steps.push(step);
        }
        if (steps.length) alternatives.push(steps);
      }
      if (!alternatives.length) return;
      const steps = alternatives[0];
      if (actions.some((a) => a.key === m[1])) errors.push(`line ${i + 1}: ${m[1]} is already used above`);
      actions.push({ key: m[1], description: m[2].trim() || steps[0].verb, steps, alternatives, line: i });
    });
    return { actions, errors };
  }

  // Problems with a mode, for keybindings.html's status line.
  function modeErrors(mode) {
    const errors = [];
    if (!mode.name) errors.push("give it a name");
    if (!mode.items) errors.push("say which items to walk (a CSS selector)");
    else {
      const e = selectorError(mode.items);
      if (e) errors.push("items: " + e);
    }
    for (const part of splitTop(mode.label, ",")) {
      if (part.startsWith("@")) continue;
      const e = selectorError(part);
      if (e) errors.push("label: " + e);
    }
    if (!(globalThis.VimscopeSiteMatch?.parseSiteList(mode.sites) || []).length) errors.push("add a site");
    errors.push(...parseActions(mode.actions).errors);
    return errors;
  }

  function matchesLocation(mode, loc) {
    const sm = globalThis.VimscopeSiteMatch;
    if (!sm) return false;
    if (!mode._compiled || mode._compiledFrom !== mode.sites) {
      mode._compiled = sm.compileSiteList(sm.parseSiteList(mode.sites));
      mode._compiledFrom = mode.sites;
    }
    return sm.matchingPatterns(mode._compiled, loc).length > 0;
  }

  // ---- DOM helpers -------------------------------------------------------

  function composedParent(node) {
    if (node.parentElement) return node.parentElement;
    const parent = node.parentNode;
    return parent && parent.host ? parent.host : null;
  }

  function closestComposed(el, selector) {
    for (let n = el; n; n = composedParent(n)) {
      if (n.matches && n.matches(selector)) return n;
    }
    return null;
  }

  // An element's shadow root, closed ones too — an extension's content
  // script can see those (chrome.dom), the page's own scripts can't.
  function shadowOf(el) {
    try {
      const sr = globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el);
      return sr && typeof sr.querySelectorAll === "function" ? sr : el.shadowRoot || null;
    } catch {
      return el.shadowRoot || null;
    }
  }

  // root's matches for css, then those inside shadow roots below it.
  function deepQueryAll(root, css) {
    const out = [];
    const visit = (r) => {
      if (r.matches && r.matches(css)) out.push(r);
      out.push(...r.querySelectorAll(css));
      for (const el of r.querySelectorAll("*")) {
        const sr = shadowOf(el);
        if (sr) visit(sr);
      }
    };
    visit(root);
    const own = root.nodeType === 1 ? shadowOf(root) : null;
    if (own) visit(own);
    return [...new Set(out)];
  }

  function collapse(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  function textOf(el) {
    return collapse(el.innerText || el.textContent || el.getAttribute?.("aria-label") || "");
  }

  function hasBox(el) {
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function isEditable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA") return true;
    if (el.tagName !== "INPUT") return false;
    return ["text", "search", "email", "url", "tel", ""].includes((el.getAttribute("type") || "").toLowerCase());
  }

  function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  // Focus a box with the caret after what's in it, so typing carries on.
  function focusAtEnd(el) {
    el.focus({ preventScroll: true });
    try {
      if (el.tagName === "SELECT") el.showPicker?.();
      else if (typeof el.setSelectionRange === "function" && typeof el.value === "string") {
        el.setSelectionRange(el.value.length, el.value.length);
      } else if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {
      // An input type without a caret (number, date): focused is enough.
    }
  }

  // The built-in "walk the input boxes" mode (page-nav's walkInputs): no
  // list menu, just the outline on the page — i, Enter or Space puts the
  // cursor in the box.
  const INPUT_ITEMS = [
    "input:not([type])",
    ...["text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "month", "week", "time"].map(
      (t) => `input[type=${t} i]`
    ),
    "textarea",
    "select",
    "[contenteditable]:not([contenteditable=false])",
    "[role=textbox]",
    "[role=searchbox]"
  ]
    .map((sel) => `${sel}:not([disabled]):not([readonly])`)
    .join(", ");
  const INPUTS_MODE = {
    name: "inputs",
    sites: "*",
    key: "",
    items: INPUT_ITEMS,
    label: "@aria-label, @placeholder, @title, @name",
    view: "page",
    actions: "i type: edit\nEnter type: edit\nSpace type: edit"
  };

  // The actions text with one action's key changed (its line keeps the
  // rest: description and steps).
  function rebindAction(text, lineIndex, key) {
    const lines = (text || "").split("\n");
    if (lines[lineIndex] === undefined) return text;
    lines[lineIndex] = lines[lineIndex].replace(/^(\s*)[^\s:]+/, `$1${key}`);
    return lines.join("\n");
  }

  // The mode's own keys — each rebindable per mode (the ? panel, saved as
  // the mode's "keys": { name: "binding" }). A binding is a space-separated
  // key sequence, as page-nav's ("g g"). An action's own key wins over a
  // built-in one that's the same.
  const BUILTINS = [
    { name: "down", key: "j", label: "next one (counts work: 5j)" },
    { name: "up", key: "k", label: "previous one" },
    { name: "nextWrap", key: "n", label: "next one, round the ends" },
    { name: "prevWrap", key: "N", label: "previous one, round the ends" },
    { name: "nextThread", key: "}", label: "next thread's top comment — skips all of this one's replies" },
    { name: "prevThread", key: "{", label: "this thread's top comment, then the one before's" },
    { name: "nextSibling", key: "]", label: "next one at this level (the next reply to the same comment)" },
    { name: "prevSibling", key: "[", label: "previous one at this level" },
    { name: "first", key: "g g", label: "first one" },
    { name: "last", key: "G", label: "last one" },
    { name: "normal", key: "i", label: "a cursor in its text — move without selecting; v / V start selecting", text: true },
    { name: "visual", key: "v", label: "select its text from the start (h l w b e 0 $ j k)", text: true },
    { name: "visualLine", key: "V", label: "select its text by whole lines", text: true },
    { name: "copy", key: "y", label: "copy its text" },
    { name: "debug", key: "g y", label: "copy what vimscope sees in it (for fixing a mode)" },
    { name: "list", key: "Tab", label: "the list of them, and back" },
    { name: "keys", key: "?", label: "this panel" },
    { name: "leave", key: "q", label: "leave (Esc always does)" }
  ];
  const FIXED_KEYS = [
    ["Esc", "leave (or back out of the cursor / this panel)"],
    ["↑ ↓ Home End", "move"],
    ["Ctrl+d / Ctrl+u", "half a screen of them (page-nav's scroll keys)"],
    ["1–9", "a count before a key (5j)"]
  ];

  function cleanKeys(keys) {
    const out = {};
    if (!keys || typeof keys !== "object") return out;
    for (const b of BUILTINS) if (typeof keys[b.name] === "string") out[b.name] = keys[b.name].trim();
    return out;
  }

  // Where each mode was last, per page: pressing its key again goes back.
  const lastItems = new Map();

  // ---- The mode itself ---------------------------------------------------

  const STYLE = `
    .mark {
      position: fixed; pointer-events: none; border: 2px solid #cba6f7; border-radius: 6px;
      background: rgba(203, 166, 247, 0.08); box-shadow: 0 0 0 2px rgba(30, 30, 46, 0.55);
    }
    .hud {
      position: fixed; left: 50%; bottom: 12px; transform: translateX(-50%); max-width: calc(100vw - 32px);
      box-sizing: border-box; padding: 5px 12px; border-radius: 6px; pointer-events: none;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
      font: 12px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .name { color: #cba6f7; font-weight: bold; }
    .keys { opacity: 0.6; }
    .note { color: #a6e3a1; }
    .label { color: #f9e2af; }
    .mark.flash { border-color: #f9e2af; background: rgba(249, 226, 175, 0.45); transition: background 0.4s; }
    .keys-panel {
      position: fixed; right: 16px; bottom: 56px; width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 96px);
      overflow: auto; box-sizing: border-box; padding: 8px 0; border-radius: 8px; pointer-events: auto;
      background: #1e1e2e; color: #cdd6f4; border: 1px solid #45475a; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
      font: 13px/1.5 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    .keys-panel h3 { margin: 4px 12px; font-size: 12px; color: #cba6f7; }
    .keys-panel .row { display: flex; gap: 12px; padding: 1px 12px; }
    .keys-panel .row .k { flex: 0 0 9em; color: #f9e2af; }
    .keys-panel .row .d { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .keys-panel .row.sel { background: #cba6f7; color: #1e1e2e; }
    .keys-panel .row.sel .k { color: #1e1e2e; }
    .keys-panel .row.fixed { opacity: 0.55; }
    .keys-panel .row.fixed.sel { opacity: 0.8; background: #585b70; color: #cdd6f4; }
    .keys-panel .foot { margin: 6px 12px 0; font-size: 11px; opacity: 0.7; }
    .keys-panel .msg { margin: 4px 12px 0; color: #a6e3a1; }
  `;

  // opts: { tokenFromEvent, resolveMove, simulateClick, copyText, send,
  //         runCommandLine, openList, onClose }
  // openList(source) opens page-elements.js's list on our items and
  // returns its handle.
  function start(rawMode, opts) {
    const mode = clean(rawMode);
    let actions = [];
    let actionByKey = new Map();
    // [{ tokens, action } | { tokens, builtin }] — actions first, so an
    // action's key wins over a built-in one that's the same.
    let bindings = [];
    const builtinKey = (b) => (b.name in mode.keys ? mode.keys[b.name] : b.key);
    function rebuildBindings() {
      bindings = [
        ...actions.map((a) => ({ tokens: [a.key], action: a })),
        ...BUILTINS.filter((b) => !b.text || textRoot).map((b) => ({ tokens: builtinKey(b).split(" ").filter(Boolean), builtin: b.name }))
      ].filter((b) => b.tokens.length);
    }
    function setActions(text) {
      mode.actions = text;
      actions = parseActions(text).actions;
      actionByKey = new Map(actions.map((a) => [a.key, a]));
      rebuildBindings();
    }
    const lastKey = `${mode.name}|${location.href}`;
    const itemSelector = mode.items;
    const labelParts = splitTop(mode.label, ",");

    const host = document.createElement("div");
    host.id = "vimscope-site-mode-host";
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const mark = document.createElement("div");
    mark.className = "mark";
    const hud = document.createElement("div");
    hud.className = "hud";
    shadow.append(style, mark, hud);
    document.documentElement.append(host);

    const s = {
      closed: false,
      items: [],
      cursor: 0,
      count: "",
      pendingG: false,
      seq: [], // keys of a sequence typed so far ("g" of "g g")
      note: "",
      list: null, // page-elements handle while the list view is up
      switching: false,
      rescanTimer: null,
      lastScan: 0,
      frame: 0,
      busy: false,
      expect: null // "first": a load button just clicked (loadingFrom)
    };

    function owner(el) {
      return closestComposed(el, itemSelector);
    }

    function collectItems() {
      let found = [...document.querySelectorAll(itemSelector)];
      if (!found.length) found = deepQueryAll(document.documentElement, itemSelector);
      found = found.filter(hasBox);
      // Nested contenteditable bits (a bold run inside an editor) aren't
      // boxes of their own.
      if (rawMode === INPUTS_MODE) found = found.filter((el) => !el.parentElement?.isContentEditable);
      return found;
    }

    // The item's own part: a comment with replies nested inside it
    // (Reddit) is cut off where the first reply starts, so the outline —
    // and where things are looked for — is just that comment.
    function ownRect(item) {
      const r = item.getBoundingClientRect();
      let cut = r.bottom;
      for (const nested of item.querySelectorAll(itemSelector)) {
        const nr = nested.getBoundingClientRect();
        if (!nr.height || nr.top <= r.top + 1) continue;
        cut = Math.min(cut, nr.top);
        break;
      }
      return { left: r.left, top: r.top, right: r.right, bottom: cut, width: r.width, height: cut - r.top };
    }

    function inside(el, rect) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return false;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      return x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1;
    }

    function labelOf(item) {
      if (rawMode === INPUTS_MODE && globalThis.VimscopePageElements?.labelOf) {
        return globalThis.VimscopePageElements.labelOf(item, "input");
      }
      if (!labelParts.length) return textOf(item).slice(0, 300);
      const texts = [];
      for (const part of labelParts) {
        if (part.startsWith("@")) {
          const v = collapse(item.getAttribute(part.slice(1)));
          if (v) texts.push(v);
          continue;
        }
        let el = null;
        try {
          el = deepQueryAll(item, part).find((e) => owner(e) === item);
        } catch {
          el = null;
        }
        const t = el ? textOf(el) : "";
        if (t) texts.push(t);
      }
      return (texts.join(" — ") || textOf(item)).slice(0, 300);
    }

    // A step's target inside the item (see the top of the file).
    function findTarget(item, target) {
      const own = ownRect(item);
      const candidates = [];
      for (const t of target) {
        const scope = t.scope ? closestComposed(item, t.scope) || item : item;
        let found = [];
        try {
          found = deepQueryAll(scope, t.css);
        } catch {
          found = [];
        }
        for (const el of found) {
          const o = owner(el);
          // Its own, or not inside any item (a thread's buttons), or —
          // whatever the markup says — sitting in the item's own part on
          // screen rather than in a reply's.
          const ownPart = inside(el, own);
          // A nested item of its own that's just a button (Reddit's "N
          // more replies" under this comment, no comments inside it):
          // still this one's, as a last choice.
          const childButton = o && o !== item && !ownPart && owner(composedParent(o)) === item && !o.querySelector(itemSelector);
          if (o && o !== item && !ownPart && !childButton) continue;
          if (t.text) {
            const txt = collapse(el.textContent).toLowerCase();
            const aria = collapse(el.getAttribute("aria-label")).toLowerCase();
            const hit = t.contains
              ? txt.includes(t.text) || aria.includes(t.text)
              : txt === t.text || aria === t.text || txt.startsWith(t.text) || aria.startsWith(t.text);
            if (!hit) continue;
          }
          candidates.push({ el, rank: (hasBox(el) ? 0 : 2) + (ownPart ? 0 : 1) + (childButton ? 4 : 0) });
        }
      }
      candidates.sort((a, b) => a.rank - b.rank);
      return candidates.length ? candidates[0].el : null;
    }

    function current() {
      return s.items[s.cursor] || null;
    }

    // v: visual line mode inside the item's text — its longest label part
    // (a comment's body, not its author), else the item's own part.
    const textRoot = rawMode !== INPUTS_MODE && !!opts.startVisual;
    setActions(mode.actions);
    function visualRoot(item) {
      let best = null;
      let bestLen = 0;
      for (const part of labelParts) {
        if (part.startsWith("@")) continue;
        let el = null;
        try {
          el = deepQueryAll(item, part).find((e) => owner(e) === item);
        } catch {
          el = null;
        }
        const len = el ? textOf(el).length : 0;
        if (len > bestLen) {
          best = el;
          bestLen = len;
        }
      }
      return best || item;
    }

    function startVisualHere(kind) {
      const item = current();
      if (!item || !item.isConnected) return;
      s.visual = true;
      hud.style.display = "none";
      mark.style.opacity = "0.35";
      const ok = opts.startVisual(visualRoot(item), kind, () => {
        s.visual = false;
        if (s.closed) return;
        hud.style.display = "";
        mark.style.opacity = "";
        paintHud();
      });
      if (ok === false) {
        s.visual = false;
        hud.style.display = "";
        mark.style.opacity = "";
      }
    }

    // ---- Painting ----
    function actionLegend() {
      return actions.map((a) => `${a.key} ${a.description}`).join(" · ");
    }

    function paintHud() {
      hud.replaceChildren();
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = mode.name;
      const pos = document.createTextNode(
        s.items.length ? ` ${s.cursor + 1}/${s.items.length}  ` : ` — none on screen yet (${builtinKey(BUILTINS.find((b) => b.name === "down"))} scrolls down to load them)  `
      );
      hud.append(name, pos);
      const item = current();
      // Walking input boxes: say which box (a comment shows itself).
      if (item && rawMode === INPUTS_MODE) {
        const label = document.createElement("span");
        label.className = "label";
        const text = labelOf(item);
        label.textContent = (text.length > 90 ? text.slice(0, 89) + "…" : text) + "  ";
        hud.append(label);
      }
      if (s.note) {
        const note = document.createElement("span");
        note.className = "note";
        note.textContent = s.note + "  ";
        hud.append(note);
      }
      const keys = document.createElement("span");
      keys.className = "keys";
      const kb = (name) => builtinKey(BUILTINS.find((b) => b.name === name));
      keys.textContent = [actionLegend(), `${kb("down")}/${kb("up")} move`, textRoot ? `${kb("normal")} cursor · ${kb("visual")} visual` : "", `${kb("keys")} keys`, "Esc leave"]
        .filter(Boolean)
        .join(" · ");
      hud.append(keys);
    }

    function placeMark() {
      const item = !s.list && current();
      const r = item && item.isConnected ? ownRect(item) : null;
      if (r && (r.width || r.height)) {
        mark.style.display = "block";
        mark.style.left = `${r.left - 4}px`;
        mark.style.top = `${r.top - 4}px`;
        mark.style.width = `${r.width + 4}px`;
        mark.style.height = `${r.height + 4}px`;
      } else {
        mark.style.display = "none";
      }
    }

    function track() {
      if (s.closed) return;
      placeMark();
      s.frame = requestAnimationFrame(track);
    }

    function scrollToItem(item) {
      if (!item || !item.isConnected) return;
      const full = item.getBoundingClientRect();
      const r = ownRect(item);
      if (r.height < full.height - 1) {
        // Replies below it: centre the comment itself, not the thread.
        const offset = r.height > innerHeight * 0.7 ? r.top - 60 : r.top + r.height / 2 - innerHeight / 2;
        window.scrollBy({ top: offset, behavior: "instant" });
        return;
      }
      // Tall ones (a long comment) from their top; the rest centred.
      item.scrollIntoView({ block: r.height > innerHeight * 0.7 ? "start" : "center", inline: "nearest", behavior: "instant" });
    }

    function setCursor(i, note = "") {
      if (!s.items.length) return;
      s.expect = null;
      s.cursor = Math.max(0, Math.min(s.items.length - 1, i));
      remember();
      s.note = note;
      scrollToItem(current());
      placeMark();
      paintHud();
    }

    function move(delta) {
      if (!s.items.length || (delta > 0 && s.cursor === s.items.length - 1)) {
        // At the end (or nothing yet): scroll on so the page loads more.
        if (delta > 0) {
          window.scrollBy({ top: Math.round(innerHeight * 0.8), behavior: "instant" });
          s.note = "Loading more…";
          paintHud();
          scheduleRescan(150);
        }
        return;
      }
      setCursor(s.cursor + delta);
    }

    function rescan() {
      clearTimeout(s.rescanTimer);
      s.rescanTimer = null;
      s.lastScan = Date.now();
      const keep = current();
      // The one above it: where the cursor goes if this one is replaced —
      // a "N more replies" / "View more comments" button, once what it
      // loads comes in (the new comments then start right below).
      const above = s.items[s.cursor - 1] || null;
      const hadNone = !s.items.length;
      s.items = collectItems();
      const at = keep ? s.items.indexOf(keep) : -1;
      const aboveAt = above && keep && !keep.isConnected ? s.items.indexOf(above) : -1;
      if (at >= 0) s.cursor = at;
      else if (aboveAt >= 0) s.cursor = aboveAt;
      else if (keep && s.items.length) {
        // It went away (its replies were hidden): the nearest one above.
        let before = -1;
        s.items.forEach((el, i) => {
          if (el.compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_FOLLOWING) before = i;
        });
        s.cursor = Math.max(0, before);
      } else if (hadNone && s.items.length) {
        const first = s.items.findIndex((el) => el.getBoundingClientRect().bottom > 0);
        s.cursor = Math.max(0, first);
        s.note = "";
      } else s.cursor = Math.max(0, Math.min(s.cursor, s.items.length - 1));
      if (s.note === "Loading more…" && s.items.length) s.note = "";
      if (landOnLoaded()) return;
      placeMark();
      paintHud();
    }

    // A button that's an item of its own and loads more in its place
    // ("2 more replies", "View more comments", old Reddit's "load more
    // comments"): no items inside it, and its text is just its button's.
    function isLoadButton(el) {
      if (!el || el.querySelector(itemSelector)) return false;
      const text = textOf(el);
      if (!text || text.length > 80) return false;
      if (el.matches("button, a")) return true;
      return deepQueryAll(el, "button, a, [role=button]").some((b) => textOf(b) === text);
    }

    // Clicking one: "above" moves the outline to the one just above it now
    // (when it's the outlined one — from a comment, its own e, the outline
    // stays on the comment); "first" waits for what it loads and goes to
    // the first of those.
    function loadingFrom(button, item) {
      if (!isLoadButton(button)) return;
      const at = s.items.indexOf(button);
      if (at < 0) return;
      if (mode.afterLoad === "first") {
        s.expect = { button, before: new Set(s.items), anchor: s.items[at - 1] || null, until: Date.now() + 15000 };
      } else if (button === item && at > 0) {
        setCursor(at - 1);
      }
    }

    // "first": once the button has gone, the first new one after the one
    // that was above it.
    function landOnLoaded() {
      const e = s.expect;
      if (!e) return false;
      if (Date.now() > e.until) {
        s.expect = null;
        return false;
      }
      if (e.button.isConnected && s.items.includes(e.button)) return false;
      const after = (el) => !e.anchor || !e.anchor.isConnected || !!(e.anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      const at = s.items.findIndex((el) => !e.before.has(el) && after(el));
      if (at < 0) return false;
      s.expect = null;
      setCursor(at);
      return true;
    }

    function scheduleRescan(wait) {
      if (s.closed || s.rescanTimer) return;
      s.rescanTimer = setTimeout(rescan, wait ?? Math.max(0, 500 - (Date.now() - s.lastScan)));
    }

    const observer = new MutationObserver(() => {
      if (!s.list) scheduleRescan();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    // ---- Actions ----
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function waitForEditable(item) {
      const scopes = [];
      for (let n = item, depth = 0; n && depth < 4; n = composedParent(n), depth++) scopes.push(n);
      for (let tries = 0; tries < 30; tries++) {
        await sleep(100);
        const active = deepActiveElement();
        if (isEditable(active)) return active;
        for (const scope of scopes) {
          const box = deepQueryAll(scope, "textarea, input, [contenteditable]:not([contenteditable=false])").find((el) => {
            const o = owner(el);
            return isEditable(el) && hasBox(el) && (!o || o === item);
          });
          if (box) return box;
        }
      }
      return null;
    }

    function linkOf(el) {
      return closestComposed(el, "a[href]");
    }

    async function runAction(action) {
      const item = current();
      if (!item || !item.isConnected) {
        s.note = "Nothing outlined";
        return paintHud();
      }
      if (s.busy) return;
      s.busy = true;
      try {
        let missing = "";
        for (const steps of action.alternatives || [action.steps]) {
          missing = await runSteps(action, item, steps);
          if (!missing) break;
        }
        if (missing && !s.closed) note(`Nothing matching ${missing} in this one`);
      } finally {
        s.busy = false;
        // What it did may show or hide items (replies opening is often
        // just an attribute flip, which the observer doesn't watch).
        if (s.list && !s.closed) setTimeout(() => s.list && s.list.refresh?.(), 200);
        else if (!s.closed) setTimeout(rescan, 300);
      }
    }

    // → "" when it ran (or ended the mode), else the target it couldn't
    // find, so runAction can try the next alternative.
    async function runSteps(action, item, steps) {
      for (const step of steps) {
        if (s.closed) return "";
        if (step.verb === "wait") {
          await sleep(step.ms);
          continue;
        }
        if (step.verb === "run") {
          opts.runCommandLine(step.line);
          continue;
        }
        const el = step.target ? findTarget(item, step.target) : item;
        if (!el) return step.source;
        if (step.verb === "click") {
          loadingFrom(owner(el) || item, item);
          await clickAndCheck(el, action);
        } else if (step.verb === "toggle-attr") {
          if (el.hasAttribute(step.attr)) el.removeAttribute(step.attr);
          else el.setAttribute(step.attr, "");
          note(`${action.description} ✓`);
        } else if (step.verb === "copy") {
          const text = step.target ? textOf(el) : labelOf(item);
          opts.copyText(text);
          note(`Copied ${text.length} characters`);
        } else if (step.verb === "open-tab") {
          const link = linkOf(el);
          if (!link) {
            note("That isn't a link");
            return "";
          }
          // http(s) only (background.js's pageLinkOk() refuses the rest anyway).
          if (!/^https?:/.test(link.href)) {
            note("Only http and https links open in a background tab");
            return "";
          }
          opts.send({ type: "vimscope:open_background_tab", url: link.href });
          note("Opened in a background tab");
        } else if (step.verb === "open") {
          const link = linkOf(el) || el;
          close();
          opts.simulateClick(link);
          return "";
        } else if (step.verb === "focus") {
          close();
          el.focus();
          return "";
        } else if (step.verb === "edit") {
          close();
          focusAtEnd(el);
          return "";
        } else if (step.verb === "type") {
          opts.simulateClick(el);
          note(`${action.description}…`);
          const box = await waitForEditable(item);
          if (s.closed) return "";
          if (!box) {
            note("No text box turned up to type in");
            return "";
          }
          close();
          box.focus();
          opts.notify?.("Typing — Esc leaves the box");
          return "";
        }
      }
      return "";
    }

    // A toggle (aria-pressed / aria-expanded / details open) that didn't
    // change from the full pointer sequence gets one plain click — some
    // sites flip on pointerdown and again on click, ending where they began.
    function toggleState(el) {
      const pressed = el.getAttribute("aria-pressed");
      if (pressed !== null) return "pressed:" + pressed;
      const expanded = el.getAttribute("aria-expanded");
      if (expanded !== null) return "expanded:" + expanded;
      const details = el.tagName === "SUMMARY" ? el.parentElement : null;
      if (details && details.tagName === "DETAILS") return "open:" + details.open;
      return null;
    }

    async function clickAndCheck(el, action) {
      if (el.disabled || el.getAttribute("aria-disabled") === "true") {
        const archived = closestComposed(el, "[comment-archived], [archived], .archived");
        note(`${action.description}: the site has that button switched off${archived ? " — the thread is archived" : ""}`);
        return;
      }
      const before = toggleState(el);
      opts.simulateClick(el);
      if (before === null) {
        note(`${action.description} ✓`);
        await sleep(120);
        return;
      }
      for (let t = 0; t < 6 && el.isConnected && toggleState(el) === before; t++) await sleep(50);
      if (el.isConnected && toggleState(el) === before) {
        el.click();
        await sleep(200);
      }
      const after = el.isConnected ? toggleState(el) : "gone";
      note(after === before ? `${action.description}: clicked, but it didn't change (gy copies what I see)` : `${action.description} ✓`);
    }

    // gy: what this mode sees in the outlined item — its markup (shadow
    // roots included) and what each action's targets match — copied, for
    // fixing a mode whose actions don't land.
    function describe(el) {
      if (!el || el.nodeType !== 1) return String(el);
      const attrs = [...el.attributes]
        .filter((a) => a.name !== "style" && !/^(d|points|viewBox|xmlns.*)$/.test(a.name))
        .map((a) => (a.value && a.value.length < 70 ? `${a.name}="${a.value}"` : a.value ? `${a.name}="…"` : a.name))
        .join(" ");
      return `<${el.localName}${attrs ? " " + attrs : ""}>`;
    }

    function copyDebug() {
      const item = current();
      if (!item) return note("Nothing outlined");
      const out = [`vimscope site mode "${mode.name}" on ${location.href}`, `items: ${itemSelector}`, ""];
      const walk = (n, depth) => {
        if (out.length > 600 || depth > 14) return;
        const pad = "  ".repeat(depth);
        if (n !== item && n.matches?.(itemSelector)) {
          out.push(pad + describe(n) + "  [a nested item — skipped]");
          return;
        }
        if (n.nodeType === 1) {
          if (/^(svg|path|style|script|template)$/i.test(n.localName)) {
            out.push(pad + describe(n) + (n.localName === "svg" ? "" : "  …"));
            return;
          }
          const own = [...n.childNodes].filter((c) => c.nodeType === 3 && c.data.trim()).map((c) => c.data.trim()).join(" ");
          out.push(pad + describe(n) + (own ? `  "${own.slice(0, 60)}"` : ""));
          const sr = shadowOf(n);
          if (sr) {
            out.push(pad + `  #shadow-root (${n.shadowRoot ? "open" : "closed"})`);
            for (const c of sr.children) walk(c, depth + 2);
          }
          for (const c of n.children) walk(c, depth + 1);
        }
      };
      walk(item, 0);
      out.push("", "own part (outline):", JSON.stringify(ownRect(item)));
      for (const action of actions) {
        out.push("", `action ${action.key} (${action.description}):`);
        (action.alternatives || [action.steps]).forEach((steps, ai) => {
          for (const step of steps) {
            if (!step.target) continue;
            const el = findTarget(item, step.target);
            out.push(`  alt ${ai + 1} ${step.verb} ${step.source}`);
            out.push(`    → ${el ? describe(el) + ` box:${hasBox(el)} inOwnPart:${inside(el, ownRect(item))} owner:${owner(el) === item ? "this item" : owner(el) ? "another item" : "none"} state:${toggleState(el)}` : "nothing"}`);
          }
        });
      }
      opts.copyText(out.join("\n"));
      note("Copied what vimscope sees in this one — paste it to fix the mode");
    }

    function note(text) {
      s.note = text;
      if (s.list) s.list.notice?.(text);
      else paintHud();
    }

    // ---- List view (Tab) ----
    function openList() {
      const keep = current();
      s.list = opts.openList({
        title: mode.name,
        countLabel: "items",
        emptyText: "None on the page yet — Tab, then j, scrolls down to load them",
        help: [actionLegend(), "Enter/Tab show it on the page", "n/N wrap", "/ search", ". hide", "q close"].filter(Boolean).join(" · "),
        startEl: keep,
        rectOf: (el) => ownRect(el),
        collect: () => collectItems().map((el) => ({ el, kind: "item", text: labelOf(el), url: "" })),
        handleKey(event, item) {
          const token = opts.tokenFromEvent(event);
          if (item) s.cursor = Math.max(0, s.items.indexOf(item.el));
          const action = actionByKey.get(token);
          if (action && item) {
            s.items = collectItems();
            s.cursor = Math.max(0, s.items.indexOf(item.el));
            runAction(action);
            return true;
          }
          if (token === "Tab" || token === "Enter") {
            backToPage(item && item.el);
            return true;
          }
          return false;
        },
        onClose() {
          s.list = null;
          if (!s.switching) close();
        }
      });
      placeMark();
      hud.style.display = "none";
    }

    function backToPage(el) {
      s.switching = true;
      s.list?.close();
      s.switching = false;
      s.list = null;
      hud.style.display = "";
      s.items = collectItems();
      const at = el ? s.items.indexOf(el) : -1;
      setCursor(at >= 0 ? at : s.cursor);
    }

    // ---- ? : the mode's keys, all rebindable ----
    let keysEl = null;
    const keysState = { cursor: 0, recording: null, msg: "", pendingG: false };

    // Rows: the actions, then the built-in keys.
    function keyRows() {
      return [
        ...actions.map((a) => ({ kind: "action", action: a, key: a.key, what: a.description })),
        ...BUILTINS.filter((b) => !b.text || textRoot).map((b) => ({ kind: "builtin", builtin: b, key: builtinKey(b) || "(none)", what: b.label })),
        ...FIXED_KEYS.map(([key, what]) => ({ kind: "fixed", key, what }))
      ];
    }

    function openKeys() {
      if (keysEl) return closeKeys();
      keysEl = document.createElement("div");
      keysEl.className = "keys-panel";
      shadow.append(keysEl);
      keysState.cursor = 0;
      keysState.recording = null;
      keysState.msg = "";
      paintKeys();
    }

    function closeKeys() {
      keysEl?.remove();
      keysEl = null;
    }

    function keyRow(key, what, cls) {
      const row = document.createElement("div");
      row.className = "row" + (cls ? " " + cls : "");
      const k = document.createElement("span");
      k.className = "k";
      k.textContent = key;
      const d = document.createElement("span");
      d.className = "d";
      d.textContent = what;
      row.append(k, d);
      return row;
    }

    function paintKeys() {
      if (!keysEl) return;
      keysEl.replaceChildren();
      const head = (text) => {
        const h = document.createElement("h3");
        h.textContent = text;
        keysEl.append(h);
      };
      const rows = keyRows();
      head(`${mode.name} — actions`);
      rows.forEach((r, i) => {
        if (i === actions.length) head("moving and the rest");
        if (r.kind === "fixed" && rows[i - 1]?.kind !== "fixed") head("fixed — can't be rebound");
        const sel = i === keysState.cursor;
        const key = sel && keysState.recording ? (keysState.recording.join(" ") || "press keys…") + " ⏎" : r.key;
        const row = keyRow(key, r.what, [sel ? "sel" : "", r.kind === "fixed" ? "fixed" : ""].filter(Boolean).join(" "));
        keysEl.append(row);
        if (sel) requestAnimationFrame(() => row.scrollIntoView?.({ block: "nearest" }));
      });
      if (keysState.msg) {
        const msg = document.createElement("div");
        msg.className = "msg";
        msg.textContent = keysState.msg;
        keysEl.append(msg);
      }
      const foot = document.createElement("div");
      foot.className = "foot";
      foot.textContent = opts.saveMode
        ? keysState.recording
          ? "type the key (or keys, for a sequence like g g) · Enter saves · Backspace undoes one · Esc cancels"
          : "j/k gg G Ctrl+d/u move · Enter or c rebinds · d unbinds a built-in · o edits the steps on the keybindings page · ? / q / Esc close"
        : "a built-in mode: its keys are fixed · ? / q / Esc close";
      keysEl.append(foot);
    }

    // Why a binding can't be had, or "".
    function bindingProblem(tokens, row) {
      if (!tokens.length) return "type a key first";
      if (/^[1-9]$/.test(tokens[0])) return "a digit first is a count (5j)";
      if (tokens.includes("Escape")) return "Esc always leaves";
      if (row.kind === "action" && tokens.length > 1) return "an action's key is one key";
      for (const b of bindings) {
        const same = row.kind === "action" ? b.action === row.action : b.builtin === row.builtin.name;
        if (same) continue;
        const n = Math.min(b.tokens.length, tokens.length);
        if (b.tokens.slice(0, n).join(" ") !== tokens.slice(0, n).join(" ")) continue;
        const who = b.action ? b.action.description : BUILTINS.find((x) => x.name === b.builtin).label;
        return b.tokens.length === tokens.length ? `${tokens.join(" ")} is already "${who}"` : `clashes with ${b.tokens.join(" ")} ("${who}")`;
      }
      return "";
    }

    function saveBinding(row, tokens) {
      const binding = tokens.join(" ");
      if (row.kind === "action") {
        setActions(rebindAction(mode.actions, row.action.line, binding));
        opts.saveMode({ actions: mode.actions });
      } else {
        const keys = { ...mode.keys };
        if (binding === row.builtin.key) delete keys[row.builtin.name];
        else keys[row.builtin.name] = binding;
        mode.keys = keys;
        rebuildBindings();
        opts.saveMode({ keys });
      }
      paintHud();
      return `${row.what} is now ${binding || "unbound"} — saved`;
    }

    function handleKeysKey(event) {
      const k = event.key;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return;
      const token = opts.tokenFromEvent(event);
      const rows = keyRows();
      const row = rows[keysState.cursor];
      if (keysState.recording) {
        if (k === "Escape") {
          keysState.recording = null;
          keysState.msg = "";
        } else if (k === "Backspace") keysState.recording.pop();
        else if (k === "Enter") {
          const tokens = keysState.recording;
          const problem = bindingProblem(tokens, row);
          if (problem) keysState.msg = problem;
          else {
            keysState.recording = null;
            keysState.msg = saveBinding(row, tokens);
          }
        } else keysState.recording.push(token);
        return paintKeys();
      }
      if (k === "Escape" || token === builtinKey(BUILTINS.find((b) => b.name === "keys")) || k === "?" || k === "q") return closeKeys();
      const pendingG = keysState.pendingG;
      keysState.pendingG = false;
      const half = Math.max(1, Math.floor((keysEl.clientHeight || 300) / 2 / 21));
      const go = (i) => (keysState.cursor = Math.max(0, Math.min(rows.length - 1, i)));
      if (k === "j" || k === "ArrowDown") go(keysState.cursor + 1);
      else if (k === "k" || k === "ArrowUp") go(keysState.cursor - 1);
      else if (k === "g" && !event.ctrlKey) {
        if (!pendingG) {
          keysState.pendingG = true;
          return;
        }
        go(0);
      } else if (k === "G" || k === "End") go(rows.length - 1);
      else if (k === "Home") go(0);
      else if (event.ctrlKey && (k === "d" || k === "f")) go(keysState.cursor + (k === "f" ? half * 2 : half));
      else if (event.ctrlKey && (k === "u" || k === "b")) go(keysState.cursor - (k === "b" ? half * 2 : half));
      else if (k === "PageDown") go(keysState.cursor + half * 2);
      else if (k === "PageUp") go(keysState.cursor - half * 2);
      else if (row && row.kind === "fixed" && (k === "Enter" || k === "c" || k === "d")) keysState.msg = `${row.key} is fixed — it can't be rebound`;
      else if ((k === "Enter" || k === "c") && opts.saveMode && row) {
        keysState.recording = [];
        keysState.msg = "";
      } else if (k === "d" && opts.saveMode && row && row.kind === "builtin") {
        keysState.msg = saveBinding(row, []);
      } else if (k === "o" && opts.saveMode) {
        opts.send({ type: "vimscope:open_keybindings", hash: "site-modes" });
        return closeKeys();
      }
      paintKeys();
    }

    // { } [ ]: threads. The top of an item's thread is the outermost
    // mode.thread (or item) around it — Reddit nests replies inside their
    // comment; YouTube wraps a comment and its replies (and, in its newer
    // markup, each reply again) in thread renderers.
    const holds = (outer, el) => {
      for (let n = el; n; n = composedParent(n)) if (n === outer) return true;
      return false;
    };
    const threadSel = () => (mode.thread ? `${mode.thread}, ${itemSelector}` : itemSelector);
    function topOf(el) {
      let top = el;
      const sel = threadSel();
      for (let n = composedParent(el); n; n = composedParent(n)) if (n.matches?.(sel)) top = n;
      return top;
    }
    // What an item is one of: the comment it replies to (its closest
    // thread / item around it, past its own thread wrapper — a wrapper
    // whose first item is this one). null for a top-level one.
    function levelOf(el, firsts = new Map()) {
      const sel = threadSel();
      for (let n = composedParent(el); n; n = composedParent(n)) {
        if (!n.matches?.(sel)) continue;
        if (n.matches(itemSelector)) return n;
        if (!firsts.has(n)) firsts.set(n, s.items.find((x) => holds(n, x)));
        if (firsts.get(n) !== el) return n;
      }
      return null;
    }

    function nextThread(n) {
      let i = s.cursor;
      for (let step = 0; step < n; step++) {
        const top = topOf(s.items[i]);
        let j = i + 1;
        while (j < s.items.length && holds(top, s.items[j])) j++;
        if (j >= s.items.length) {
          if (step === 0) {
            // The last thread so far: scroll on so the page loads more
            // (the cursor stays; } again goes on once they're in).
            window.scrollBy({ top: Math.round(innerHeight * 0.8), behavior: "instant" });
            s.note = "Loading more…";
            paintHud();
            scheduleRescan(150);
            return;
          }
          break;
        }
        i = j;
      }
      setCursor(i);
    }

    function prevThread(n) {
      let i = s.cursor;
      for (let step = 0; step < n; step++) {
        const top = topOf(s.items[i]);
        const first = s.items.findIndex((el) => holds(top, el));
        if (first >= 0 && first < i) {
          // Inside a thread: its top first, as vim's { goes to the start.
          i = first;
          continue;
        }
        if (i === 0) break;
        const prevTop = topOf(s.items[i - 1]);
        const at = s.items.findIndex((el) => holds(prevTop, el));
        i = at >= 0 ? at : i - 1;
      }
      setCursor(i, i === s.cursor ? "First thread" : "");
    }

    function sibling(delta, n) {
      let i = s.cursor;
      for (let step = 0; step < n; step++) {
        const firsts = new Map();
        const level = levelOf(s.items[i], firsts);
        let j = i + delta;
        while (j >= 0 && j < s.items.length && levelOf(s.items[j], firsts) !== level) {
          // Out of the comment these reply to: no more at this level.
          if (level && !holds(level, s.items[j])) {
            j = -1;
            break;
          }
          j += delta;
        }
        if (j < 0 || j >= s.items.length) {
          if (step === 0) return note(delta > 0 ? "Last one at this level" : "First one at this level");
          break;
        }
        i = j;
      }
      setCursor(i);
    }

    // y: copy, with a flash of yellow on what was copied.
    function flash() {
      mark.classList.remove("flash");
      void mark.offsetWidth;
      mark.classList.add("flash");
      setTimeout(() => mark.classList.remove("flash"), 450);
    }

    function runBuiltin(name, n) {
      const len = s.items.length;
      switch (name) {
        case "down":
          return move(n);
        case "up":
          return move(-n);
        case "nextWrap":
        case "prevWrap":
          if (!len) return;
          return setCursor((((s.cursor + (name === "nextWrap" ? n : -n)) % len) + len) % len);
        case "nextThread":
          return len ? nextThread(n) : move(1);
        case "prevThread":
          return len && prevThread(n);
        case "nextSibling":
          return len && sibling(1, n);
        case "prevSibling":
          return len && sibling(-1, n);
        case "first":
          return setCursor(0);
        case "last":
          return setCursor(len - 1);
        case "normal":
          return startVisualHere("normal");
        case "visual":
          return startVisualHere("char");
        case "visualLine":
          return startVisualHere("line");
        case "copy": {
          const item = current();
          if (!item) return;
          const text = labelOf(item);
          opts.copyText(text);
          flash();
          return note(`Copied ${text.length} characters`);
        }
        case "debug":
          return copyDebug();
        case "list":
          return openList();
        case "keys":
          return openKeys();
        case "leave":
          return close();
      }
    }

    // ---- Keys ----
    function handleKey(event) {
      if (s.closed) return;
      if (keysEl && !s.list) {
        event.preventDefault();
        event.stopPropagation();
        return handleKeysKey(event);
      }
      if (s.list) return s.list.handleKey(event);
      event.preventDefault();
      event.stopPropagation();
      const k = event.key;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      if (k === "Escape") return close();
      if (!s.seq.length && plain && /^[0-9]$/.test(k) && (s.count || k !== "0")) {
        s.count += k;
        return;
      }
      const token = opts.tokenFromEvent(event);
      const seq = [...s.seq, token];
      const starts = (b, t) => t.every((x, i) => b.tokens[i] === x);
      let exact = bindings.find((b) => b.tokens.length === seq.length && starts(b, seq));
      const longer = bindings.some((b) => b.tokens.length > seq.length && starts(b, seq));
      if (!exact && longer) {
        s.seq = seq;
        return;
      }
      s.seq = [];
      // A sequence that went nowhere: try this key on its own.
      if (!exact && seq.length > 1) {
        exact = bindings.find((b) => b.tokens.length === 1 && b.tokens[0] === token);
        if (!exact && bindings.some((b) => b.tokens.length > 1 && b.tokens[0] === token)) {
          s.seq = [token];
          return;
        }
      }
      const n = s.count ? Math.min(parseInt(s.count, 10), 999) : 1;
      s.count = "";
      if (exact && exact.action) return runAction(exact.action);
      if (exact) return runBuiltin(exact.builtin, n);
      if (k === "ArrowDown") return move(n);
      if (k === "ArrowUp") return move(-n);
      if (k === "Home") return setCursor(0);
      if (k === "End") return setCursor(s.items.length - 1);
      // Ctrl+d / Ctrl+u and the like, from page-nav's scroll keys (single
      // steps are left to this mode's own keys, which may be rebound).
      const result = opts.resolveMove ? opts.resolveMove(event) : null;
      if (!result || result.pending || !result.delta || Math.abs(result.delta) < 2) return;
      move(result.delta * n);
    }

    // The one to start on: where this mode was last on this page (if the
    // mode says so and it's still there), else the one nearest the middle
    // of the window.
    function startIndex() {
      if (!s.items.length) return 0;
      if (mode.start !== "middle") {
        const last = lastItems.get(lastKey)?.deref();
        const at = last && last.isConnected ? s.items.indexOf(last) : -1;
        if (at >= 0) return at;
      }
      // Input boxes: the first one on screen.
      if (rawMode === INPUTS_MODE) return Math.max(0, s.items.findIndex((el) => el.getBoundingClientRect().bottom > 0));
      const mid = innerHeight / 2;
      let best = 0;
      let bestDist = Infinity;
      s.items.forEach((el, i) => {
        const r = ownRect(el);
        if (r.bottom < 0 || r.top > innerHeight) {
          // Off screen: only if nothing is on it.
          const d = 1e6 + Math.min(Math.abs(r.top), Math.abs(r.bottom));
          if (d < bestDist) [best, bestDist] = [i, d];
          return;
        }
        const d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (d < bestDist) [best, bestDist] = [i, d];
      });
      return best;
    }

    function remember() {
      const item = current();
      if (item && typeof WeakRef === "function") lastItems.set(lastKey, new WeakRef(item));
    }

    function close() {
      if (s.closed) return;
      remember();
      s.closed = true;
      closeKeys();
      observer.disconnect();
      clearTimeout(s.rescanTimer);
      cancelAnimationFrame(s.frame);
      if (s.list) {
        s.switching = true;
        s.list.close();
      }
      host.remove();
      opts.onClose();
    }

    s.items = collectItems();
    s.lastScan = Date.now();
    s.cursor = startIndex();
    if (s.items.length) {
      // Already on screen: don't jump; otherwise bring it into view.
      const r = ownRect(current());
      if (r.top < 0 || r.top > innerHeight - 40) scrollToItem(current());
    }
    placeMark();
    paintHud();
    track();
    if (mode.view === "list") openList();

    return {
      handleKey,
      close,
      isOpen: () => !s.closed,
      // For tests.
      get items() {
        return s.items;
      },
      get current() {
        return current();
      },
      get listOpen() {
        return !!s.list;
      },
      get flashing() {
        return mark.classList.contains("flash");
      },
      get hudText() {
        return hud.textContent;
      }
    };
  }

  globalThis.VimscopeSiteModes = {
    STORAGE_KEY,
    PRESETS,
    BUILTINS,
    VERBS,
    INPUTS_MODE,
    normalize,
    load,
    clean,
    parseActions,
    modeErrors,
    matchesLocation,
    start
  };
})();
