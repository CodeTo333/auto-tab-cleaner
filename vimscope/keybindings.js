const KEY_TABS = "vimscopeGlobalKeyTabs";
const KEY_SEARCH = "vimscopeGlobalKeySearch";
const KEY_BOOKMARKS = "vimscopeGlobalKeyBookmarks";
const KEY_BOOKMARK_PAGE = "vimscopeGlobalKeyBookmarkPage";
const KEY_NEW_TAB = "vimscopeGlobalKeyNewTab";
const KEY_NEW_TAB_TABS = "vimscopeGlobalKeyNewTabTabs";
const KEY_NEW_TAB_SEARCH = "vimscopeGlobalKeyNewTabSearch";
const KEY_NEW_TAB_BOOKMARKS = "vimscopeGlobalKeyNewTabBookmarks";
const OPTIONAL_TRIGGERS = globalThis.VimscopePageNavKeymap.OPTIONAL_TRIGGERS;

const DEFAULTS = globalThis.VimscopePageNavKeymap.PICKER_TRIGGER_DEFAULTS;

const inputs = {
  [KEY_TABS]: document.getElementById("key-tabs"),
  [KEY_SEARCH]: document.getElementById("key-search"),
  [KEY_BOOKMARKS]: document.getElementById("key-bookmarks"),
  [KEY_BOOKMARK_PAGE]: document.getElementById("key-bookmark-page"),
  [KEY_NEW_TAB]: document.getElementById("key-new-tab"),
  [KEY_NEW_TAB_TABS]: document.getElementById("key-new-tab-tabs"),
  [KEY_NEW_TAB_SEARCH]: document.getElementById("key-new-tab-search"),
  [KEY_NEW_TAB_BOOKMARKS]: document.getElementById("key-new-tab-bookmarks")
};

function showTriggers() {
  chrome.storage.local.get(Object.keys(DEFAULTS)).then((result) => {
    for (const key of Object.keys(DEFAULTS)) {
      inputs[key].value = result[key] || DEFAULTS[key];
      if (OPTIONAL_TRIGGERS.includes(key)) inputs[key].placeholder = "(unbound — click and press a key)";
    }
  });
}
showTriggers();
// The ? panel's "Opening the picker" keys save to the same storage.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(DEFAULTS).some((key) => changes[key])) {
    showTriggers();
    renderPageNavWarnings();
  }
});

// A binding is recorded directly off a real keydown in the field itself
// (see the listener below) rather than free-typed — more reliable than
// asking someone to type "Ctrl+Shift+D" correctly by hand, and it's what
// lets a modifier combo be recorded at all (global-hotkeys.js's own
// matchesBinding() expects exactly this "KEY" or "Mod+Mod+KEY" format,
// the same "+"-joined convention chrome.commands' own suggested_key
// strings already use in manifest.json).
//
// Escape cancels the recording (reverts to whatever was already stored,
// same as it would if you just clicked away without pressing anything)
// rather than becoming the binding itself — Escape means "cancel" pretty
// much everywhere else in this extension too. Tab is left alone entirely
// so normal keyboard navigation between fields, and away from them, still
// works; a bare modifier key on its own (Control/Alt/Shift/Meta, e.g. the
// keydown that fires the instant you press Ctrl before also pressing D)
// is ignored rather than recorded, since holding Ctrl alone isn't a real
// binding — the next keydown, once the actual key joins in, carries
// event.ctrlKey already set and is what actually gets recorded.
const IGNORED_KEYS = new Set(["Tab", "Control", "Alt", "Shift", "Meta"]);

function formatBinding(event) {
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  // Shift only counts as a modifier alongside another one — on its own
  // it's already in event.key's case ("O", "?"), which is what
  // global-hotkeys.js's bare-key path matches on.
  if (event.shiftKey && (parts.length || event.metaKey)) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  // No modifier at all: keep the character exactly as reported (preserves
  // the original case-sensitive bare-key behavior — Shift+o is recorded
  // as "O" on its own, the same single capital character that's meant to
  // trigger it, not "Shift+o"). With a modifier, uppercase it purely for
  // display consistency with chrome.commands' own "Ctrl+Shift+K"-style
  // strings elsewhere in this extension — matching itself is already
  // case-insensitive on that path.
  parts.push(parts.length ? event.key.toUpperCase() : event.key);
  return parts.join("+");
}

for (const key of Object.keys(DEFAULTS)) {
  const input = inputs[key];
  input.addEventListener("keydown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      input.blur();
      return;
    }
    if (IGNORED_KEYS.has(event.key)) return;
    // Backspace / Delete unbinds the optional ones (the new-tab variants).
    const unbind = OPTIONAL_TRIGGERS.includes(key) && (event.key === "Backspace" || event.key === "Delete") && !event.ctrlKey && !event.altKey && !event.metaKey;
    const value = unbind ? "" : formatBinding(event);
    input.value = value;
    chrome.storage.local.set({ [key]: value });
    if (unbind) input.blur();
    renderPageNavWarnings();
  });
}

// Sites section — see site-match.js for the storage format and how the
// list is matched. The toolbar popup (action-popup.html) edits the same
// list, so pick up its changes live too, unless you're mid-edit here.
const siteMatch = globalThis.VimscopeSiteMatch;
const siteListTextarea = document.getElementById("site-list");
const siteListStatus = document.getElementById("site-list-status");
const siteListModeRadios = document.querySelectorAll('input[name="site-list-mode"]');

