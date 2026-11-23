(function () {
  // The ? keys panel — every key set Vimscope has, listed and rebindable
  // from the keyboard, in one place. Opened by ? inside the picker (on
  // that picker mode's keys) and by ? on a page (on the page-navigation
  // keys); h inside it switches to any other set:
  //
  //   tabs       tabs mode's keys            (picker-keymap.js)
  //   bookmarks  bookmarks mode's keys       (picker-keymap.js)
  //   shared     the actions both picker modes have — one edit sets both
  //   page       page navigation + vomnibar  (page-nav-keymap.js)
  //   triggers   the bare keys that open the picker from a page
  //
  // Everything saves straight to chrome.storage, the same keys
  // keybindings.html edits; picker.js, page-nav.js, global-hotkeys.js and
  // keybindings.html all pick changes up through storage.onChanged.
  //
  // The panel owns no keydown listener: its host (picker.js's handleKey(),
  // page-nav.js's handleModalKey()) hands it every keydown while it's
  // open. Moving through the list uses the host's own bindings — the host
  // passes resolveMove(event), so a remapped j/k/gg/G still moves here —
  // plus the arrow keys, which always work.
  //
  // Loaded as a content script (manifest + background.js's executeScript
  // backstop, so it can run twice in one tab — hence the guard) and by the
  // extension pages that host the picker (popup.html, blank.html).
  if (globalThis.VimscopeKeysPanel) return;

  const COMMIT_DELAY_MS = 800; // sequence recording: save once you pause
  const TRIGGER_LABELS = {
    vimscopeGlobalKeyTabs: "Open the tabs picker",
    vimscopeGlobalKeySearch: "Open the tabs picker, straight into fuzzy search",
    vimscopeGlobalKeyBookmarks: "Open the bookmarks picker",
    vimscopeGlobalKeyBookmarkPage: "Bookmark this page (choose a folder)"
  };
  // Shared rows whose two modes word the action differently.
  const SHARED_LABELS = {
    historyBack: "Back through history (tabs: tab history · bookmarks: jump history)",
    historyForward: "Forward through history (tabs: tab history · bookmarks: jump history)",
    jumpHints: "Jump hints: label every row, type one to open it",
    keymapPanel: "Show and rebind keys (this panel)"
  };

  function pk() {
    return globalThis.VimscopePickerKeymap;
  }
  function nk() {
    return globalThis.VimscopePageNavKeymap;
  }

  // keybindings.js's formatBinding(): the "KEY" / "Mod+Mod+KEY" format
  // global-hotkeys.js matches the picker triggers with.
  function triggerFromEvent(event) {
    const parts = [];
    if (event.ctrlKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey && (parts.length || event.metaKey)) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");
    parts.push(parts.length ? event.key.toUpperCase() : event.key);
    return parts.join("+");
  }

  // --- The key sets -----------------------------------------------------
  //
  // Each: title, blurb (for the h menu), rows(state) → [{ name, group,
  // label }], load() → state, show(state, name) → { text, warn, changed },
  // warnings(state) → [text], record: "single" | "sequence" | "trigger",
  // and set(state, name, binding) / reset(state, name) / unbind(state,
  // name) → Promise<{ state, notice }>.

  // Tabs or bookmarks mode. The state also carries the other picker
  // mode's keymap (otherKeymap), for the "shared with …" badge: an action
  // both modes have, currently on the same key in both — rebinding it here
  // alone splits them, and the panel says so.
  function pickerMode(mode, title, blurb) {
    const other = mode === "tabs" ? "bookmarks" : mode === "bookmarks" ? "tabs" : null;
    const otherTitle = other === "tabs" ? "Tabs mode" : "Bookmarks mode";
    const sharedWith = (state, name) => {
      const binding = state.keymap[name];
      return binding && state.otherKeymap && state.otherKeymap[name] === binding ? otherTitle : null;
    };
    return {
      title,
      blurb,
      record: "single",
      rows: () => pk().MODES[mode],
      async load() {
        const [own, theirs] = await Promise.all([pk().loadKeymap(mode), other ? pk().loadKeymap(other) : null]);
        return { ...own, otherKeymap: theirs ? theirs.keymap : null };
      },
      show(state, name) {
        const binding = state.keymap[name];
        const def = pk().defaultKeymap(mode)[name];
        const conflicted = pk()
          .findConflicts(mode, state.keymap, state.order)
          .some((c) => c.names.includes(name));
        return {
          text: binding || "(unbound)",
          warn: conflicted,
          unbound: !binding,
          changed: binding !== def,
          def,
          sharedWith: sharedWith(state, name)
        };
      },
      warnings(state) {
        const label = (name) => pk().MODES[mode].find((a) => a.name === name).label;
        return pk()
          .findConflicts(mode, state.keymap, state.order)
          .map(({ token, names, winner }) => {
            const others = names.filter((n) => n !== winner).map((n) => `"${label(n)}"`);
            return `${token} is bound to "${label(winner)}" and ${others.join(", ")} — "${label(winner)}" (bound last) runs.`;
          });
      },
      async set(state, name, token) {
        const others = pk().MODES[mode].filter((a) => a.name !== name && token && state.keymap[a.name] === token);
        const wasShared = sharedWith(state, name);
        const next = {
          ...state,
          keymap: { ...state.keymap, [name]: token },
          order: [...state.order.filter((n) => n !== name), name]
        };
        await pk().saveModeKeymap(mode, next.keymap, next.order);
        const notices = [];
        if (others.length) {
          notices.push(`${token} is also bound to ${others.map((a) => `"${a.label}"`).join(", ")} — this one wins for now, since it was bound last.`);
        }
        if (wasShared && token !== state.keymap[name]) {
          notices.push(
            `This was shared with ${otherTitle}, which keeps ${state.otherKeymap[name]} — the two modes now differ. Shared picker keys changes both at once.`
          );
        }
        return { state: next, notice: notices.join("\n") };
      },
      reset(state, name) {
        return this.set(state, name, pk().defaultKeymap(mode)[name]);
      },
      unbind(state, name) {
        return this.set(state, name, "");
      }
    };
  }

  function sharedNames() {
    const bookmarks = new Set(pk().MODES.bookmarks.map((a) => a.name));
    return pk().MODES.tabs.filter((a) => bookmarks.has(a.name));
  }

  const SETS = {
    tabs: pickerMode("tabs", "Tabs mode keys", "Keys inside the tabs picker"),
    bookmarks: pickerMode("bookmarks", "Bookmarks mode keys", "Keys inside the bookmarks picker"),
    marks: pickerMode("marks", "Marks list keys", "Keys inside a page's M marks list"),
    stamps: pickerMode("stamps", "Video timestamps keys", "Keys inside a page's timestamps menu (list and timeline)"),
    shared: {
      title: "Shared picker keys",
      blurb: "Keys both picker modes have — one edit sets both",
      record: "single",
      rows: () => sharedNames().map((a) => ({ ...a, label: SHARED_LABELS[a.name] || a.label })),
      async load() {
        const [tabs, bookmarks] = await Promise.all([pk().loadKeymap("tabs"), pk().loadKeymap("bookmarks")]);
        return { tabs, bookmarks };
      },
      show(state, name) {
        const t = state.tabs.keymap[name];
        const b = state.bookmarks.keymap[name];
        const def = pk().defaultKeymap("tabs")[name];
        const conflicted = ["tabs", "bookmarks"].some((m) =>
          pk()
            .findConflicts(m, state[m].keymap, state[m].order)
            .some((c) => c.names.includes(name))
        );
        const text = t === b ? t || "(unbound)" : `${t || "—"} (tabs) · ${b || "—"} (bookmarks)`;
        return { text, warn: conflicted || t !== b, unbound: !t && !b, changed: t !== def || b !== def, def };
      },
      warnings(state) {
        return ["tabs", "bookmarks"].flatMap((m) =>
          SETS[m].warnings(state[m]).map((text) => `${m === "tabs" ? "Tabs" : "Bookmarks"} mode: ${text}`)
        );
      },
      async set(state, name, token) {
        // One after the other: saveModeKeymap() reads, edits and writes
        // the whole stored keymap, so two at once would lose one.
        const tabs = await SETS.tabs.set(state.tabs, name, token);
        const bookmarks = await SETS.bookmarks.set(state.bookmarks, name, token);
        const notice = [tabs.notice && `Tabs mode: ${tabs.notice}`, bookmarks.notice && `Bookmarks mode: ${bookmarks.notice}`]
          .filter(Boolean)
          .join("\n");
        return { state: { tabs: tabs.state, bookmarks: bookmarks.state }, notice };
      },
      reset(state, name) {
        return this.set(state, name, pk().defaultKeymap("tabs")[name]);
      },
      unbind(state, name) {
        return this.set(state, name, "");
      }
    },
    page: {
      title: "Page navigation keys",
      blurb: "Scrolling, link hints, tabs, find, visual mode and the vomnibar — with the picker closed",
      record: "sequence",
      rows: () => nk().ACTIONS,
      async load() {
        const triggerKeys = Object.keys(nk().PICKER_TRIGGER_DEFAULTS);
        const result = await chrome.storage.local.get([nk().KEYMAP_KEY, ...triggerKeys]);
        return {
          keymap: nk().resolveKeymap(result[nk().KEYMAP_KEY]),
          triggerValues: triggerKeys.map((k) => result[k] || nk().PICKER_TRIGGER_DEFAULTS[k])
        };
      },
      show(state, name) {
        const binding = state.keymap[name];
        const def = nk().defaultKeymap()[name];
        const warned = nk()
          .keymapWarnings(state.keymap, state.triggerValues)
          .some((w) => w.names.includes(name));
        return { text: binding || "(unbound)", warn: warned, unbound: !binding, changed: binding !== def, def: def || "none" };
      },
      warnings(state) {
        return nk()
          .keymapWarnings(state.keymap, state.triggerValues)
          .map((w) => w.text);
      },
      async set(state, name, binding) {
        const next = { ...state, keymap: { ...state.keymap, [name]: binding } };
        await nk().saveKeymap(next.keymap);
        return { state: next, notice: "" };
      },
      reset(state, name) {
        return this.set(state, name, nk().defaultKeymap()[name]);
      },
      unbind(state, name) {
        return this.set(state, name, "");
      }
    },
    triggers: {
      title: "Opening the picker",
      blurb: "The bare keys that open Vimscope from a page",
      record: "trigger",
      rows: () =>
        Object.keys(nk().PICKER_TRIGGER_DEFAULTS).map((key) => ({ name: key, group: "From a page", label: TRIGGER_LABELS[key] || key })),
      async load() {
        const keys = Object.keys(nk().PICKER_TRIGGER_DEFAULTS);
        const result = await chrome.storage.local.get([...keys, nk().KEYMAP_KEY]);
        return {
          values: Object.fromEntries(keys.map((k) => [k, result[k] || nk().PICKER_TRIGGER_DEFAULTS[k]])),
          pageKeymap: nk().resolveKeymap(result[nk().KEYMAP_KEY])
        };
      },
      show(state, name) {
        const value = state.values[name];
        const duplicate = Object.entries(state.values).some(([k, v]) => k !== name && v === value);
        const def = nk().PICKER_TRIGGER_DEFAULTS[name];
        return { text: value, warn: duplicate, unbound: false, changed: value !== def, def };
      },
      warnings(state) {
        const out = [];
        const entries = Object.entries(state.values);
        entries.forEach(([a, va], i) => {
          for (const [b, vb] of entries.slice(i + 1)) {
            if (va === vb) out.push(`"${TRIGGER_LABELS[a]}" and "${TRIGGER_LABELS[b]}" are both ${va} — only the first one runs.`);
          }
        });
        // Checked before page navigation, so a page key starting with one
        // never fires.
        const triggers = new Set(Object.values(state.values));
        for (const action of nk().ACTIONS) {
          const first = nk().splitBinding(state.pageKeymap[action.name])[0];
          if (first && triggers.has(first)) {
            out.push(`Page key "${action.label}" (${state.pageKeymap[action.name]}) starts with ${first}, so it never fires.`);
          }
        }
        return out;
      },
      async set(state, name, value) {
        await chrome.storage.local.set({ [name]: value });
        return { state: { ...state, values: { ...state.values, [name]: value } }, notice: "" };
      },
      reset(state, name) {
        return this.set(state, name, nk().PICKER_TRIGGER_DEFAULTS[name]);
      },
      async unbind(state) {
        return { state, notice: "The keys that open the picker can't be unbound — rebind one instead (Enter), or r to reset it." };
      }
    }
  };
  // Browser-shortcut names (manifest "commands") → labels for the panel.
  const COMMAND_LABELS = {
    "open-tab-scope": "Open the tabs picker",
    "open-bookmark-scope": "Open the bookmarks picker",
    "open-tab-scope-search": "Open the tabs picker, straight into fuzzy search",
    "bookmark-current-page": "Bookmark this page (choose a folder)",
    _execute_action: "Open the toolbar popup (site list)"
  };

  SETS.browser = {
    title: "Browser shortcuts",
    blurb: "Ctrl+Shift+K and co. — work on every page, even where the overlay can't open (it pops out a window there); set in the browser",
    record: "external",
    rows: () => [],
    async load() {
      const response = await chrome.runtime.sendMessage({ type: "vimscope:get_commands" }).catch(() => null);
      return { commands: (response && response.commands) || [] };
    },
    show(state, name) {
      const command = state.commands.find((c) => c.name === name);
      const shortcut = command ? command.shortcut : "";
      return { text: shortcut || "not set", warn: !shortcut && name !== "_execute_action", unbound: !shortcut, changed: false };
    },
    warnings(state) {
      const unset = state.commands.filter((c) => !c.shortcut && c.name !== "_execute_action");
      return unset.length
        ? [
            `${unset.map((c) => `"${COMMAND_LABELS[c.name] || c.description}"`).join(", ")} ${
              unset.length === 1 ? "has" : "have"
            } no shortcut — the browser skips a suggested one that clashes with another shortcut. Enter opens the shortcuts page to set it.`
          ]
        : [];
    },
    async edit() {
      await chrome.runtime.sendMessage({ type: "vimscope:open_shortcuts_page" }).catch(() => null);
      return "Opened the browser's shortcuts page (brave://extensions/shortcuts) in a new tab — set it there. Come back with h and pick this list again to see the change.";
    },
    async set(state) {
      return { state, notice: "" };
    },
    async reset(state) {
      return { state, notice: "Browser shortcuts are set on the browser's own shortcuts page — Enter opens it." };
    },
    async unbind(state) {
      return this.reset(state);
    }
  };
  // Rows come from the loaded commands, so this set lists them after load.
  SETS.browser.rowsFor = (state) =>
    state.commands.map((c) => ({ name: c.name, group: "Set in the browser", label: COMMAND_LABELS[c.name] || c.description || c.name }));

  const SET_ORDER = ["tabs", "bookmarks", "shared", "page", "triggers", "browser", "marks", "stamps"];
  // The tag each row carries in the all-keys search (/ from the h menu).
  const SET_TAGS = {
    tabs: "Tabs mode",
    bookmarks: "Bookmarks mode",
    shared: "Both picker modes",
    page: "Page navigation",
    marks: "Marks list",
    stamps: "Video timestamps",
    triggers: "Opening the picker",
    browser: "Browser shortcut"
  };

  // The all-keys search's rows: every set's, in menu order. An action both
  // picker modes have appears three times — under each mode, to set them
  // apart, and under "Both picker modes", to change both — with the
  // per-mode rows badged while the two keys still match. → [{ set, action }]
  function allEntries(states) {
    return SET_ORDER.flatMap((set) => setRows(set, states[set]).map((action) => ({ set, action })));
  }

  // A set's rows — fixed for most, but the browser shortcuts are whatever
  // the browser reports, so they need the loaded state.
  function setRows(set, state) {
    return SETS[set].rowsFor ? (state ? SETS[set].rowsFor(state) : []) : SETS[set].rows();
  }

  const STYLE = `
    :host { all: initial; }
    .backdrop {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(17, 17, 27, 0.7); border-radius: inherit;
      font: 13px/1.4 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cdd6f4;
    }
    .box {
      background: #1e1e2e; border: 1px solid #45475a; border-radius: 8px; padding: 12px 14px;
      width: min(640px, 94%); max-height: 88%; display: flex; flex-direction: column;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); box-sizing: border-box;
    }
    .title, .help, .search, .notice { flex: none; }
    .title { font-weight: bold; }
    .title .crumb { font-weight: normal; opacity: 0.55; }
    .help { opacity: 0.55; font-size: 0.85em; margin: 2px 0 8px; }
    .list { overflow-y: auto; flex: 1; min-height: 0; scrollbar-width: thin; scrollbar-color: #45475a transparent; }
    .group { font-size: 0.8em; opacity: 0.55; margin: 8px 0 2px; padding: 0 6px; }
    .row { display: flex; gap: 12px; align-items: center; padding: 3px 6px; border-radius: 4px; cursor: pointer; }
    .row.active { background: #313244; }
    .label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .key { flex: none; min-width: 7em; max-width: 55%; text-align: right; color: #f9e2af; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
    .key.unbound { color: #6c7086; }
    .key.warn { color: #f38ba8; }
    .key.recording { color: #89b4fa; }
    .mode-row { padding: 6px 8px; }
    .mode-row .num { flex: none; width: 1.5em; opacity: 0.55; }
    .mode-row .blurb { display: block; font-size: 0.85em; opacity: 0.6; white-space: normal; }
    .mode-row .here { flex: none; font-size: 0.85em; color: #a6e3a1; }
    .search {
      margin: 0 0 6px; padding: 3px 6px; border: 1px solid #45475a; border-radius: 4px;
      white-space: pre; overflow: hidden; text-overflow: ellipsis;
    }
    .search.editing { border-color: #89b4fa; }
    .tag {
      flex: none; font-size: 0.75em; padding: 0 6px; border-radius: 3px;
      background: #313244; color: #a6adc8; white-space: nowrap;
    }
    .row.active .tag { background: #45475a; }
    .badge {
      flex: none; font-size: 0.75em; padding: 0 6px; border-radius: 3px;
      border: 1px solid #6c5f8d; color: #cba6f7; white-space: nowrap;
    }
    .tag.tabs { color: #89dceb; }
    .tag.bookmarks { color: #f9e2af; }
    .tag.shared { color: #cba6f7; }
    .tag.page { color: #a6e3a1; }
    .tag.triggers { color: #fab387; }
    .empty { padding: 3px 6px; opacity: 0.5; }
    .notice { font-size: 0.85em; margin-top: 8px; min-height: 1.2em; color: #f9e2af; white-space: pre-line; }
    [hidden] { display: none !important; }
  `;

  // opts: {
  //   parent      element to mount in
  //   fixed       true: cover the viewport (page); false: cover parent (picker)
  //   mode        the key set to start on (a SETS key)
  //   resolveMove (event) → { delta } | { to: "top" | "bottom" } | { pending } | { close } | null
  //   onClose     called once the panel is gone
  // }
  function open({ parent, fixed = false, mode = "tabs", resolveMove = () => null, onClose = () => {} }) {
    const host = document.createElement("div");
    host.style.cssText = `all: initial; position: ${fixed ? "fixed" : "absolute"}; inset: 0; z-index: ${
      fixed ? 2147483647 : 20
    }; border-radius: inherit;`;
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    const box = document.createElement("div");
    box.className = "box";
    const titleEl = document.createElement("div");
    titleEl.className = "title";
    const helpEl = document.createElement("div");
    helpEl.className = "help";
    const searchEl = document.createElement("div");
    searchEl.className = "search";
    const listEl = document.createElement("div");
    listEl.className = "list";
    const noticeEl = document.createElement("div");
    noticeEl.className = "notice";
    box.append(titleEl, helpEl, searchEl, listEl, noticeEl);
    backdrop.append(box);
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) close();
    });
    shadow.append(style, backdrop);
    parent.append(host);

    // view: "keys" (one set's rows) | "menu" (h: pick a set) | "all" (/
    // from the menu: every set's rows at once, searchable)
    const ui = {
      view: "keys",
      set: SETS[mode] ? mode : "tabs",
      state: null,
      allStates: null,
      cursor: 0,
      menuCursor: 0,
      query: "",
      searching: false,
      visible: [],
      recording: null, // null | [] (tokens so far, sequence mode)
      commitTimer: null,
      notice: "",
      loading: 0,
      closed: false
    };
    let rowEls = [];

    function rows() {
      return setRows(ui.set, ui.state);
    }

    // focusName: put the cursor on that action once it's loaded (the
    // all-keys search's Enter).
    async function switchTo(setName, focusName = null) {
      const seq = ++ui.loading;
      ui.set = setName;
      ui.view = "keys";
      ui.state = null;
      ui.cursor = 0;
      ui.query = "";
      ui.searching = false;
      ui.recording = null;
      ui.notice = "";
      buildRows();
      if (focusName) ui.cursor = Math.max(0, rowEls.findIndex((e) => e.action.name === focusName));
      paint();
      const state = await SETS[setName].load();
      if (ui.closed || seq !== ui.loading) return;
      ui.state = state;
      if (SETS[setName].rowsFor) {
        buildRows();
        if (focusName) ui.cursor = Math.max(0, rowEls.findIndex((e) => e.action.name === focusName));
      }
      applyQuery();
      paint();
    }

    // / from the menu. Loads every set, then lists them all with the
    // search line already open.
    async function openAll() {
      const seq = ++ui.loading;
      stopRecording();
      ui.view = "all";
      ui.allStates = null;
      ui.cursor = 0;
      ui.query = "";
      ui.searching = true;
      ui.notice = "";
      listEl.replaceChildren();
      rowEls = [];
      ui.visible = [];
      paint();
      const loaded = await Promise.all(SET_ORDER.map((set) => SETS[set].load()));
      if (ui.closed || seq !== ui.loading || ui.view !== "all") return;
      ui.allStates = Object.fromEntries(SET_ORDER.map((set, i) => [set, loaded[i]]));
      buildRows(allEntries(ui.allStates));
      applyQuery();
      paint();
    }

    // The state a row's key is read from: its own set's, in the all-keys
    // view.
    function stateFor(entry) {
      return ui.view === "all" ? ui.allStates && ui.allStates[entry.set] : ui.state;
    }

    // entries: [{ set, action }] — omitted, this set's own rows. Headings
    // are the action groups, or in the all-keys view the set names, with
    // each row also tagged with its set.
    function buildRows(entries = rows().map((action) => ({ set: ui.set, action }))) {
      const all = ui.view === "all";
      listEl.replaceChildren();
      let group = null;
      let heading = null;
      rowEls = entries.map(({ set, action }, i) => {
        const groupName = all ? SETS[set].title : action.group;
        if (groupName !== group) {
          group = groupName;
          heading = document.createElement("div");
          heading.className = "group";
          heading.textContent = group;
          listEl.append(heading);
        }
        const row = document.createElement("div");
        row.className = "row";
        const label = document.createElement("span");
        label.className = "label";
        label.textContent = action.label;
        row.append(label);
        // "shared with …" — filled in by paint(), since it follows the keys.
        const badge = document.createElement("span");
        badge.className = "badge";
        badge.hidden = true;
        row.append(badge);
        if (all) {
          const tag = document.createElement("span");
          tag.className = `tag ${set}`;
          tag.textContent = SET_TAGS[set];
          row.append(tag);
        }
        const key = document.createElement("span");
        key.className = "key";
        row.append(key);
        row.addEventListener("mousedown", (event) => event.preventDefault());
        row.addEventListener("click", () => {
          stopRecording();
          ui.cursor = i;
          paint();
        });
        row.addEventListener("dblclick", () => {
          ui.cursor = i;
          if (all) goToResult();
          else startRecording();
        });
        listEl.append(row);
        return { row, key, badge, heading, action, set };
      });
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.dataset.role = "empty";
      empty.textContent = "No matching keys";
      listEl.append(empty);
      ui.visible = rowEls.map((_, i) => i);
    }

    // Every whitespace-separated word of the query has to appear somewhere
    // in the row's label, group or current key (case-insensitive).
    function applyQuery() {
      const words = ui.query.toLowerCase().split(/\s+/).filter(Boolean);
      ui.visible = [];
      rowEls.forEach((entry, i) => {
        const { action, set } = entry;
        const state = stateFor(entry);
        const info = state ? SETS[set].show(state, action.name) : null;
        const shown = info ? `${info.text}${info.sharedWith ? ` shared ${info.sharedWith}` : ""}` : "";
        const where = ui.view === "all" ? ` ${SET_TAGS[set]} ${SETS[set].title}` : "";
        const haystack = `${action.label} ${action.group} ${shown}${where}`.toLowerCase();
        if (words.every((w) => haystack.includes(w))) ui.visible.push(i);
      });
      if (!ui.visible.includes(ui.cursor) && ui.visible.length) ui.cursor = ui.visible[0];
    }

    function paint() {
      if (ui.view === "menu") return paintMenu();
      const all = ui.view === "all";
      const set = SETS[ui.set];
      if (all) {
        titleEl.replaceChildren(document.createTextNode("All keys"));
        helpEl.textContent = ui.searching
          ? "Type to search every mode's keys · Enter keep · Esc clear"
          : "j/k move · Enter go to that key (Enter again rebinds) · / search · q/Esc/h back";
      } else {
        titleEl.replaceChildren(document.createTextNode(set.title));
        helpEl.textContent =
          set.record === "external"
            ? "j/k move · / search · Enter open the browser's shortcuts page · h other keys · q/Esc close"
            : "j/k move · / search · Enter rebind · Backspace unbind · r reset · h other keys · q/Esc close";
      }
      const loaded = all ? !!ui.allStates : !!ui.state;
      const shown = new Set(ui.visible);
      const shownHeadings = new Set(ui.visible.map((i) => rowEls[i].heading));
      rowEls.forEach((entry, i) => {
        const { row, key, badge, heading, action } = entry;
        const rowSet = SETS[entry.set];
        const rowState = stateFor(entry);
        row.hidden = !shown.has(i);
        heading.hidden = !shownHeadings.has(heading);
        const active = i === ui.cursor;
        row.classList.toggle("active", active);
        if (!rowState) {
          key.className = "key unbound";
          key.textContent = "…";
          return;
        }
        if (active && ui.recording) {
          key.className = "key recording";
          key.textContent =
            set.record === "sequence" && ui.recording.length
              ? `${ui.recording.join(" ")} …`
              : `press ${set.record === "sequence" ? "keys" : "a key"}… (Esc cancels)`;
          return;
        }
        const { text, warn, unbound, changed, def, sharedWith } = rowSet.show(rowState, action.name);
        badge.hidden = !sharedWith;
        badge.textContent = sharedWith ? `⇄ shared with ${sharedWith}` : "";
        badge.title = sharedWith
          ? `Same key as in ${sharedWith}. Changing it here makes the two modes differ; Shared picker keys changes both.`
          : "";
        key.className = `key${unbound ? " unbound" : ""}${warn ? " warn" : ""}`;
        key.textContent = text + (changed ? `  (default ${def})` : "");
      });
      const emptyEl = listEl.querySelector('[data-role="empty"]');
      if (emptyEl) emptyEl.hidden = ui.visible.length > 0 || !rowEls.length;
      searchEl.hidden = !ui.searching && !ui.query;
      searchEl.classList.toggle("editing", ui.searching);
      const total = rowEls.length;
      searchEl.textContent = ui.searching
        ? `/${ui.query}▏  ${ui.visible.length} of ${total} · Enter keep · Esc clear`
        : `/${ui.query}  ${ui.visible.length} of ${total} · / edit · Esc clear`;
      if (all) noticeEl.textContent = loaded ? "" : "Loading every mode's keys…";
      else noticeEl.textContent = ui.notice || (ui.state ? set.warnings(ui.state).map((w) => `⚠ ${w}`).join("\n") : "");
      if (shown.has(ui.cursor)) rowEls[ui.cursor]?.row.scrollIntoView({ block: "nearest" });
    }

    function paintMenu() {
      const crumb = document.createElement("span");
      crumb.className = "crumb";
      crumb.textContent = ` — from ${SETS[ui.set].title}`;
      titleEl.replaceChildren(document.createTextNode("Which keys?"), crumb);
      helpEl.textContent = `j/k move · Enter or 1–${SET_ORDER.length} choose · / search every mode's keys · q/Esc/h back`;
      searchEl.hidden = true;
      noticeEl.textContent = "";
      listEl.replaceChildren();
      SET_ORDER.forEach((name, i) => {
        const row = document.createElement("div");
        row.className = `row mode-row${i === ui.menuCursor ? " active" : ""}`;
        row.dataset.set = name;
        const num = document.createElement("span");
        num.className = "num";
        num.textContent = String(i + 1);
        const label = document.createElement("span");
        label.className = "label";
        label.textContent = SETS[name].title;
        const blurb = document.createElement("span");
        blurb.className = "blurb";
        blurb.textContent = SETS[name].blurb;
        label.append(blurb);
        row.append(num, label);
        if (name === ui.set) {
          const here = document.createElement("span");
          here.className = "here";
          here.textContent = "editing";
          row.append(here);
        }
        row.addEventListener("mousedown", (event) => event.preventDefault());
        row.addEventListener("click", () => switchTo(name));
        listEl.append(row);
      });
      listEl.children[ui.menuCursor]?.scrollIntoView({ block: "nearest" });
    }

    // Enter on an all-keys result: that key, in its own set.
    function goToResult() {
      const entry = rowEls[ui.cursor];
      if (entry && ui.visible.includes(ui.cursor)) switchTo(entry.set, entry.action.name);
    }

    // Leaving a set for the menu remembers where you were in it (its own
    // search and cursor), so coming back — even via the all-keys search —
    // lands exactly there.
    function openMenu() {
      stopRecording();
      if (ui.view === "keys") ui.keysSnapshot = { query: ui.query, cursor: ui.cursor };
      ui.view = "menu";
      ui.searching = false;
      ui.menuCursor = Math.max(0, SET_ORDER.indexOf(ui.set));
      paint();
    }

    function closeMenu() {
      const snap = ui.keysSnapshot || { query: "", cursor: 0 };
      ui.view = "keys";
      ui.query = snap.query;
      ui.cursor = snap.cursor;
      buildRows();
      applyQuery();
      paint();
    }

    async function apply(promise) {
      const set = ui.set;
      const { state, notice } = await promise;
      if (ui.closed || set !== ui.set) return;
      ui.state = state;
      ui.notice = notice;
      paint();
    }

    function currentName() {
      return ui.visible.includes(ui.cursor) ? rowEls[ui.cursor].action.name : null;
    }

    function startRecording() {
      if (!ui.state || !currentName()) return;
      if (SETS[ui.set].record === "external") {
        const set = ui.set;
        SETS[set].edit().then((notice) => {
          if (ui.closed || ui.set !== set) return;
          ui.notice = notice;
          paint();
        });
        return;
      }
      ui.recording = [];
      ui.notice = "";
      paint();
    }

    function stopRecording() {
      clearTimeout(ui.commitTimer);
      ui.recording = null;
    }

    function commitSequence() {
      const tokens = ui.recording;
      const name = currentName();
      stopRecording();
      if (tokens && tokens.length && name) apply(SETS[ui.set].set(ui.state, name, tokens.join(" ")));
      else paint();
    }

    function move(delta) {
      if (ui.view === "menu") {
        ui.menuCursor = Math.max(0, Math.min(SET_ORDER.length - 1, ui.menuCursor + delta));
        return paint();
      }
      const { visible } = ui;
      if (!visible.length) return;
      const at = Math.max(0, visible.indexOf(ui.cursor));
      ui.cursor = visible[Math.max(0, Math.min(visible.length - 1, at + delta))];
      ui.notice = "";
      paint();
    }

    function setQuery(text) {
      ui.query = text;
      ui.notice = "";
      // Searching every mode is a "find it" search: each change lands on
      // the first match. Within one set, the cursor stays put if it can.
      if (ui.view === "all") ui.cursor = -1;
      applyQuery();
      paint();
    }

    function handleSearchKey(event) {
      const k = event.key;
      if (k === "Escape") {
        ui.searching = false;
        return setQuery("");
      }
      if (k === "Enter") {
        ui.searching = false;
        return paint();
      }
      if (k === "ArrowDown" || (event.ctrlKey && (k === "j" || k === "n"))) return move(1);
      if (k === "ArrowUp" || (event.ctrlKey && (k === "k" || k === "p"))) return move(-1);
      if (k === "Backspace") {
        if (!ui.query) {
          ui.searching = false;
          return paint();
        }
        return setQuery(event.ctrlKey ? ui.query.replace(/\S*\s*$/, "") : ui.query.slice(0, -1));
      }
      if (event.ctrlKey && k === "u") return setQuery("");
      if (event.ctrlKey && k === "w") return setQuery(ui.query.replace(/\S*\s*$/, ""));
      if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) setQuery(ui.query + k);
    }

    function handleRecordingKey(event) {
      const set = SETS[ui.set];
      const name = currentName();
      if (event.key === "Escape") {
        stopRecording();
        return paint();
      }
      if (set.record === "sequence") {
        if (event.key === "Enter" && ui.recording.length) return commitSequence();
        if ((event.key === "Backspace" || event.key === "Delete") && !ui.recording.length) {
          stopRecording();
          return apply(set.unbind(ui.state, name));
        }
        ui.recording.push(nk().tokenFromEvent(event));
        clearTimeout(ui.commitTimer);
        ui.commitTimer = setTimeout(commitSequence, COMMIT_DELAY_MS);
        return paint();
      }
      if (set.record === "trigger") {
        if (event.key === "Tab") return;
        stopRecording();
        return apply(set.set(ui.state, name, triggerFromEvent(event)));
      }
      // single
      if (event.key === "Backspace" || event.key === "Delete") {
        stopRecording();
        return apply(set.unbind(ui.state, name));
      }
      const error = pk().bindingError(event);
      if (error) {
        ui.notice = error;
        return paint();
      }
      stopRecording();
      apply(set.set(ui.state, name, pk().tokenFromEvent(event)));
    }

    function runMove(result) {
      if (!result) return;
      if (result.close) return close();
      if (result.to === "top") return move(-Infinity);
      if (result.to === "bottom") return move(Infinity);
      if (result.delta) move(result.delta);
    }

    function handleAllKey(event) {
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      if (event.key === "Escape") return ui.query ? setQuery("") : openMenu();
      if (plain && (event.key === "q" || event.key === "h")) return openMenu();
      if (plain && event.key === "/") {
        ui.searching = true;
        return paint();
      }
      if (event.key === "Enter" || (plain && event.key === "l")) return goToResult();
      if (event.key === "ArrowDown") return move(1);
      if (event.key === "ArrowUp") return move(-1);
      runMove(resolveMove(event));
    }

    function handleMenuKey(event) {
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      if (plain && event.key === "/") return openAll();
      if (event.key === "Escape" || (plain && (event.key === "q" || event.key === "h"))) return closeMenu();
      if (event.key === "Enter" || (plain && event.key === "l")) return switchTo(SET_ORDER[ui.menuCursor]);
      if (plain && /^[1-9]$/.test(event.key) && Number(event.key) <= SET_ORDER.length) {
        return switchTo(SET_ORDER[Number(event.key) - 1]);
      }
      if (event.key === "ArrowDown") return move(1);
      if (event.key === "ArrowUp") return move(-1);
      runMove(resolveMove(event));
    }

    function handleKey(event) {
      event.preventDefault();
      event.stopPropagation();
      if (ui.closed || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      if (ui.view === "menu") return handleMenuKey(event);
      if (ui.searching) return handleSearchKey(event);
      if (ui.view === "all") return handleAllKey(event);
      if (ui.recording) return handleRecordingKey(event);

      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      const set = SETS[ui.set];
      const name = currentName();
      if (event.key === "Escape") return ui.query ? setQuery("") : close();
      if (plain && event.key === "q") return close();
      if (plain && event.key === "h") return openMenu();
      if (plain && event.key === "/") {
        ui.searching = true;
        ui.notice = "";
        return paint();
      }
      if (event.key === "Enter") return startRecording();
      if ((event.key === "Backspace" || event.key === "Delete") && name && ui.state) return apply(set.unbind(ui.state, name));
      if (plain && event.key === "r" && name && ui.state) return apply(set.reset(ui.state, name));
      if (event.key === "ArrowDown") return move(1);
      if (event.key === "ArrowUp") return move(-1);
      runMove(resolveMove(event));
    }

    function close() {
      if (ui.closed) return;
      ui.closed = true;
      clearTimeout(ui.commitTimer);
      host.remove();
      onClose();
    }

    switchTo(ui.set);
    return {
      handleKey,
      close,
      isOpen: () => !ui.closed,
      // For tests and hosts that want to know where the panel is.
      get view() {
        return ui.view;
      },
      get set() {
        return ui.set;
      },
      host
    };
  }

  globalThis.VimscopeKeysPanel = { open, SET_ORDER };
})();
