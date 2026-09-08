const KEY_TABS = "vimscopeGlobalKeyTabs";
const KEY_SEARCH = "vimscopeGlobalKeySearch";
const KEY_BOOKMARKS = "vimscopeGlobalKeyBookmarks";
const KEY_BOOKMARK_PAGE = "vimscopeGlobalKeyBookmarkPage";

const DEFAULTS = {
  [KEY_TABS]: "o",
  [KEY_SEARCH]: "/",
  [KEY_BOOKMARKS]: "b",
  [KEY_BOOKMARK_PAGE]: "d"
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
  if (event.shiftKey) parts.push("Shift");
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
  });
}