function showSiteSettings({ raw, mode }) {
  if (document.activeElement !== siteListTextarea) siteListTextarea.value = raw;
  for (const radio of siteListModeRadios) radio.checked = radio.value === mode;
}

siteMatch.loadSiteSettings().then(showSiteSettings);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[siteMatch.SITE_LIST_RAW_KEY] || changes[siteMatch.SITE_LIST_MODE_KEY]) {
    siteMatch.loadSiteSettings().then(showSiteSettings);
  }
});

for (const radio of siteListModeRadios) {
  radio.addEventListener("change", () => {
    if (radio.checked) siteMatch.saveSiteListMode(radio.value);
  });
}

// Debounced save-as-you-type, same no-Save-button feel as every other
// field on these settings pages.
let siteListSaveTimer = null;
siteListTextarea.addEventListener("input", () => {
  siteListStatus.textContent = "";
  clearTimeout(siteListSaveTimer);
  siteListSaveTimer = setTimeout(() => {
    siteMatch.saveSiteListRaw(siteListTextarea.value).then((list) => {
      siteListStatus.textContent = `Saved — ${list.length} site${list.length === 1 ? "" : "s"}`;
    });
  }, 300);
});

// Inside-the-picker section — picker-keymap.js has the per-mode action
// lists, defaults and storage format; picker.js translates every keydown
// through them. One key per action (gg/dd/d5j are built from these, not
// bound separately). Recording a key another action in the same mode
// already uses keeps both bindings and warns; until one is changed, the
// action bound last wins (pickerOrder records that, oldest first).
const pickerKeymap = globalThis.VimscopePickerKeymap;
const pickerKeyNoticeEl = document.getElementById("picker-key-notice");
const pickerKeyWarningsEl = document.getElementById("picker-key-warnings");
const pickerModeButtons = document.querySelectorAll("[data-picker-mode]");
const pickerKeymapState = {
  tabs: pickerKeymap.defaultKeymap("tabs"),
  bookmarks: pickerKeymap.defaultKeymap("bookmarks"),
  marks: pickerKeymap.defaultKeymap("marks"),
  stamps: pickerKeymap.defaultKeymap("stamps")
};
const pickerOrder = { tabs: [], bookmarks: [], marks: [], stamps: [] };
const pickerKeyInputs = { tabs: {}, bookmarks: {}, marks: {}, stamps: {} };
let pickerMode = "tabs";

function pickerLabel(mode, name) {
  return pickerKeymap.MODES[mode].find((a) => a.name === name).label;
}

function showPickerNotice(text) {
  pickerKeyNoticeEl.textContent = text;
}

function savePickerKeymap() {
  const stored = { order: pickerOrder };
  for (const mode of Object.keys(pickerKeymapState)) {
    const defaults = pickerKeymap.defaultKeymap(mode);
    stored[mode] = {};
    for (const [name, binding] of Object.entries(pickerKeymapState[mode])) {
      if (binding !== defaults[name]) stored[mode][name] = binding;
    }
  }
  // The keymap now holds toggleAllWindows explicitly whenever it differs
  // from Ctrl+O, so the old options-page letter has nothing left to say
  // — and left behind, it would override a deliberate reset to Ctrl+O.
  chrome.storage.local.set({ [pickerKeymap.KEYMAP_KEY]: stored });
  chrome.storage.local.remove(pickerKeymap.LEGACY_ALL_WINDOWS_KEY);
  renderPickerWarnings();
}

function setPickerBinding(mode, name, token) {
  const state = pickerKeymapState[mode];
  const others = Object.keys(state).filter((other) => other !== name && token && state[other] === token);
  showPickerNotice(
    others.length
      ? `${token} is also bound to ${others.map((o) => `"${pickerLabel(mode, o)}"`).join(", ")} — ` +
          `"${pickerLabel(mode, name)}" wins for now, since it was bound last. Change one of them to fix this.`
      : ""
  );
  state[name] = token;
  pickerOrder[mode] = [...pickerOrder[mode].filter((n) => n !== name), name];
  pickerKeyInputs[mode][name].value = displayBinding(token);
  savePickerKeymap();
}

function renderPickerWarnings() {
  const warnings = [];
  for (const mode of Object.keys(pickerKeymapState)) {
    const conflicts = pickerKeymap.findConflicts(mode, pickerKeymapState[mode], pickerOrder[mode]);
    const conflicted = new Set(conflicts.flatMap((c) => c.names));
    for (const [name, input] of Object.entries(pickerKeyInputs[mode])) {
      input.classList.toggle("conflict", conflicted.has(name));
    }
    const button = [...pickerModeButtons].find((b) => b.dataset.pickerMode === mode);
    button.classList.toggle("has-conflict", conflicts.length > 0);
    if (mode !== pickerMode) continue;
    for (const { token, names, winner } of conflicts) {
      const losers = names.filter((n) => n !== winner).map((n) => `"${pickerLabel(mode, n)}"`);
      warnings.push(
        `${token} is bound to both "${pickerLabel(mode, winner)}" and ${losers.join(", ")}. ` +
          `"${pickerLabel(mode, winner)}" (bound last) is the one that runs — rebind or unbind one of them.`
      );
    }
  }
  const unbound = pickerKeymap.MODES[pickerMode]
    .filter((a) => !pickerKeymapState[pickerMode][a.name])
    .map((a) => `"${a.label}"`);
  if (unbound.length) warnings.push(`Unbound: ${unbound.join(", ")}.`);
  pickerKeyWarningsEl.replaceChildren(
    ...warnings.map((text) => {
      const p = document.createElement("p");
      p.className = "warning";
      p.textContent = text;
      return p;
    })
  );
}

