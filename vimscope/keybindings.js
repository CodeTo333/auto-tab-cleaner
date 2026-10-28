const KEY_TABS = "vimscopeGlobalKeyTabs";
const KEY_SEARCH = "vimscopeGlobalKeySearch";
const KEY_BOOKMARKS = "vimscopeGlobalKeyBookmarks";
const KEY_BOOKMARK_PAGE = "vimscopeGlobalKeyBookmarkPage";

const DEFAULTS = {
  [KEY_TABS]: "o",
  [KEY_SEARCH]: "/",
  [KEY_BOOKMARKS]: "b",
  [KEY_BOOKMARK_PAGE]: "B"
};

const inputs = {
  [KEY_TABS]: document.getElementById("key-tabs"),
  [KEY_SEARCH]: document.getElementById("key-search"),
  [KEY_BOOKMARKS]: document.getElementById("key-bookmarks"),
  [KEY_BOOKMARK_PAGE]: document.getElementById("key-bookmark-page")
};

chrome.storage.local.get(Object.keys(DEFAULTS)).then((result) => {
  for (const key of Object.keys(DEFAULTS)) {
    inputs[key].value = result[key] || DEFAULTS[key];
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
    const value = formatBinding(event);
    input.value = value;
    chrome.storage.local.set({ [key]: value });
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
  const defaults = pageNavKeymap.defaultKeymap();
  const overrides = {};
  for (const [name, binding] of Object.entries(pageNavKeymapState)) {
    if (binding !== defaults[name]) overrides[name] = binding;
  }
  chrome.storage.local.set({ [pageNavKeymap.KEYMAP_KEY]: overrides });
  renderPageNavWarnings();
}

// Bindings that can never fire as things stand: an exact duplicate, one
// shadowed by a shorter binding it starts with (page-nav.js runs the
// shorter one the moment it's typed — there's no timeout), or one whose
// first key is already one of the picker triggers above (those are
// checked first).
function renderPageNavWarnings() {
  const warnings = [];
  const labelOf = Object.fromEntries(pageNavKeymap.ACTIONS.map((a) => [a.name, a.label]));
  const entries = Object.entries(pageNavKeymapState)
    .map(([name, binding]) => ({ name, binding, tokens: pageNavKeymap.splitBinding(binding) }))
    .filter((e) => e.tokens.length);
  const triggerValues = new Set(Object.values(inputs).map((input) => input.value).filter(Boolean));

  for (const a of entries) {
    if (triggerValues.has(a.tokens[0])) {
      warnings.push(`"${labelOf[a.name]}" (${a.binding}) starts with ${a.tokens[0]}, which opens the picker instead.`);
    }
    for (const b of entries) {
      if (a === b || b.tokens.length > a.tokens.length) continue;
      const prefix = b.tokens.every((t, i) => t === a.tokens[i]);
      if (!prefix) continue;
      if (b.tokens.length === a.tokens.length) {
        if (a.name < b.name) warnings.push(`"${labelOf[a.name]}" and "${labelOf[b.name]}" are both bound to ${a.binding}.`);
      } else {
        warnings.push(`"${labelOf[a.name]}" (${a.binding}) can't be reached — ${b.binding} ("${labelOf[b.name]}") fires first.`);
      }
    }
  }
  pageNavWarningsEl.replaceChildren(
    ...warnings.map((text) => {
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

pageNavEnabledCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.ENABLED_KEY]: pageNavEnabledCheckbox.checked });
});

document.getElementById("page-nav-reset-all").addEventListener("click", () => {
  pageNavKeymapState = pageNavKeymap.defaultKeymap();
  for (const [name, input] of Object.entries(pageNavInputs)) input.value = displayBinding(pageNavKeymapState[name]);
  savePageNavKeymap();
});
