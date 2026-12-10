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
  //   settings   the options page's settings (settings-catalog.js)
  //
  // Settings also show under each key list, hidden until . or s: the ones
  // about that list's mode. Enter / l on one toggles it (on/off), opens
  // its choices (j/k, Enter picks) or edits its value (type, Enter saves).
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
  const openPanels = new Set(); // each open panel's ui (isRecording())
  const TRIGGER_LABELS = {
    vimscopeGlobalKeyTabs: "Open the tabs picker",
    vimscopeGlobalKeySearch: "Open the tabs picker, straight into fuzzy search",
    vimscopeGlobalKeyBookmarks: "Open the bookmarks picker",
    vimscopeGlobalKeyBookmarkPage: "Bookmark this page (choose a folder)",
    vimscopeGlobalKeyNewTab: "New tab, ready to type where to go (works everywhere, even with the picker open)",
    vimscopeGlobalKeyNewTabTabs: "New tab, in tabs mode",
    vimscopeGlobalKeyNewTabSearch: "New tab, in tabs mode's fuzzy search",
    vimscopeGlobalKeyNewTabBookmarks: "New tab, in bookmarks mode"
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
      blurb: "The keys that open Vimscope from a page, and the new-tab key",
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
        const duplicate = !!value && Object.entries(state.values).some(([k, v]) => k !== name && v === value);
        const def = nk().PICKER_TRIGGER_DEFAULTS[name];
        return { text: value || "(unbound)", warn: duplicate, unbound: !value, changed: value !== def, def: def || "unbound" };
      },
      warnings(state) {
        const out = [];
        const entries = Object.entries(state.values);
        entries.forEach(([a, va], i) => {
          for (const [b, vb] of entries.slice(i + 1)) {
            if (va && va === vb) out.push(`"${TRIGGER_LABELS[a]}" and "${TRIGGER_LABELS[b]}" are both ${va} — only the first one runs.`);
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
      async unbind(state, name) {
        if (nk().OPTIONAL_TRIGGERS.includes(name)) return this.set(state, name, "");
        return { state, notice: "The keys that open the picker can't be unbound — rebind one instead (Enter), or r to reset it." };
      }
    }
  };
  // The options page's settings (settings-catalog.js). Not a key list: its
  // rows are edited (see editSetting() in open()), not rebound.
  function vs() {
    return globalThis.VimscopeSettings;
  }
  const settingById = (id) => vs().SETTINGS.find((s) => s.id === id);
  SETS.settings = {
    title: "Settings",
    blurb: "The options page's settings — Enter changes one",
    record: "setting",
    rows: () => vs().SETTINGS.map((s) => ({ name: s.id, group: s.group, label: s.label })),
    async load() {
      return { store: await chrome.storage.local.get(vs().STORAGE_KEYS) };
    },
    show(state, name) {
      const setting = settingById(name);
      const value = vs().read(setting, state.store);
      return {
        text: vs().format(setting, value),
        warn: false,
        unbound: false,
        changed: value !== setting.def,
        def: vs().format(setting, setting.def),
        setting: true
      };
    },
    warnings: () => [],
    async set(state, name, value) {
      const patch = vs().patchFor(settingById(name), value, state.store);
      await chrome.storage.local.set(patch);
      return { state: { store: { ...state.store, ...patch } }, notice: "" };
    },
    reset(state, name) {
      return this.set(state, name, settingById(name).def);
    },
    async unbind(state) {
      return { state, notice: "r puts a setting back to its default." };
    }
  };
  // Which settings show (with . or s) under each key list.
  const SETTING_AREAS = {
    tabs: ["picker", "tabs"],
    bookmarks: ["picker", "bookmarks"],
    shared: ["picker", "tabs", "bookmarks"],
    page: ["page"],
    marks: ["marks"],
    stamps: ["stamps"]
  };
  function settingRowsFor(set) {
    const areas = SETTING_AREAS[set] || [];
    return vs()
      .SETTINGS.filter((s) => areas.includes(s.area))
      .map((s) => ({ name: s.id, group: s.group, label: s.label }));
  }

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

  const SET_ORDER = ["tabs", "bookmarks", "shared", "page", "triggers", "browser", "marks", "stamps", "settings"];
  // The tag each row carries in the all-keys search (/ from the h menu).
  const SET_TAGS = {
    tabs: "Tabs mode",
    bookmarks: "Bookmarks mode",
    shared: "Both picker modes",
    page: "Page navigation",
    marks: "Marks list",
    stamps: "Video timestamps",
    triggers: "Opening the picker",
    browser: "Browser shortcut",
    settings: "Setting"
  };

  // The all-keys search's rows: every set's, in menu order. An action both
  // picker modes have appears three times — under each mode, to set them
  // apart, and under "Both picker modes", to change both — with the
  // per-mode rows badged while the two keys still match. Settings only
  // while they're shown (. or s). → [{ set, action }]
  function allEntries(states, withSettings) {
    return SET_ORDER.filter((set) => set !== "settings" || withSettings).flatMap((set) =>
      setRows(set, states[set]).map((action) => ({ set, action }))
    );
  }

  // Shown on a supporter-locked row (picker-keymap's supporter: true).
  // supporter: true is any key ($5); a tier name needs that tier or higher.
  const priceOf = (action) => (globalThis.VimscopeSupport && globalThis.VimscopeSupport.PRICES[action.supporter]) || "$5";
  const lockNote = (action) =>
    `🔒 Locked: donate ${priceOf(action)} on Ko-fi or add a supporter key of ${priceOf(action)} or more (settings page → Supporter key) to unlock it. ` +
    "You can bind it now — until then it opens the Supporter key section.";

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
    /* The Vimscope Tutor's mark on a row (read it: hover it). */
    .row.tutor-mark { box-shadow: inset 3px 0 0 #74c7ec; background: rgba(116, 199, 236, 0.13); }
    .row.tutor-mark .label { color: #a8dff5; font-weight: bold; }
    .row.tutor-mark.active { background: rgba(116, 199, 236, 0.32); box-shadow: inset 5px 0 0 #74c7ec, inset 0 0 0 2px #74c7ec; }
    .row.tutor-mark.active .label { color: #fff; }
    .tutor-tag { flex: none; padding: 0 0.45em; border-radius: 4px; background: #74c7ec; color: #11111b; font-size: 0.75em; font-weight: 800; line-height: 1.5; white-space: nowrap; }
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
    .tag.settings { color: #94e2d5; }
    .key.setting { color: #94e2d5; }
    .key.setting.off { color: #6c7086; }
    .key .swatch { display: inline-block; width: 0.9em; height: 0.9em; border-radius: 2px; margin-right: 0.4em; vertical-align: -0.1em; border: 1px solid #45475a; }
    .group.settings-group { color: #94e2d5; opacity: 0.8; }
    .choices { margin: 0 0 4px 1.5em; border-left: 2px solid #45475a; padding-left: 4px; }
    .choice { padding: 2px 6px; border-radius: 4px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .choice.active { background: #313244; }
    .choice .num { opacity: 0.5; margin-right: 0.6em; }
    .choice .now { color: #a6e3a1; margin-left: 0.6em; font-size: 0.85em; }
    .title .shown-pill {
      font-weight: normal; font-size: 0.75em; margin-left: 0.6em; padding: 0 6px; border-radius: 3px;
      background: #94e2d5; color: #1e1e2e; vertical-align: 0.1em;
    }
    .box.settings-shown { border-color: #94e2d5; box-shadow: 0 0 0 1px #94e2d5, 0 8px 24px rgba(0, 0, 0, 0.5); }
    .empty { padding: 3px 6px; opacity: 0.5; }
    .row.locked .label, .row.locked .key { opacity: 0.5; }
    .lock-tag {
      flex: none; font-size: 0.75em; padding: 0 6px; border-radius: 3px;
      border: 1px solid #585b70; color: #7f849c; white-space: nowrap;
    }
    .notice { font-size: 0.85em; margin-top: 8px; min-height: 1.2em; color: #f9e2af; white-space: pre-line; }
    [hidden] { display: none !important; }
  `;

  // The "what you changed" note left behind when the panel closes: a count,
  // then each key or setting with its new value (and the old one), for 5
  // seconds. Always the bottom right of the whole window (mounted on the
  // document root, position fixed — not inside the picker's pane), so
  // closing the panel or picker doesn't take it with it. q, Esc or a click
  // dismiss it early; takeSummaryKey() lets hosts whose own window-capture
  // listener runs first (global-hotkeys.js, the picker) hand it the key.
  const SUMMARY_MS = 5000;
  const SUMMARY_MAX = 12;
  const SUMMARY_STYLE = `
    :host { all: initial; }
    .toast {
      background: #1e1e2e; border: 1px solid #94e2d5; border-radius: 8px; padding: 8px 12px;
      font: 12px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cdd6f4;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); max-width: min(520px, 92vw); cursor: pointer;
    }
    .head { font-weight: bold; color: #94e2d5; margin-bottom: 2px; }
    .line { display: flex; gap: 8px; white-space: nowrap; }
    .what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .where { opacity: 0.55; }
    .to { color: #f9e2af; flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; }
    .from { opacity: 0.5; flex: none; }
    .more { opacity: 0.55; }
  `;
  let dismissSummary = null;
  function takeSummaryKey(event) {
    if (!dismissSummary || event.ctrlKey || event.altKey || event.metaKey) return false;
    if (event.key !== "Escape" && event.key !== "q") return false;
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ""));
    if (typing && event.key === "q") return false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    dismissSummary();
    return true;
  }
  function showSummary(list) {
    if (dismissSummary) dismissSummary();
    const host = document.createElement("div");
    host.className = "vimscope-keys-summary";
    host.style.cssText = "all: initial; position: fixed; right: 12px; bottom: 12px; z-index: 2147483647;";
    // Closed: on a website, the page's scripts can't read your settings
    // here or click them.
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = SUMMARY_STYLE;
    const toast = document.createElement("div");
    toast.className = "toast";
    const settingsCount = list.filter((c) => c.where === "Settings").length;
    const keysCount = list.length - settingsCount;
    const counts = [
      keysCount && `${keysCount} key${keysCount === 1 ? "" : "s"}`,
      settingsCount && `${settingsCount} setting${settingsCount === 1 ? "" : "s"}`
    ].filter(Boolean);
    const head = document.createElement("div");
    head.className = "head";
    head.textContent = `Changed ${counts.join(" and ")}`;
    toast.append(head);
    list.slice(0, SUMMARY_MAX).forEach((c) => {
      const line = document.createElement("div");
      line.className = "line";
      const what = document.createElement("span");
      what.className = "what";
      const where = document.createElement("span");
      where.className = "where";
      where.textContent = `${c.where} · `;
      what.append(where, document.createTextNode(c.label));
      const to = document.createElement("span");
      to.className = "to";
      to.textContent = c.to || "(unbound)";
      const from = document.createElement("span");
      from.className = "from";
      from.textContent = `was ${c.from || "(unbound)"}`;
      line.append(what, to, from);
      toast.append(line);
    });
    if (list.length > SUMMARY_MAX) {
      const more = document.createElement("div");
      more.className = "more";
      more.textContent = `…and ${list.length - SUMMARY_MAX} more`;
      toast.append(more);
    }
    shadow.append(style, toast);
    document.documentElement.append(host);
    let gone = false;
    const onKey = (event) => globalThis.VimscopeKeys.isReal(event) && takeSummaryKey(event);
    const remove = () => {
      if (gone) return;
      gone = true;
      if (dismissSummary === remove) dismissSummary = null;
      window.removeEventListener("keydown", onKey, true);
      clearTimeout(timer);
      host.remove();
    };
    dismissSummary = remove;
    // Added after the close key's own keydown has finished, so the q or
    // Esc that closed the panel doesn't dismiss the note straight away.
    setTimeout(() => {
      if (!gone) window.addEventListener("keydown", onKey, true);
    });
    toast.addEventListener("click", remove);
    const timer = setTimeout(remove, SUMMARY_MS);
    return host;
  }

  // opts: {
  //   parent      element to mount in
  //   fixed       true: cover the viewport (page); false: cover parent (picker)
  //   mode        the key set to start on (a SETS key)
  //   resolveMove (event) → { delta } | { to: "top" | "bottom" } | { pending } | { close } | null
  //   onClose     called once the panel is gone
  // }
  // The Vimscope Tutor's marks (picker.js has the rest): one naming a row
  // here ({ panel: action name, kind, label }) is drawn on that row, so
  // the course can point at the key you should find.
  let tutorPanelMarks = [];
  let repaintForTutor = null;
  try {
    const take = (g) => (tutorPanelMarks = ((g && g.marks) || []).filter((m) => m.panel));
    chrome.storage.local.get("vimscopeTutorGoal").then((r) => take(r.vimscopeTutorGoal));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.vimscopeTutorGoal) return;
      take(changes.vimscopeTutorGoal.newValue);
      if (repaintForTutor) repaintForTutor();
    });
  } catch {}
  const TUTOR_PANEL_ICONS = { read: "👀", goal: "🎯", find: "🔍" };

  function open({ parent, fixed = false, mode = "tabs", resolveMove = () => null, onClose = () => {} }) {
    // Reopening clears the last close's note, so q / Esc go to the panel.
    if (dismissSummary) dismissSummary();
    const host = document.createElement("div");
    host.style.cssText = `all: initial; position: ${fixed ? "fixed" : "absolute"}; inset: 0; z-index: ${
      fixed ? 2147483647 : 20
    }; border-radius: inherit;`;
    // Closed: on a website, the page's scripts can't read your settings
    // here or click them.
    const shadow = host.attachShadow({ mode: "closed" });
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
      closed: false,
      // Settings: shown under the key lists (. or s), their values, and
      // the one being changed — { id, type: "choice", cursor } or
      // { id, type: "text", text }.
      showSettings: false,
      settingsState: null,
      editing: null
    };
    openPanels.add(ui);
    let rowEls = [];
    // Supporter-locked actions (picker-keymap's supporter: true): greyed
    // with a 🔒 until a supporter key's pasted — still bindable.
    let supporterSaved = null;
    const supporterUnlocked = (action) => !!globalThis.VimscopeSupport && globalThis.VimscopeSupport.tierAtLeast(supporterSaved, action.supporter);
    const support = globalThis.VimscopeSupport;
    if (support) {
      support.loadSaved().then((saved) => {
        if (ui.closed) return;
        supporterSaved = saved;
        paint();
      });
    }
    SETS.settings.load().then((state) => {
      if (ui.closed) return;
      if (!ui.settingsState) ui.settingsState = state;
      paint();
    });

    function rows() {
      return setRows(ui.set, ui.state);
    }

    // This view's rows: the set's own, then (. or s) its settings.
    function viewEntries() {
      const own = rows().map((action) => ({ set: ui.set, action }));
      if (!ui.showSettings || ui.set === "settings") return own;
      return [...own, ...settingRowsFor(ui.set).map((action) => ({ set: "settings", action }))];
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
      ui.editing = null;
      ui.notice = "";
      buildRows();
      if (focusName) ui.cursor = Math.max(0, rowEls.findIndex((e) => e.action.name === focusName));
      paint();
      const state = await SETS[setName].load();
      if (ui.closed || seq !== ui.loading) return;
      ui.state = state;
      if (setName === "settings") ui.settingsState = state;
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
      ui.settingsState = ui.allStates.settings;
      buildRows(allEntries(ui.allStates, ui.showSettings));
      applyQuery();
      paint();
    }

    // The state a row's key is read from: its own set's, in the all-keys
    // view.
    function stateFor(entry) {
      if (entry.set === "settings") return ui.settingsState;
      return ui.view === "all" ? ui.allStates && ui.allStates[entry.set] : ui.state;
    }

    // entries: [{ set, action }] — omitted, this set's own rows. Headings
    // are the action groups, or in the all-keys view the set names, with
    // each row also tagged with its set.
    function buildRows(entries = viewEntries()) {
      const all = ui.view === "all";
      listEl.replaceChildren();
      let group = null;
      let heading = null;
      rowEls = entries.map(({ set, action }, i) => {
        const isSetting = set === "settings";
        const groupName = isSetting && (all || ui.set !== "settings") ? `Settings · ${action.group}` : all ? SETS[set].title : action.group;
        if (groupName !== group) {
          group = groupName;
          heading = document.createElement("div");
          heading.className = isSetting ? "group settings-group" : "group";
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
        let lock = null;
        if (action.supporter) {
          lock = document.createElement("span");
          lock.className = "lock-tag";
          lock.textContent = `🔒 ${priceOf(action)} or supporter key`;
          lock.title = lockNote(action);
          row.append(lock);
        }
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
          else if (isSetting) editSetting();
          else startRecording();
        });
        listEl.append(row);
        return { row, key, badge, lock, heading, action, set };
      });
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.dataset.role = "empty";
      empty.textContent = "No matching keys";
      listEl.append(empty);
      ui.visible = rowEls.map((_, i) => i);
    }

    // Every whitespace-separated word of the query has to appear somewhere
    // in the row's label, group or current key (case-insensitive). Keys
    // pressed one after another are shown with spaces ("> >", "g t") and
    // found with or without them (">>", "gt").
    function applyQuery() {
      const words = ui.query.toLowerCase().split(/\s+/).filter(Boolean);
      ui.visible = [];
      rowEls.forEach((entry, i) => {
        const { action, set } = entry;
        const state = stateFor(entry);
        const info = state ? SETS[set].show(state, action.name) : null;
        const shown = info ? `${info.text}${info.sharedWith ? ` shared ${info.sharedWith}` : ""}` : "";
        const where = ui.view === "all" ? ` ${SET_TAGS[set]} ${SETS[set].title}` : "";
        const haystack = `${action.label} ${action.group} ${shown} ${shown.replace(/\s+/g, "")}${where}`.toLowerCase();
        if (words.every((w) => haystack.includes(w))) ui.visible.push(i);
      });
      if (!ui.visible.includes(ui.cursor) && ui.visible.length) ui.cursor = ui.visible[0];
    }

    // The title, with a "settings shown" pill (and a teal outline on the
    // box) while the normally hidden settings are listed under the keys.
    function setTitle(text) {
      const shown = ui.showSettings && (ui.view === "all" || ui.set !== "settings");
      box.classList.toggle("settings-shown", shown);
      if (!shown) return titleEl.replaceChildren(document.createTextNode(text));
      const pill = document.createElement("span");
      pill.className = "shown-pill";
      pill.textContent = "⚙ hidden settings shown";
      titleEl.replaceChildren(document.createTextNode(text), pill);
    }

    // Everything changed while the panel was open, for the summary shown
    // when it closes: "set:name" → { where, label, from, to }. Changing a
    // thing back to how it started drops it.
    const changes = new Map();
    function noteChange(setName, name, label, from, to) {
      const key = `${setName}:${name}`;
      const was = changes.get(key);
      const start = was ? was.from : from;
      if (start === to) changes.delete(key);
      else changes.set(key, { where: SETS[setName].title, label, from: start, to });
    }
    const shownText = (setName, state, name) => {
      try {
        return SETS[setName].show(state, name).text;
      } catch {
        return "";
      }
    };

    function paint() {
      if (ui.view === "menu") box.classList.remove("settings-shown");
      if (ui.view === "menu") return paintMenu();
      const all = ui.view === "all";
      const set = SETS[ui.set];
      const dot = ui.showSettings ? ". hide settings" : ". settings";
      const cur = currentEntry();
      if (ui.editing) {
        setTitle(all ? "All keys" : set.title);
        const setting = settingById(ui.editing.id);
        helpEl.textContent =
          ui.editing.type === "choice"
            ? "j/k move · Enter/l pick (or its number) · Esc/q/h cancel"
            : `Type the value${setting.type === "number" ? ` (${setting.min}–${setting.max})` : setting.type === "color" ? " (#rrggbb)" : ""} · Enter save · Ctrl+U clear · Esc cancel`;
      } else if (all) {
        setTitle(ui.showSettings ? "All keys and settings" : "All keys");
        helpEl.textContent = ui.searching
          ? "Type to search every mode's keys · Enter keep · Esc clear"
          : `j/k move · Enter go to it (Enter again changes it) · / search · ${dot} · q/Esc/h back`;
      } else {
        setTitle(set.title);
        helpEl.textContent =
          ui.set === "settings" || (cur && cur.set === "settings")
            ? `j/k move · / search · Enter/l change · r default · yy copy${ui.set === "settings" ? "" : ` · ${dot}`} · h other lists · q/Esc close`
            : set.record === "external"
              ? `j/k move · / search · Enter open the browser's shortcuts page · ${dot} · h other keys · q/Esc close`
              : `j/k move · / search · Enter rebind · Backspace unbind · r reset · yy copy · ${dot} · h other keys · q/Esc close`;
      }
      const loaded = all ? !!ui.allStates : !!ui.state;
      const shown = new Set(ui.visible);
      const shownHeadings = new Set(ui.visible.map((i) => rowEls[i].heading));
      rowEls.forEach((entry, i) => {
        const { row, key, badge, lock, heading, action } = entry;
        const rowSet = SETS[entry.set];
        const rowState = stateFor(entry);
        row.hidden = !shown.has(i);
        heading.hidden = !shownHeadings.has(heading);
        const active = i === ui.cursor;
        row.classList.toggle("active", active);
        const tm = tutorPanelMarks.find((m) => m.panel === action.name);
        row.classList.toggle("tutor-mark", !!tm);
        if (tm && !entry.tutorTag) {
          entry.tutorTag = document.createElement("span");
          entry.tutorTag.className = "tutor-tag";
          row.firstChild.after(entry.tutorTag);
        }
        if (entry.tutorTag) {
          entry.tutorTag.hidden = !tm;
          if (tm) entry.tutorTag.textContent = `${TUTOR_PANEL_ICONS[tm.kind] || ""} ${tm.label || tm.kind.toUpperCase()}`;
        }
        if (lock) {
          const locked = !supporterUnlocked(action);
          row.classList.toggle("locked", locked);
          lock.hidden = !locked;
        }
        if (!rowState) {
          key.className = "key unbound";
          key.textContent = "…";
          return;
        }
        if (entry.set === "settings") return paintSetting(entry, rowState);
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
      paintChoices();
      searchEl.hidden = !ui.searching && !ui.query;
      searchEl.classList.toggle("editing", ui.searching);
      const total = rowEls.length;
      searchEl.textContent = ui.searching
        ? `/${ui.query}▏  ${ui.visible.length} of ${total} · Enter keep · Esc clear`
        : `/${ui.query}  ${ui.visible.length} of ${total} · / edit · Esc clear`;
      if (all) noticeEl.textContent = loaded ? "" : "Loading every mode's keys…";
      else {
        const cur = ui.visible.includes(ui.cursor) ? rowEls[ui.cursor] : null;
        const onLocked = !!(cur && cur.lock && !supporterUnlocked(cur.action));
        noticeEl.textContent =
          ui.notice || (onLocked ? lockNote(cur.action) : "") || (ui.state ? set.warnings(ui.state).map((w) => `⚠ ${w}`).join("\n") : "");
      }
      if (shown.has(ui.cursor)) rowEls[ui.cursor]?.row.scrollIntoView({ block: "nearest" });
      listEl.querySelector(".choice.active")?.scrollIntoView({ block: "nearest" });
    }

    // A setting's row: its value (a swatch for a colour), or what's being
    // typed while it's edited.
    function paintSetting(entry, state) {
      const { key, badge, action } = entry;
      badge.hidden = true;
      const setting = settingById(action.name);
      const editing = ui.editing && ui.editing.id === action.name ? ui.editing : null;
      if (editing) {
        key.className = "key recording";
        key.textContent = editing.type === "text" ? `${editing.text}▏` : "choose below ↓";
        return;
      }
      const value = vs().read(setting, state.store);
      const info = SETS.settings.show(state, action.name);
      key.className = `key setting${setting.type === "bool" && !value ? " off" : ""}`;
      key.replaceChildren();
      if (setting.type === "color") {
        const swatch = document.createElement("span");
        swatch.className = "swatch";
        swatch.style.background = value;
        key.append(swatch);
      }
      key.append(document.createTextNode(info.text + (info.changed ? `  (default ${info.def})` : "")));
    }

    // The open choice list, right under its setting's row.
    function paintChoices() {
      listEl.querySelector(".choices")?.remove();
      if (!ui.editing || ui.editing.type !== "choice" || !ui.settingsState) return;
      const entry = rowEls.find((e) => e.set === "settings" && e.action.name === ui.editing.id);
      if (!entry) return;
      const setting = settingById(ui.editing.id);
      const now = vs().read(setting, ui.settingsState.store);
      const box = document.createElement("div");
      box.className = "choices";
      setting.options.forEach((option, i) => {
        const el = document.createElement("div");
        el.className = `choice${i === ui.editing.cursor ? " active" : ""}`;
        const num = document.createElement("span");
        num.className = "num";
        num.textContent = String(i + 1);
        el.append(num, document.createTextNode(option.label));
        if (option.value === now) {
          const tag = document.createElement("span");
          tag.className = "now";
          tag.textContent = "✓ now";
          el.append(tag);
        }
        el.addEventListener("mousedown", (event) => event.preventDefault());
        el.addEventListener("click", () => pickChoice(i));
        box.append(el);
      });
      entry.row.after(box);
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
      const entry = currentEntry();
      const before = ui.state;
      const { state, notice } = await promise;
      if (entry && before && state) {
        noteChange(set, entry.action.name, entry.action.label, shownText(set, before, entry.action.name), shownText(set, state, entry.action.name));
      }
      if (ui.closed || set !== ui.set) return;
      ui.state = state;
      ui.notice = notice;
      paint();
    }

    function currentName() {
      return ui.visible.includes(ui.cursor) ? rowEls[ui.cursor].action.name : null;
    }

    function currentEntry() {
      return ui.visible.includes(ui.cursor) ? rowEls[ui.cursor] : null;
    }

    // --- Settings --------------------------------------------------------

    // . or s: show (or hide) the settings about this list, under its keys
    // — or in the all-keys search, every setting. The cursor stays on the
    // row it was on (or the last key, when a setting row disappears).
    function toggleSettings() {
      if (ui.set === "settings" && ui.view === "keys") {
        ui.notice = "This list is the settings — h for the key lists.";
        return paint();
      }
      const was = currentEntry();
      ui.showSettings = !ui.showSettings;
      ui.editing = null;
      if (ui.view === "all") {
        if (!ui.allStates) return paint();
        buildRows(allEntries(ui.allStates, ui.showSettings));
      } else {
        buildRows();
      }
      const again = was ? rowEls.findIndex((e) => e.set === was.set && e.action.name === was.action.name) : -1;
      ui.cursor = again >= 0 ? again : Math.max(0, rowEls.filter((e) => e.set !== "settings").length - 1);
      applyQuery();
      if (ui.showSettings && ui.view !== "all" && !settingRowsFor(ui.set).length) {
        ui.notice = `No settings for ${SETS[ui.set].title.toLowerCase()} — h, then Settings, lists them all.`;
      } else {
        ui.notice = "";
      }
      paint();
    }

    async function applySetting(promise, id) {
      const before = ui.settingsState;
      const { state, notice } = await promise;
      if (id && before && state) {
        noteChange("settings", id, settingById(id).label, shownText("settings", before, id), shownText("settings", state, id));
      }
      if (ui.closed) return;
      ui.settingsState = state;
      if (ui.set === "settings") ui.state = state;
      if (ui.allStates) ui.allStates.settings = state;
      ui.notice = notice;
      paint();
    }

    // Enter / l on a setting: a toggle flips; a choice opens its list; a
    // number, colour or text opens for typing, starting from its value.
    function editSetting() {
      const entry = currentEntry();
      if (!entry || entry.set !== "settings" || !ui.settingsState) return;
      const setting = settingById(entry.action.name);
      const value = vs().read(setting, ui.settingsState.store);
      ui.notice = "";
      if (setting.type === "bool") return applySetting(SETS.settings.set(ui.settingsState, setting.id, !value), setting.id);
      if (setting.type === "choice") {
        ui.editing = { id: setting.id, type: "choice", cursor: Math.max(0, setting.options.findIndex((o) => o.value === value)) };
      } else {
        ui.editing = { id: setting.id, type: "text", text: String(value) };
      }
      paint();
    }

    function pickChoice(i) {
      const editing = ui.editing;
      if (!editing || editing.type !== "choice") return;
      const setting = settingById(editing.id);
      const option = setting.options[i];
      ui.editing = null;
      if (!option) return paint();
      applySetting(SETS.settings.set(ui.settingsState, setting.id, option.value), setting.id);
    }

    function handleEditKey(event) {
      const editing = ui.editing;
      const k = event.key;
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
      const cancel = () => {
        ui.editing = null;
        ui.notice = "";
        paint();
      };
      if (editing.type === "choice") {
        const count = settingById(editing.id).options.length;
        const moveTo = (i) => {
          editing.cursor = Math.max(0, Math.min(count - 1, i));
          paint();
        };
        if (k === "Escape" || (plain && (k === "q" || k === "h"))) return cancel();
        if (k === "Enter" || (plain && k === "l")) return pickChoice(editing.cursor);
        if (plain && /^[1-9]$/.test(k) && Number(k) <= count) return pickChoice(Number(k) - 1);
        if (k === "ArrowDown") return moveTo(editing.cursor + 1);
        if (k === "ArrowUp") return moveTo(editing.cursor - 1);
        const result = resolveMove(event);
        if (!result) return;
        if (result.close) return cancel();
        if (result.to === "top") return moveTo(0);
        if (result.to === "bottom") return moveTo(count - 1);
        if (result.delta) moveTo(editing.cursor + result.delta);
        return;
      }
      // Typing a value.
      if (k === "Escape") return cancel();
      if (k === "Enter") {
        const setting = settingById(editing.id);
        const parsed = vs().parse(setting, editing.text);
        if (parsed.error) {
          ui.notice = parsed.error;
          return paint();
        }
        ui.editing = null;
        return applySetting(SETS.settings.set(ui.settingsState, setting.id, parsed.value), setting.id);
      }
      if (k === "Backspace") editing.text = event.ctrlKey ? editing.text.replace(/\S*\s*$/, "") : editing.text.slice(0, -1);
      else if (event.ctrlKey && k === "u") editing.text = "";
      else if (event.ctrlKey && k === "w") editing.text = editing.text.replace(/\S*\s*$/, "");
      else if (k.length === 1 && plain) editing.text += k;
      else return;
      ui.notice = "";
      paint();
    }

    function startRecording() {
      if (currentEntry()?.set === "settings") return editSetting();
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
      if (plain && (event.key === "." || event.key === "s")) return toggleSettings();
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

    // yy: the row the cursor's on — what it does and its key (or a
    // setting and its value) — to the clipboard, e.g. "Tabs mode · Close
    // the tab: x". A lone y waits for the second.
    async function copyRow() {
      const entry = currentEntry();
      if (!entry) {
        ui.notice = "Nothing here to copy.";
        return paint();
      }
      const label = entry.row.querySelector(".label").textContent.trim();
      const keyText = entry.row.querySelector(".key").textContent.trim();
      const value = keyText && keyText !== "…" ? keyText : "unbound";
      const where = entry.set === "settings" ? "Setting" : SETS[entry.set] ? SETS[entry.set].title : "";
      const text = `${where ? where + " · " : ""}${label}: ${value}`;
      let copied = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Pages that refuse the clipboard API: the old way, from inside
        // the key press.
        const area = document.createElement("textarea");
        area.value = text;
        area.style.cssText = "position:fixed;opacity:0";
        document.documentElement.append(area);
        area.select();
        copied = document.execCommand("copy");
        area.remove();
      }
      // A yellow flash on the row, as yy elsewhere.
      entry.row.style.transition = "background 0.6s";
      entry.row.style.background = "rgba(249,226,175,0.35)";
      setTimeout(() => (entry.row.style.background = ""), 350);
      ui.notice = copied ? `Copied: ${text}` : "Couldn't copy (the page blocks the clipboard).";
      paint();
    }

    function handleKey(event) {
      event.preventDefault();
      event.stopPropagation();
      if (ui.closed || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      // yy (not while typing a search, a setting or recording a key).
      if (ui.view !== "menu" && !ui.editing && !ui.searching && !ui.recording) {
        const isY = event.key === "y" && !event.ctrlKey && !event.altKey && !event.metaKey;
        if (isY && ui.yPending) {
          ui.yPending = false;
          return copyRow();
        }
        ui.yPending = isY;
        if (isY) {
          ui.notice = "y — y again copies this row (what it does and its key)";
          return paint();
        }
      }
      if (ui.view === "menu") return handleMenuKey(event);
      if (ui.editing) return handleEditKey(event);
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
      if (plain && (event.key === "." || event.key === "s")) return toggleSettings();
      const entry = currentEntry();
      if (entry && entry.set === "settings") {
        if (event.key === "Enter" || (plain && event.key === "l")) return editSetting();
        if (plain && event.key === "r" && ui.settingsState) return applySetting(SETS.settings.reset(ui.settingsState, name), name);
        if (event.key === "Backspace" || event.key === "Delete") {
          ui.notice = "r puts a setting back to its default.";
          return paint();
        }
      }
      if (event.key === "Enter") return startRecording();
      if ((event.key === "Backspace" || event.key === "Delete") && name && ui.state) return apply(set.unbind(ui.state, name));
      if (plain && event.key === "r" && name && ui.state) return apply(set.reset(ui.state, name));
      if (event.key === "ArrowDown") return move(1);
      if (event.key === "ArrowUp") return move(-1);
      runMove(resolveMove(event));
    }

    // The course's marks changed while this is open: drawn again.
    const repaintMine = () => !ui.closed && paint();
    repaintForTutor = repaintMine;
    function close() {
      if (ui.closed) return;
      ui.closed = true;
      if (repaintForTutor === repaintMine) repaintForTutor = null;
      openPanels.delete(ui);
      clearTimeout(ui.commitTimer);
      host.remove();
      if (changes.size) showSummary([...changes.values()]);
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
      get showSettings() {
        return ui.showSettings;
      },
      get editing() {
        return ui.editing;
      },
      get changes() {
        return [...changes.values()];
      },
      host
    };
  }

  // Is a key being recorded (or a setting typed) in an open panel? Then
  // global-hotkeys.js's always-on new-tab key leaves the press alone, so
  // it can be recorded as a binding.
  function isRecording() {
    return [...openPanels].some((ui) => ui.recording || ui.editing);
  }

  globalThis.VimscopeKeysPanel = { open, SET_ORDER, takeSummaryKey, isRecording };
})();