function attachPickerKeyRecorder(mode, name, input) {
  input.addEventListener("focus", () => {
    input.placeholder = "press a key…";
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      input.blur();
      return;
    }
    if (IGNORED_KEYS.has(event.key)) return;
    if (event.key === "Backspace" || event.key === "Delete") {
      setPickerBinding(mode, name, "");
      return;
    }
    const error = pickerKeymap.bindingError(event);
    if (error) {
      showPickerNotice(error);
      return;
    }
    setPickerBinding(mode, name, pickerKeymap.tokenFromEvent(event));
    input.blur();
  });
}

// A supporter-locked action (picker-keymap's supporter: true): greyed with
// a 🔒 and a note until a supporter key's pasted. Still bindable — until
// then the key opens the options page's Supporter key section.
// supporter: true is any key ($5); a tier name ("socials", "all") needs
// that tier or higher.
function lockSupporterRow(row, label, action) {
  const support = globalThis.VimscopeSupport;
  const price = (support && support.PRICES[action.supporter]) || "$5";
  const note = document.createElement("p");
  note.className = "hint supporter-lock-note";
  note.append(`🔒 Locked: donate ${price} on Ko-fi or add a `);
  const link = document.createElement("a");
  link.href = "options.html#supporter-key-box";
  link.textContent = "supporter key";
  note.append(link, ` of ${price} or more to unlock it. You can bind it now — until then it opens the Supporter key section.`);
  row.after(note);
  const paint = (saved) => {
    const locked = !(support && support.tierAtLeast(saved, action.supporter));
    row.classList.toggle("supporter-locked", locked);
    label.textContent = `${locked ? "🔒 " : ""}${action.label}:`;
    note.hidden = !locked;
  };
  paint(null);
  if (globalThis.VimscopeSupport) globalThis.VimscopeSupport.watch(paint);
}

function buildPickerKeyRows(mode) {
  const container = document.getElementById(`picker-key-bindings-${mode}`);
  let currentGroup = null;
  for (const action of pickerKeymap.MODES[mode]) {
    if (action.group !== currentGroup) {
      currentGroup = action.group;
      const heading = document.createElement("h3");
      heading.textContent = currentGroup;
      container.append(heading);
    }
    const row = document.createElement("label");
    row.className = "row";
    const label = document.createElement("span");
    label.textContent = `${action.label}:`;
    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = displayBinding(action.key);
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "↺";
    reset.title = `Reset to default (${action.key})`;
    reset.addEventListener("click", (event) => {
      event.preventDefault();
      setPickerBinding(mode, action.name, action.key);
    });
    row.append(label, input, reset);
    container.append(row);
    if (action.supporter) lockSupporterRow(row, label, action);
    pickerKeyInputs[mode][action.name] = input;
    attachPickerKeyRecorder(mode, action.name, input);
  }
}

function showPickerMode(mode) {
  pickerMode = mode;
  for (const button of pickerModeButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.pickerMode === mode));
  }
  for (const m of Object.keys(pickerKeymapState)) {
    document.getElementById(`picker-key-bindings-${m}`).hidden = m !== mode;
  }
  showPickerNotice("");
  renderPickerWarnings();
}

buildPickerKeyRows("tabs");
buildPickerKeyRows("bookmarks");
buildPickerKeyRows("marks");
buildPickerKeyRows("stamps");
for (const button of pickerModeButtons) {
  button.addEventListener("click", () => showPickerMode(button.dataset.pickerMode));
}

function loadPickerKeymaps() {
  Promise.all([pickerKeymap.loadKeymap("tabs"), pickerKeymap.loadKeymap("bookmarks"), pickerKeymap.loadKeymap("marks"), pickerKeymap.loadKeymap("stamps")]).then(([tabs, bookmarks, marks, stamps]) => {
    pickerKeymapState.tabs = tabs.keymap;
    pickerKeymapState.bookmarks = bookmarks.keymap;
    pickerKeymapState.marks = marks.keymap;
    pickerKeymapState.stamps = stamps.keymap;
    pickerOrder.tabs = tabs.order;
    pickerOrder.bookmarks = bookmarks.order;
    pickerOrder.marks = marks.order;
    pickerOrder.stamps = stamps.order;
    for (const mode of Object.keys(pickerKeymapState)) {
      for (const [name, input] of Object.entries(pickerKeyInputs[mode])) {
        input.value = displayBinding(pickerKeymapState[mode][name]);
      }
    }
    renderPickerWarnings();
  });
}

loadPickerKeymaps();

// The picker's own ? panel edits the same keymap — pick that up live,
// unless a field here is mid-recording.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[pickerKeymap.KEYMAP_KEY]) return;
  if (Object.values(pickerKeyInputs).some((inputs) => Object.values(inputs).includes(document.activeElement))) return;
  loadPickerKeymaps();
});

document.getElementById("picker-key-reset-all").addEventListener("click", () => {
  pickerKeymapState[pickerMode] = pickerKeymap.defaultKeymap(pickerMode);
  pickerOrder[pickerMode] = [];
  for (const [name, input] of Object.entries(pickerKeyInputs[pickerMode])) {
    input.value = displayBinding(pickerKeymapState[pickerMode][name]);
  }
  showPickerNotice("");
  savePickerKeymap();
});

// Page navigation section — page-nav-keymap.js has the action list,
// defaults and storage format; page-nav.js is what acts on them. Unlike
// the four bindings above, these can be multi-key sequences ("g g"), so
// recording works differently: each keypress appends to the sequence, and
// it's saved once you stop typing for a moment (or press Enter).
const pageNavKeymap = globalThis.VimscopePageNavKeymap;
const pageNavEnabledCheckbox = document.getElementById("page-nav-enabled");
const pageNavBindingsEl = document.getElementById("page-nav-bindings");
const pageNavWarningsEl = document.getElementById("page-nav-warnings");
const PAGE_NAV_COMMIT_DELAY_MS = 800;

let pageNavKeymapState = pageNavKeymap.defaultKeymap();
const pageNavInputs = {};

function displayBinding(binding) {
  return binding ? binding : "(unbound)";
}

function savePageNavKeymap() {
  pageNavKeymap.saveKeymap(pageNavKeymapState);
  renderPageNavWarnings();
}

// See page-nav-keymap.js's keymapWarnings().
function renderPageNavWarnings() {
  const triggerValues = Object.values(inputs).map((input) => input.value);
  const warnings = pageNavKeymap.keymapWarnings(pageNavKeymapState, triggerValues);
  pageNavWarningsEl.replaceChildren(
    ...warnings.map(({ text }) => {
      const p = document.createElement("p");
      p.className = "warning";
      p.textContent = text;
      return p;
    })
  );
}

function buildPageNavRows() {
  let currentGroup = null;
  for (const action of pageNavKeymap.ACTIONS) {
    if (action.group !== currentGroup) {
      currentGroup = action.group;
      const heading = document.createElement("h3");
      heading.textContent = currentGroup;
      pageNavBindingsEl.append(heading);
    }
    const row = document.createElement("label");
    row.className = "row";
    const label = document.createElement("span");
    label.textContent = `${action.label}:`;
    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.autocomplete = "off";
    input.spellcheck = false;
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "↺";
    reset.title = `Reset to default (${action.key})`;
    reset.addEventListener("click", (event) => {
      event.preventDefault();
      pageNavKeymapState[action.name] = action.key;
      input.value = displayBinding(action.key);
      savePageNavKeymap();
    });
    row.append(label, input, reset);
    pageNavBindingsEl.append(row);
    if (action.supporter) lockSupporterRow(row, label, action);
    pageNavInputs[action.name] = input;
    attachSequenceRecorder(action.name, input);
  }
}

// Escape cancels (keeps the old binding); Backspace/Delete as the first
// key unbinds the action; Tab is left alone for keyboard navigation;
// bare modifier keydowns are ignored, same as the four bindings above.
function attachSequenceRecorder(name, input) {
  let recorded = [];
  let commitTimer = null;

  function commit() {
    clearTimeout(commitTimer);
    if (!recorded.length) return;
    pageNavKeymapState[name] = recorded.join(" ");
    recorded = [];
    input.value = displayBinding(pageNavKeymapState[name]);
    savePageNavKeymap();
  }

  function cancel() {
    clearTimeout(commitTimer);
    recorded = [];
    input.value = displayBinding(pageNavKeymapState[name]);
  }

  input.addEventListener("focus", () => {
    recorded = [];
    input.placeholder = "press keys…";
  });
  input.addEventListener("blur", () => {
    if (recorded.length) commit();
    else cancel();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      cancel();
      input.blur();
      return;
    }
    if (IGNORED_KEYS.has(event.key)) return;
    if (event.key === "Enter" && recorded.length) {
      commit();
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && !recorded.length) {
      pageNavKeymapState[name] = "";
      input.value = displayBinding("");
      savePageNavKeymap();
      return;
    }
    recorded.push(pageNavKeymap.tokenFromEvent(event));
    input.value = recorded.join(" ") + " …";
    clearTimeout(commitTimer);
    commitTimer = setTimeout(commit, PAGE_NAV_COMMIT_DELAY_MS);
  });
}

buildPageNavRows();

chrome.storage.local.get([pageNavKeymap.ENABLED_KEY, pageNavKeymap.KEYMAP_KEY, ...Object.keys(DEFAULTS)]).then((result) => {
  pageNavEnabledCheckbox.checked = result[pageNavKeymap.ENABLED_KEY] !== false;
  pageNavKeymapState = pageNavKeymap.resolveKeymap(result[pageNavKeymap.KEYMAP_KEY]);
  for (const [name, input] of Object.entries(pageNavInputs)) input.value = displayBinding(pageNavKeymapState[name]);
  renderPageNavWarnings();
});

// The ? panel on pages edits the same keymap — pick that up live, unless
// a field here has focus (it may be mid-recording).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[pageNavKeymap.KEYMAP_KEY]) return;
  if (Object.values(pageNavInputs).includes(document.activeElement)) return;
  pageNavKeymapState = pageNavKeymap.resolveKeymap(changes[pageNavKeymap.KEYMAP_KEY].newValue);
  for (const [name, input] of Object.entries(pageNavInputs)) input.value = displayBinding(pageNavKeymapState[name]);
  renderPageNavWarnings();
});

pageNavEnabledCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.ENABLED_KEY]: pageNavEnabledCheckbox.checked });
});

document.getElementById("page-nav-reset-all").addEventListener("click", () => {
  pageNavKeymapState = pageNavKeymap.defaultKeymap();
  for (const [name, input] of Object.entries(pageNavInputs)) input.value = displayBinding(pageNavKeymapState[name]);
  savePageNavKeymap();
});

// Browser shortcuts section — the manifest "commands", as the browser
// currently has them. Re-read whenever this page regains focus, since
// they're changed on the browser's own shortcuts page in another tab.
const COMMAND_LABELS = {
  "open-tab-scope": "Open the tabs picker",
  "open-bookmark-scope": "Open the bookmarks picker",
  "open-tab-scope-search": "Open the tabs picker, straight into fuzzy search",
  "bookmark-current-page": "Bookmark this page (choose a folder)",
  _execute_action: "Open the toolbar popup (site list)"
};
const browserShortcutsList = document.getElementById("browser-shortcuts-list");

async function renderBrowserShortcuts() {
  const commands = await chrome.commands.getAll();
  browserShortcutsList.replaceChildren(
    ...commands.map(({ name, description, shortcut }) => {
      const row = document.createElement("div");
      row.className = "row";
      const label = document.createElement("span");
      label.textContent = `${COMMAND_LABELS[name] || description || name}:`;
      const value = document.createElement("code");
      value.textContent = shortcut || "not set";
      if (!shortcut && name !== "_execute_action") value.style.color = "#f38ba8";
      row.append(label, value);
      return row;
    })
  );
}
renderBrowserShortcuts();
window.addEventListener("focus", renderBrowserShortcuts);
document.getElementById("open-shortcuts-page").addEventListener("click", () => {
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
});


// ---------------------------------------------------------------------
// Custom commands (custom-commands.js) — named step lists, saved as you
// type. Their keys are page-navigation-style sequences, recorded the same
// way as the page-navigation fields above.
const customCommands = globalThis.VimscopeCustomCommands;
const customListEl = document.getElementById("custom-commands-list");
let customState = [];
let customSaveTimer = null;
// Set while this page is the one writing, so its own storage change
// doesn't rebuild the cards under the cursor.
let customSaving = false;

function saveCustomCommands() {
  clearTimeout(customSaveTimer);
  customSaveTimer = setTimeout(() => {
    customSaving = true;
    chrome.storage.local
      .set({ [customCommands.STORAGE_KEY]: customState.map(({ name, steps, key }) => ({ name, steps, key })) })
      .finally(() => setTimeout(() => (customSaving = false), 50));
  }, 300);
}

// Key clashes with the page-navigation keys, the picker trigger keys and
// other custom commands: the same rules as keymapWarnings() — a binding
// that's equal to, or starts with, another can't fire as things stand.
function customKeyWarning(command) {
  const tokens = pageNavKeymap.splitBinding(command.key);
  if (!tokens.length) return "";
  const triggers = Object.values(inputs).map((input) => input.value).filter(Boolean);
  if (triggers.includes(tokens[0])) return `${tokens[0]} opens the picker, so this key never reaches the command`;
  const others = [
    ...pageNavKeymap.ACTIONS.map((a) => ({ label: a.label, tokens: pageNavKeymap.splitBinding(pageNavKeymapState[a.name]) })),
    ...customState.filter((c) => c !== command).map((c) => ({ label: `custom command "${c.name}"`, tokens: pageNavKeymap.splitBinding(c.key) }))
  ].filter((o) => o.tokens.length);
  for (const o of others) {
    const shorter = o.tokens.length <= tokens.length ? o.tokens : tokens;
    const longer = shorter === o.tokens ? tokens : o.tokens;
    if (!shorter.every((t, i) => t === longer[i])) continue;
    if (o.tokens.length === tokens.length) return `same key as "${o.label}"`;
    return o.tokens.length < tokens.length
      ? `"${o.label}" (${o.tokens.join(" ")}) runs first, so this never fires`
      : `this runs before "${o.label}" (${o.tokens.join(" ")}) can`;
  }
  return "";
}

function renderCustomStatus(card, command) {
  const names = customState.map((c) => c.name);
  const nameError = customCommands.nameError(command.name, names.filter((n, i) => customState[i] !== command));
  const parsed = customCommands.parse(command.steps, names);
  const keyWarning = customKeyWarning(command);
  const status = card.querySelector(".cc-status");
  const problems = [nameError && "Name: " + nameError, ...parsed.errors, keyWarning && "Key: " + keyWarning].filter(Boolean);
  if (problems.length) {
    status.className = "cc-status bad";
    status.textContent = problems.join(" · ");
  } else if (!parsed.steps.length) {
    status.className = "cc-status";
    status.textContent = "Add some steps.";
  } else {
    status.className = "cc-status ok";
    status.textContent = `✓ ${parsed.steps.length} step${parsed.steps.length === 1 ? "" : "s"} — run with :${command.name}${command.key ? " or " + command.key : ""}`;
  }
}

function renderAllCustomStatuses() {
  customListEl.querySelectorAll(".cc-card").forEach((card, i) => renderCustomStatus(card, customState[i]));
}

// after: what to do once the key changes (save + re-check); site modes
// reuse this with their own.
function attachCustomKeyRecorder(command, input, after = () => {
  saveCustomCommands();
  renderAllCustomStatuses();
}) {
  let recorded = [];
  let commitTimer = null;
  const show = () => (input.value = command.key || "(no key)");
  function commit() {
    clearTimeout(commitTimer);
    if (!recorded.length) return;
    command.key = recorded.join(" ");
    recorded = [];
    show();
    after();
  }
  input.addEventListener("focus", () => {
    recorded = [];
    input.placeholder = "press keys…";
  });
  input.addEventListener("blur", () => {
    if (recorded.length) commit();
    else show();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      recorded = [];
      show();
      input.blur();
      return;
    }
    if (IGNORED_KEYS.has(event.key)) return;
    if (event.key === "Enter" && recorded.length) {
      commit();
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && !recorded.length) {
      command.key = "";
      show();
      after();
      return;
    }
    recorded.push(pageNavKeymap.tokenFromEvent(event));
    input.value = recorded.join(" ") + " …";
    clearTimeout(commitTimer);
    commitTimer = setTimeout(commit, PAGE_NAV_COMMIT_DELAY_MS);
  });
  show();
}

function buildCustomCard(command) {
  const card = document.createElement("div");
  card.className = "cc-card";
  const head = document.createElement("div");
  head.className = "cc-head";
  const name = document.createElement("input");
  name.type = "text";
  name.className = "cc-name";
  name.placeholder = "name";
  name.spellcheck = false;
  name.autocomplete = "off";
  name.value = command.name;
  name.addEventListener("input", () => {
    command.name = name.value.trim().toLowerCase();
    saveCustomCommands();
    renderAllCustomStatuses();
  });
  const keyLabel = document.createElement("span");
  keyLabel.textContent = "key:";
  const key = document.createElement("input");
  key.type = "text";
  key.readOnly = true;
  key.title = "Click, then type a key or key sequence · Backspace clears · Escape cancels";
  attachCustomKeyRecorder(command, key);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Delete";
  remove.addEventListener("click", () => {
    customState = customState.filter((c) => c !== command);
    card.remove();
    saveCustomCommands();
    renderAllCustomStatuses();
  });
  head.append(name, keyLabel, key, remove);
  const steps = document.createElement("textarea");
  steps.className = "cc-steps";
  steps.spellcheck = false;
  steps.placeholder = "close-others; new-tab 2";
  steps.value = command.steps;
  steps.addEventListener("input", () => {
    command.steps = steps.value;
    saveCustomCommands();
    renderAllCustomStatuses();
  });
  const status = document.createElement("div");
  status.className = "cc-status";
  card.append(head, steps, status);
  return card;
}

function renderCustomCommands() {
  customListEl.replaceChildren(...customState.map(buildCustomCard));
  renderAllCustomStatuses();
}

function renderStepReference() {
  const ref = document.getElementById("custom-steps-ref");
  let group = null;
  let dl = null;
  for (const step of customCommands.STEPS) {
    if (step.group !== group) {
      group = step.group;
      const h = document.createElement("h3");
      h.textContent = group;
      dl = document.createElement("dl");
      ref.append(h, dl);
    }
    const dt = document.createElement("dt");
    dt.textContent = step.name + (step.args ? " " + step.args : "");
    const dd = document.createElement("dd");
    dd.style.margin = "0";
    dd.textContent = step.help;
    dl.append(dt, dd);
  }
}

if (customCommands) {
  renderStepReference();
  document.getElementById("custom-command-add").addEventListener("click", () => {
    const command = { name: "", steps: "", key: "" };
    customState.push(command);
    const card = buildCustomCard(command);
    customListEl.append(card);
    renderAllCustomStatuses();
    card.querySelector(".cc-name").focus();
  });
  customCommands.load().then((list) => {
    customState = list;
    renderCustomCommands();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[pageNavKeymap.KEYMAP_KEY]) renderAllCustomStatuses();
    if (!changes[customCommands.STORAGE_KEY] || customSaving) return;
    if (customListEl.contains(document.activeElement)) return;
    customState = customCommands.normalize(changes[customCommands.STORAGE_KEY].newValue);
    renderCustomCommands();
  });
}

// ---------------------------------------------------------------------------
// Site modes (site-modes.js): cards like the custom commands', one per
// mode — name, key, sites, items, label, view, actions — saved as you type.
const siteModes = globalThis.VimscopeSiteModes;
const siteModeListEl = document.getElementById("site-modes-list");
let siteModeState = [];
let siteModeSaveTimer = null;
let siteModeSaving = false;

function saveSiteModes() {
  clearTimeout(siteModeSaveTimer);
  siteModeSaveTimer = setTimeout(() => {
    siteModeSaving = true;
    chrome.storage.local
      .set({ [siteModes.STORAGE_KEY]: siteModeState.map((m) => siteModes.clean(m)) })
      .finally(() => setTimeout(() => (siteModeSaving = false), 50));
  }, 300);
}

function renderSiteModeStatus(card, mode) {
  const status = card.querySelector(".cc-status");
  const errors = siteModes.modeErrors(siteModes.clean(mode));
  const clash = siteModeState.find(
    (m) => m !== mode && m.key && m.key === mode.key && m.sites.trim() === mode.sites.trim()
  );
  if (clash) errors.push(`same key and sites as "${clash.name}" — only the first runs`);
  if (errors.length) {
    status.className = "cc-status bad";
    status.textContent = errors.join(" · ");
    return;
  }
  const n = siteModes.parseActions(mode.actions).actions.length;
  const sites = VimscopeSiteMatch.parseSiteList(mode.sites);
  status.className = "cc-status ok";
  status.textContent =
    `✓ ${n} action${n === 1 ? "" : "s"}` +
    (mode.key ? ` — press ${mode.key} on ${sites.join(", ")}` : " — give it a key to use it");
}

function renderAllSiteModeStatuses() {
  siteModeListEl.querySelectorAll(".cc-card").forEach((card, i) => renderSiteModeStatus(card, siteModeState[i]));
}

function siteModeField(card, mode, field, { label, textarea = false, placeholder = "", rows = 2 }) {
  const wrap = document.createElement("label");
  wrap.className = "sm-field";
  const caption = document.createElement("span");
  caption.textContent = label;
  const input = document.createElement(textarea ? "textarea" : "input");
  if (!textarea) input.type = "text";
  else {
    input.rows = rows;
    input.wrap = "off";
  }
  input.spellcheck = false;
  input.autocomplete = "off";
  input.placeholder = placeholder;
  input.value = mode[field];
  input.addEventListener("input", () => {
    mode[field] = input.value;
    saveSiteModes();
    renderSiteModeStatus(card, mode);
  });
  wrap.append(caption, input);
  return wrap;
}

function buildSiteModeCard(mode) {
  const card = document.createElement("div");
  card.className = "cc-card";
  const head = document.createElement("div");
  head.className = "cc-head";
  const name = document.createElement("input");
  name.type = "text";
  name.className = "cc-name";
  name.placeholder = "name";
  name.spellcheck = false;
  name.value = mode.name;
  name.addEventListener("input", () => {
    mode.name = name.value;
    saveSiteModes();
    renderSiteModeStatus(card, mode);
  });
  const keyLabel = document.createElement("span");
  keyLabel.textContent = "key:";
  const key = document.createElement("input");
  key.type = "text";
  key.readOnly = true;
  key.title = "Click, then type a key or key sequence · Backspace clears · Escape cancels";
  attachCustomKeyRecorder(mode, key, () => {
    saveSiteModes();
    renderAllSiteModeStatuses();
  });
  const viewLabel = document.createElement("span");
  viewLabel.textContent = "opens as:";
  const view = document.createElement("select");
  for (const [value, text] of [["page", "outline on the page"], ["list", "list"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    view.append(option);
  }
  view.value = mode.view;
  view.addEventListener("change", () => {
    mode.view = view.value;
    saveSiteModes();
  });
  const startLabel = document.createElement("span");
  startLabel.textContent = "starts on:";
  const start = document.createElement("select");
  start.title = "Which one is outlined when you press the key again on the same page";
  for (const [value, text] of [["last", "the one you were last on"], ["middle", "the one nearest the middle"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    start.append(option);
  }
  start.value = mode.start;
  start.addEventListener("change", () => {
    mode.start = start.value;
    saveSiteModes();
  });
  const afterLabel = document.createElement("span");
  afterLabel.textContent = "after loading more:";
  const after = document.createElement("select");
  after.title = 'Where the outline goes when you press e / x on a "N more replies" or "View more comments" button';
  for (const [value, text] of [["above", "the one just above (at once)"], ["first", "the first one it loads"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    after.append(option);
  }
  after.value = mode.afterLoad;
  after.addEventListener("change", () => {
    mode.afterLoad = after.value;
    saveSiteModes();
  });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Delete";
  remove.addEventListener("click", () => {
    siteModeState = siteModeState.filter((m) => m !== mode);
    card.remove();
    saveSiteModes();
    renderAllSiteModeStatuses();
  });
  head.append(name, keyLabel, key, viewLabel, view, startLabel, start, afterLabel, after, remove);
  const grid = document.createElement("div");
  grid.className = "sm-grid";
  grid.append(
    siteModeField(card, mode, "sites", { label: "sites", textarea: true, placeholder: "youtube.com/watch", rows: Math.max(2, mode.sites.split("\n").length) }),
    siteModeField(card, mode, "items", { label: "items", placeholder: "ytd-comment-view-model" }),
    siteModeField(card, mode, "label", { label: "list label", placeholder: "#author-text, #content-text  (empty = the item's text)" }),
    siteModeField(card, mode, "thread", { label: "thread", placeholder: "ytd-comment-thread-renderer  (for { and }; empty = the item and what's nested in it)" }),
    siteModeField(card, mode, "actions", {
      label: "actions",
      textarea: true,
      rows: Math.max(3, mode.actions.split("\n").length + 1),
      placeholder: "l like: click #like-button button\nr reply: type #reply-button-end button"
    })
  );
  const status = document.createElement("div");
  status.className = "cc-status";
  card.append(head, grid, status);
  return card;
}

function renderSiteModes() {
  siteModeListEl.replaceChildren(...siteModeState.map(buildSiteModeCard));
  renderAllSiteModeStatuses();
}

function renderSiteModeReference() {
  const dl = document.getElementById("site-mode-steps-ref");
  for (const [verb, help] of Object.entries(siteModes.VERBS)) {
    const dt = document.createElement("dt");
    dt.textContent = verb + (verb === "wait" ? " <ms>" : verb === "run" ? " <command>" : " [target]");
    const dd = document.createElement("dd");
    dd.style.margin = "0";
    dd.textContent = help;
    dl.append(dt, dd);
  }
}

if (siteModes && siteModeListEl) {
  renderSiteModeReference();
  document.getElementById("site-mode-add").addEventListener("click", () => {
    const mode = siteModes.clean({ view: "page" });
    siteModeState.push(mode);
    const card = buildSiteModeCard(mode);
    siteModeListEl.append(card);
    renderAllSiteModeStatuses();
    card.querySelector(".cc-name").focus();
  });
  document.getElementById("site-mode-presets").addEventListener("click", () => {
    const have = new Set(siteModeState.map((m) => m.name));
    const missing = siteModes.PRESETS.filter((p) => !have.has(p.name)).map((p) => siteModes.clean(p));
    if (!missing.length) return;
    siteModeState.push(...missing);
    renderSiteModes();
    saveSiteModes();
  });
  siteModes.load().then((list) => {
    siteModeState = list;
    renderSiteModes();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[siteModes.STORAGE_KEY] || siteModeSaving) return;
    if (siteModeListEl.contains(document.activeElement)) return;
    siteModeState = siteModes.normalize(changes[siteModes.STORAGE_KEY].newValue);
    renderSiteModes();
  });
}

// ---------------------------------------------------------------------------
// Link hint modes (page-nav-keymap.js's HINT_MODES_KEY): cards like the
// custom commands' — name, key, what it labels, where links open.
const hintKm = globalThis.VimscopePageNavKeymap;
const hintModeListEl = document.getElementById("hint-modes-list");
let hintModeState = [];
let hintModeSaving = false;

function saveHintModes() {
  hintModeSaving = true;
  chrome.storage.local
    .set({ [hintKm.HINT_MODES_KEY]: hintModeState.map(hintKm.cleanHintMode) })
    .finally(() => setTimeout(() => (hintModeSaving = false), 50));
}

function renderHintModeStatus(card, mode) {
  const status = card.querySelector(".cc-status");
  const problems = [];
  if (!mode.kinds.length) problems.push("tick at least one thing to label");
  const clash = hintModeState.find((m) => m !== mode && m.key && m.key === mode.key);
  if (clash) problems.push(`same key as "${clash.name || "another hint mode"}" — only the first runs`);
  if (problems.length) {
    status.className = "cc-status bad";
    status.textContent = problems.join(" · ");
    return;
  }
  status.className = "cc-status ok";
  status.textContent = mode.key ? `✓ press ${mode.key} on a page` : "give it a key to use it";
}

function renderAllHintModeStatuses() {
  hintModeListEl.querySelectorAll(".cc-card").forEach((card, i) => renderHintModeStatus(card, hintModeState[i]));
}

function buildHintModeCard(mode) {
  const card = document.createElement("div");
  card.className = "cc-card";
  const head = document.createElement("div");
  head.className = "cc-head";
  const name = document.createElement("input");
  name.type = "text";
  name.className = "cc-name";
  name.placeholder = "name";
  name.spellcheck = false;
  name.value = mode.name;
  name.addEventListener("input", () => {
    mode.name = name.value;
    saveHintModes();
    renderAllHintModeStatuses();
  });
  const keyLabel = document.createElement("span");
  keyLabel.textContent = "key:";
  const key = document.createElement("input");
  key.type = "text";
  key.readOnly = true;
  key.title = "Click, then type a key or key sequence · Backspace clears · Escape cancels";
  attachCustomKeyRecorder(mode, key, () => {
    saveHintModes();
    renderAllHintModeStatuses();
  });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Delete";
  remove.addEventListener("click", () => {
    hintModeState = hintModeState.filter((m) => m !== mode);
    card.remove();
    saveHintModes();
    renderAllHintModeStatuses();
  });
  head.append(name, keyLabel, key, remove);
  const kinds = document.createElement("div");
  kinds.className = "hint-kinds";
  kinds.style.cssText = "display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 6px 0;";
  const box = (text, checked, onChange) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.addEventListener("change", () => {
      onChange(input.checked);
      saveHintModes();
      renderAllHintModeStatuses();
    });
    label.append(input, " " + text);
    return label;
  };
  for (const k of hintKm.HINT_KINDS) {
    kinds.append(
      box(k.label, mode.kinds.includes(k.id), (on) => {
        const set = new Set(mode.kinds);
        on ? set.add(k.id) : set.delete(k.id);
        mode.kinds = hintKm.HINT_KINDS.map((x) => x.id).filter((id) => set.has(id));
      })
    );
  }
  kinds.append(box("Links open in a new tab (Shift switches)", mode.newTab, (on) => (mode.newTab = on)));
  const status = document.createElement("div");
  status.className = "cc-status";
  card.append(head, kinds, status);
  return card;
}

function renderHintModes() {
  hintModeListEl.replaceChildren(...hintModeState.map(buildHintModeCard));
  renderAllHintModeStatuses();
}

if (hintKm && hintModeListEl) {
  document.getElementById("hint-mode-add").addEventListener("click", () => {
    const mode = hintKm.cleanHintMode({ kinds: ["links", "text"] });
    hintModeState.push(mode);
    const card = buildHintModeCard(mode);
    hintModeListEl.append(card);
    saveHintModes();
    renderAllHintModeStatuses();
    card.querySelector(".cc-name").focus();
  });
  chrome.storage.local.get(hintKm.HINT_MODES_KEY).then((r) => {
    hintModeState = hintKm.normalizeHintModes(r[hintKm.HINT_MODES_KEY]);
    renderHintModes();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[hintKm.HINT_MODES_KEY] || hintModeSaving) return;
    if (hintModeListEl.contains(document.activeElement)) return;
    hintModeState = hintKm.normalizeHintModes(changes[hintKm.HINT_MODES_KEY].newValue);
    renderHintModes();
  });
}
