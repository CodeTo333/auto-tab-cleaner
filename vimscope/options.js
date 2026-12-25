const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";
const RELATIVE_NUMBERS_KEY = "vimscopeRelativeNumbers";
const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor";
const DEFAULT_RELATIVE_NUMBER_COLOR = "#f38ba8";
const SELECTION_COLOR_KEY = "vimscopeSelectionColor";
const DEFAULT_SELECTION_COLOR = "#cba6f7";
// Overlay .card size, as a percentage of the viewport (vw/vh) rather than a
// fixed pixel box — see picker.js's own copies of these keys for why (kept
// the size proportional to the screen regardless of page zoom).
const WIDTH_PERCENT_KEY = "vimscopeWidthPercent";
const DEFAULT_WIDTH_PERCENT = 50;
const HEIGHT_PERCENT_KEY = "vimscopeHeightPercent";
const DEFAULT_HEIGHT_PERCENT = 55;
// Font size — same reasoning as the width/height percentages above; see
// picker.js's own copies of these keys (and computeFontSizeValue()) for the
// actual clamp()/constant-mode logic.
const FONT_MIN_KEY = "vimscopeFontMinSize";
const DEFAULT_FONT_MIN = 9;
const FONT_MAX_KEY = "vimscopeFontMaxSize";
const DEFAULT_FONT_MAX = 26;
const FONT_CONSTANT_KEY = "vimscopeFontSizeConstant";
const FONT_LEGACY_KEY = "vimscopeFontSizeLegacy";
const CURSOR_START_KEY = "vimscopeCursorStartOnActiveTab";
// Vim-style scrolloff, shared by tabs mode and bookmarks mode's own main
// list — see picker.js's computeScrolloffScrollTop() for the actual math.
const SCROLLOFF_KEY = "vimscopeScrolloff";
const DEFAULT_SCROLLOFF = 0;
const UNDO_CAP_KEY = "vimscopeUndoCap";
const DEFAULT_UNDO_CAP = 1000;
const BULK_OPEN_CONFIRM_THRESHOLD_KEY = "vimscopeBulkOpenConfirmThreshold";
const DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD = 20;
const TAB_HISTORY_LIMIT_KEY = "vimscopeTabHistoryLimit";
const DEFAULT_TAB_HISTORY_LIMIT = 100;
const BULK_DELETE_CONFIRM_THRESHOLD_KEY = "vimscopeBulkDeleteConfirmThreshold";
const DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD = 20;
const BULK_CLOSE_CONFIRM_THRESHOLD_KEY = "vimscopeBulkCloseConfirmThreshold";
const DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD = 10;
const OPEN_MODE_KEY = "vimscopeOpenMode";
const DEFAULT_OPEN_MODE = "normal";
const OPEN_MODE_FALLBACK_KEY = "vimscopeOpenModeFallback";
const DEFAULT_OPEN_MODE_FALLBACK = "cached";
const OPEN_MODE_FALLBACK_THRESHOLD_KEY = "vimscopeOpenModeFallbackThreshold";
const DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD = 7;
// Same strategies for undo reopening closed tabs (background.js's
// undoRestoreMode()), set separately.
const UNDO_RESTORE_MODE_KEY = "vimscopeUndoRestoreMode";
const DEFAULT_UNDO_RESTORE_MODE = "normal";
const UNDO_RESTORE_FALLBACK_KEY = "vimscopeUndoRestoreFallback";
const DEFAULT_UNDO_RESTORE_FALLBACK = "cached";
const UNDO_RESTORE_FALLBACK_THRESHOLD_KEY = "vimscopeUndoRestoreFallbackThreshold";
const DEFAULT_UNDO_RESTORE_FALLBACK_THRESHOLD = 20;
// Empty string (not stored/absent) means "the bookmarks root" — the
// original, always-been-there default. picker.js's load() reads this same
// key directly to decide where bookmarks mode's folderStack starts.
const START_FOLDER_KEY = "vimscopeStartFolderId";
// Bookmarks mode's / and ? search — how far the search reaches from the
// current folder. Never reaches parent folders either way. Default
// "recursive" (current folder + all subfolders); "folder" limits it to the
// current folder's own direct children only, same scope tabs mode's own
// search has always had.
const BOOKMARKS_SEARCH_SCOPE_KEY = "vimscopeBookmarksSearchScope";
const DEFAULT_BOOKMARKS_SEARCH_SCOPE = "recursive";
// Whether the right-hand preview pane shows a nested search match's folder
// path — see picker.js's own copy of this key for the full rationale.
// Default on.
const SHOW_PREVIEW_PATH_KEY = "vimscopeBookmarksPreviewPath";
const FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY = "vimscopeFoldersOnlyPreviewBookmarks";
// Per-insert-family-key toggle (tabs mode) — see picker.js's own comment on
// its copy of this key for the full rationale (independently configurable
// per key, all six default on).
const INSERT_JUMP_KEY = "vimscopeInsertJumpAfter";
const INSERT_SUGGESTIONS_OPEN_KEY = "vimscopeInsertSuggestionsOpen";
const DEFAULT_INSERT_JUMP_AFTER = { i: true, I: true, a: true, A: true, "0": true, $: true };
// Only gates whether blank.html auto-opens the picker on a real New Tab
// Page open — the chrome_url_overrides.newtab manifest entry itself can't
// be toggled at runtime (see blank.js's own comment). Default on.
const NTP_ENABLED_KEY = "vimscopeNtpOverrideEnabled";

const keepOpenCheckbox = document.getElementById("keep-open");
const insertJumpCheckboxes = {
  i: document.getElementById("insert-jump-i"),
  I: document.getElementById("insert-jump-I"),
  a: document.getElementById("insert-jump-a"),
  A: document.getElementById("insert-jump-A"),
  "0": document.getElementById("insert-jump-0"),
  $: document.getElementById("insert-jump-dollar")
};
const relativeNumbersCheckbox = document.getElementById("relative-numbers");
const relativeNumberColorInput = document.getElementById("relative-number-color");
const selectionColorInput = document.getElementById("selection-color");
const widthPercentInput = document.getElementById("picker-width-percent");
const heightPercentInput = document.getElementById("picker-height-percent");
const fontMinSizeInput = document.getElementById("font-min-size");
const fontMaxSizeInput = document.getElementById("font-max-size");
const fontSizeConstantCheckbox = document.getElementById("font-size-constant");
const fontSizeLegacyCheckbox = document.getElementById("font-size-legacy");
const cursorStartCheckbox = document.getElementById("cursor-start-active");
const scrolloffInput = document.getElementById("scrolloff");
const LIVE_REFRESH_KEY = "vimscopeLiveRefreshMs";
const DEFAULT_LIVE_REFRESH_MS = 500;
const liveRefreshInput = document.getElementById("live-refresh-ms");
const undoCapInput = document.getElementById("undo-cap");
const bulkOpenConfirmThresholdInput = document.getElementById("bulk-open-confirm-threshold");
const tabHistoryLimitInput = document.getElementById("tab-history-limit");
const bulkDeleteConfirmThresholdInput = document.getElementById("bulk-delete-confirm-threshold");
const bulkCloseConfirmThresholdInput = document.getElementById("bulk-close-confirm-threshold");
const openModeSelect = document.getElementById("open-mode");
const openModeFallbackSelect = document.getElementById("open-mode-fallback");
const openModeFallbackThresholdInput = document.getElementById("open-mode-fallback-threshold");
const startFolderSelect = document.getElementById("start-folder");
const bookmarksSearchScopeSelect = document.getElementById("bookmarks-search-scope");
const bookmarksPreviewPathCheckbox = document.getElementById("bookmarks-preview-path");
const foldersOnlyPreviewBookmarksCheckbox = document.getElementById("folders-only-preview-bookmarks");
const ntpOverrideCheckbox = document.getElementById("ntp-override");

chrome.storage.local
  .get([
    KEEP_OPEN_KEY,
    RELATIVE_NUMBERS_KEY,
    RELATIVE_NUMBER_COLOR_KEY,
    SELECTION_COLOR_KEY,
    WIDTH_PERCENT_KEY,
    HEIGHT_PERCENT_KEY,
    FONT_MIN_KEY,
    FONT_MAX_KEY,
    FONT_CONSTANT_KEY,
    FONT_LEGACY_KEY,
    CURSOR_START_KEY,
    SCROLLOFF_KEY,
    LIVE_REFRESH_KEY,
    UNDO_CAP_KEY,
    BULK_OPEN_CONFIRM_THRESHOLD_KEY,
    TAB_HISTORY_LIMIT_KEY,
    BULK_DELETE_CONFIRM_THRESHOLD_KEY,
    BULK_CLOSE_CONFIRM_THRESHOLD_KEY,
    OPEN_MODE_KEY,
    OPEN_MODE_FALLBACK_KEY,
    OPEN_MODE_FALLBACK_THRESHOLD_KEY,
    NTP_ENABLED_KEY
  ])
  .then((result) => {
    keepOpenCheckbox.checked = !!result[KEEP_OPEN_KEY];
    ntpOverrideCheckbox.checked = NTP_ENABLED_KEY in result ? !!result[NTP_ENABLED_KEY] : true;
    relativeNumbersCheckbox.checked = !!result[RELATIVE_NUMBERS_KEY];
    relativeNumberColorInput.value = result[RELATIVE_NUMBER_COLOR_KEY] || DEFAULT_RELATIVE_NUMBER_COLOR;
    selectionColorInput.value = result[SELECTION_COLOR_KEY] || DEFAULT_SELECTION_COLOR;
    widthPercentInput.value = Number.isFinite(result[WIDTH_PERCENT_KEY]) && result[WIDTH_PERCENT_KEY] > 0
      ? result[WIDTH_PERCENT_KEY]
      : DEFAULT_WIDTH_PERCENT;
    heightPercentInput.value = Number.isFinite(result[HEIGHT_PERCENT_KEY]) && result[HEIGHT_PERCENT_KEY] > 0
      ? result[HEIGHT_PERCENT_KEY]
      : DEFAULT_HEIGHT_PERCENT;
    fontMinSizeInput.value = Number.isFinite(result[FONT_MIN_KEY]) && result[FONT_MIN_KEY] > 0
      ? result[FONT_MIN_KEY]
      : DEFAULT_FONT_MIN;
    fontMaxSizeInput.value = Number.isFinite(result[FONT_MAX_KEY]) && result[FONT_MAX_KEY] > 0
      ? result[FONT_MAX_KEY]
      : DEFAULT_FONT_MAX;
    fontSizeConstantCheckbox.checked = !!result[FONT_CONSTANT_KEY];
    fontSizeLegacyCheckbox.checked = !!result[FONT_LEGACY_KEY];
    cursorStartCheckbox.checked = CURSOR_START_KEY in result ? !!result[CURSOR_START_KEY] : true;
    scrolloffInput.value =
      Number.isFinite(result[SCROLLOFF_KEY]) && result[SCROLLOFF_KEY] >= 0
        ? result[SCROLLOFF_KEY]
        : DEFAULT_SCROLLOFF;
    liveRefreshInput.value = Number.isFinite(result[LIVE_REFRESH_KEY]) ? result[LIVE_REFRESH_KEY] : DEFAULT_LIVE_REFRESH_MS;
    undoCapInput.value = Number.isFinite(result[UNDO_CAP_KEY]) ? result[UNDO_CAP_KEY] : DEFAULT_UNDO_CAP;
    bulkOpenConfirmThresholdInput.value = Number.isFinite(result[BULK_OPEN_CONFIRM_THRESHOLD_KEY])
      ? result[BULK_OPEN_CONFIRM_THRESHOLD_KEY]
      : DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD;
    tabHistoryLimitInput.value = Number.isFinite(result[TAB_HISTORY_LIMIT_KEY])
      ? result[TAB_HISTORY_LIMIT_KEY]
      : DEFAULT_TAB_HISTORY_LIMIT;
    bulkDeleteConfirmThresholdInput.value = Number.isFinite(result[BULK_DELETE_CONFIRM_THRESHOLD_KEY])
      ? result[BULK_DELETE_CONFIRM_THRESHOLD_KEY]
      : DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD;
    bulkCloseConfirmThresholdInput.value = Number.isFinite(result[BULK_CLOSE_CONFIRM_THRESHOLD_KEY])
      ? result[BULK_CLOSE_CONFIRM_THRESHOLD_KEY]
      : DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD;
    openModeSelect.value = result[OPEN_MODE_KEY] || DEFAULT_OPEN_MODE;
    openModeFallbackSelect.value = result[OPEN_MODE_FALLBACK_KEY] || DEFAULT_OPEN_MODE_FALLBACK;
    openModeFallbackThresholdInput.value = Number.isFinite(result[OPEN_MODE_FALLBACK_THRESHOLD_KEY])
      ? result[OPEN_MODE_FALLBACK_THRESHOLD_KEY]
      : DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD;
  });

// Populates the starting-folder <select> with every real bookmark folder,
// indented by depth — a separate chrome.bookmarks.getTree() call (options
// pages are privileged, same as picker.js's own background-relayed bulk
// operations) rather than part of the chrome.storage.local batch above,
// since this is reading the actual bookmarks tree, not a stored setting.
// The synthetic tree root itself isn't added as its own option — it's
// already represented by the always-present "(Bookmarks root — default)"
// entry, value "".
function populateStartFolderOptions(selectedId) {
  const rootOption = document.createElement("option");
  rootOption.value = "";
  rootOption.textContent = "(Bookmarks root — default)";
  startFolderSelect.innerHTML = "";
  startFolderSelect.appendChild(rootOption);

  chrome.bookmarks.getTree().then((tree) => {
    const walk = (node, depth) => {
      if (!node.children) return;
      if (depth > 0) {
        const opt = document.createElement("option");
        opt.value = node.id;
        opt.textContent = "  ".repeat(depth - 1) + (node.title || "(untitled folder)");
        startFolderSelect.appendChild(opt);
      }
      node.children.forEach((child) => walk(child, depth + 1));
    };
    walk(tree[0], 0);
    startFolderSelect.value = selectedId || "";
  });
}

chrome.storage.local.get(START_FOLDER_KEY).then((result) => {
  populateStartFolderOptions(result[START_FOLDER_KEY] || "");
});

startFolderSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [START_FOLDER_KEY]: startFolderSelect.value });
});

chrome.storage.local.get(INSERT_JUMP_KEY).then((result) => {
  const jump = { ...DEFAULT_INSERT_JUMP_AFTER, ...(result[INSERT_JUMP_KEY] || {}) };
  for (const key of Object.keys(insertJumpCheckboxes)) {
    insertJumpCheckboxes[key].checked = !!jump[key];
  }
});

// Each checkbox only updates its own key within the one stored object —
// read-modify-write, since chrome.storage.local.set on this key would
// otherwise clobber the other five keys' values.
for (const key of Object.keys(insertJumpCheckboxes)) {
  insertJumpCheckboxes[key].addEventListener("change", () => {
    chrome.storage.local.get(INSERT_JUMP_KEY).then((result) => {
      const jump = { ...DEFAULT_INSERT_JUMP_AFTER, ...(result[INSERT_JUMP_KEY] || {}) };
      jump[key] = insertJumpCheckboxes[key].checked;
      chrome.storage.local.set({ [INSERT_JUMP_KEY]: jump });
    });
  });
}

// Picker w label position — read by picker.js's placeHintBadge().
const JUMP_HINT_POSITION_KEY = "vimscopeJumpHintPosition";
const JUMP_HINT_PERCENT_KEY = "vimscopeJumpHintPercent";
const jumpHintPositionSelect = document.getElementById("jump-hint-position");
const jumpHintPercentRow = document.getElementById("jump-hint-percent-row");
const jumpHintPercentRange = document.getElementById("jump-hint-percent");
const jumpHintPercentNumber = document.getElementById("jump-hint-percent-number");

function showJumpHintPercent(percent) {
  jumpHintPercentRange.value = percent;
  jumpHintPercentNumber.value = percent;
}

chrome.storage.local.get([JUMP_HINT_POSITION_KEY, JUMP_HINT_PERCENT_KEY]).then((result) => {
  jumpHintPositionSelect.value = result[JUMP_HINT_POSITION_KEY] || "right";
  jumpHintPercentRow.hidden = jumpHintPositionSelect.value !== "custom";
  showJumpHintPercent(Number.isFinite(result[JUMP_HINT_PERCENT_KEY]) ? result[JUMP_HINT_PERCENT_KEY] : 50);
});

jumpHintPositionSelect.addEventListener("change", () => {
  jumpHintPercentRow.hidden = jumpHintPositionSelect.value !== "custom";
  chrome.storage.local.set({ [JUMP_HINT_POSITION_KEY]: jumpHintPositionSelect.value });
});

for (const input of [jumpHintPercentRange, jumpHintPercentNumber]) {
  input.addEventListener("input", () => {
    if (input.value === "") return;
    const percent = Math.min(100, Math.max(0, Math.round(Number(input.value))));
    if (!Number.isFinite(percent)) return;
    showJumpHintPercent(percent);
    chrome.storage.local.set({ [JUMP_HINT_PERCENT_KEY]: percent });
  });
}

const insertSuggestionsOpenCheckbox = document.getElementById("insert-suggestions-open");
chrome.storage.local.get(INSERT_SUGGESTIONS_OPEN_KEY).then((result) => {
  insertSuggestionsOpenCheckbox.checked = !!result[INSERT_SUGGESTIONS_OPEN_KEY];
});
insertSuggestionsOpenCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [INSERT_SUGGESTIONS_OPEN_KEY]: insertSuggestionsOpenCheckbox.checked });
});

keepOpenCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [KEEP_OPEN_KEY]: keepOpenCheckbox.checked });
});

ntpOverrideCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [NTP_ENABLED_KEY]: ntpOverrideCheckbox.checked });
});

chrome.storage.local.get(BOOKMARKS_SEARCH_SCOPE_KEY).then((result) => {
  bookmarksSearchScopeSelect.value = result[BOOKMARKS_SEARCH_SCOPE_KEY] || DEFAULT_BOOKMARKS_SEARCH_SCOPE;
});

bookmarksSearchScopeSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [BOOKMARKS_SEARCH_SCOPE_KEY]: bookmarksSearchScopeSelect.value });
});

const BOOKMARKS_REGEX_NARROW_KEY = "vimscopeBookmarksRegexNarrow";
const bookmarksRegexNarrowCheckbox = document.getElementById("bookmarks-regex-narrow");
chrome.storage.local.get(BOOKMARKS_REGEX_NARROW_KEY).then((result) => {
  bookmarksRegexNarrowCheckbox.checked = result[BOOKMARKS_REGEX_NARROW_KEY] === true;
});
bookmarksRegexNarrowCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [BOOKMARKS_REGEX_NARROW_KEY]: bookmarksRegexNarrowCheckbox.checked });
});

chrome.storage.local.get(SHOW_PREVIEW_PATH_KEY).then((result) => {
  bookmarksPreviewPathCheckbox.checked = SHOW_PREVIEW_PATH_KEY in result ? !!result[SHOW_PREVIEW_PATH_KEY] : true;
});

bookmarksPreviewPathCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [SHOW_PREVIEW_PATH_KEY]: bookmarksPreviewPathCheckbox.checked });
});

// Bookmarks mode's F flips the same key, so follow it live.
function showFoldersOnlyPreviewBookmarks(result) {
  foldersOnlyPreviewBookmarksCheckbox.checked = result[FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY] !== false;
}
chrome.storage.local.get(FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY).then(showFoldersOnlyPreviewBookmarks);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY in changes) {
    showFoldersOnlyPreviewBookmarks({ [FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY]: changes[FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY].newValue });
  }
});

foldersOnlyPreviewBookmarksCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [FOLDERS_ONLY_PREVIEW_BOOKMARKS_KEY]: foldersOnlyPreviewBookmarksCheckbox.checked });
});

relativeNumbersCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [RELATIVE_NUMBERS_KEY]: relativeNumbersCheckbox.checked });
});

relativeNumberColorInput.addEventListener("input", () => {
  chrome.storage.local.set({ [RELATIVE_NUMBER_COLOR_KEY]: relativeNumberColorInput.value });
});

selectionColorInput.addEventListener("input", () => {
  chrome.storage.local.set({ [SELECTION_COLOR_KEY]: selectionColorInput.value });
});

widthPercentInput.addEventListener("change", () => {
  const n = parseInt(widthPercentInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [WIDTH_PERCENT_KEY]: n });
  } else {
    widthPercentInput.value = DEFAULT_WIDTH_PERCENT;
    chrome.storage.local.set({ [WIDTH_PERCENT_KEY]: DEFAULT_WIDTH_PERCENT });
  }
});

heightPercentInput.addEventListener("change", () => {
  const n = parseInt(heightPercentInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [HEIGHT_PERCENT_KEY]: n });
  } else {
    heightPercentInput.value = DEFAULT_HEIGHT_PERCENT;
    chrome.storage.local.set({ [HEIGHT_PERCENT_KEY]: DEFAULT_HEIGHT_PERCENT });
  }
});

fontMinSizeInput.addEventListener("change", () => {
  const n = parseInt(fontMinSizeInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [FONT_MIN_KEY]: n });
  } else {
    fontMinSizeInput.value = DEFAULT_FONT_MIN;
    chrome.storage.local.set({ [FONT_MIN_KEY]: DEFAULT_FONT_MIN });
  }
});

fontMaxSizeInput.addEventListener("change", () => {
  const n = parseInt(fontMaxSizeInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [FONT_MAX_KEY]: n });
  } else {
    fontMaxSizeInput.value = DEFAULT_FONT_MAX;
    chrome.storage.local.set({ [FONT_MAX_KEY]: DEFAULT_FONT_MAX });
  }
});

fontSizeConstantCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [FONT_CONSTANT_KEY]: fontSizeConstantCheckbox.checked });
});

fontSizeLegacyCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [FONT_LEGACY_KEY]: fontSizeLegacyCheckbox.checked });
});

cursorStartCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [CURSOR_START_KEY]: cursorStartCheckbox.checked });
});

undoCapInput.addEventListener("change", () => {
  const n = parseInt(undoCapInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [UNDO_CAP_KEY]: n });
  } else {
    undoCapInput.value = DEFAULT_UNDO_CAP;
    chrome.storage.local.set({ [UNDO_CAP_KEY]: DEFAULT_UNDO_CAP });
  }
});

liveRefreshInput.addEventListener("change", () => {
  const n = parseInt(liveRefreshInput.value, 10);
  const v = Number.isFinite(n) ? Math.max(100, Math.min(10000, n)) : DEFAULT_LIVE_REFRESH_MS;
  liveRefreshInput.value = v;
  chrome.storage.local.set({ [LIVE_REFRESH_KEY]: v });
});

scrolloffInput.addEventListener("change", () => {
  const n = parseInt(scrolloffInput.value, 10);
  if (Number.isFinite(n) && n >= 0) {
    chrome.storage.local.set({ [SCROLLOFF_KEY]: n });
  } else {
    scrolloffInput.value = DEFAULT_SCROLLOFF;
    chrome.storage.local.set({ [SCROLLOFF_KEY]: DEFAULT_SCROLLOFF });
  }
});

bulkOpenConfirmThresholdInput.addEventListener("change", () => {
  const n = parseInt(bulkOpenConfirmThresholdInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [BULK_OPEN_CONFIRM_THRESHOLD_KEY]: n });
  } else {
    bulkOpenConfirmThresholdInput.value = DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD;
    chrome.storage.local.set({ [BULK_OPEN_CONFIRM_THRESHOLD_KEY]: DEFAULT_BULK_OPEN_CONFIRM_THRESHOLD });
  }
});

tabHistoryLimitInput.addEventListener("change", () => {
  const n = parseInt(tabHistoryLimitInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [TAB_HISTORY_LIMIT_KEY]: n });
  } else {
    tabHistoryLimitInput.value = DEFAULT_TAB_HISTORY_LIMIT;
    chrome.storage.local.set({ [TAB_HISTORY_LIMIT_KEY]: DEFAULT_TAB_HISTORY_LIMIT });
  }
});

bulkDeleteConfirmThresholdInput.addEventListener("change", () => {
  const n = parseInt(bulkDeleteConfirmThresholdInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [BULK_DELETE_CONFIRM_THRESHOLD_KEY]: n });
  } else {
    bulkDeleteConfirmThresholdInput.value = DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD;
    chrome.storage.local.set({ [BULK_DELETE_CONFIRM_THRESHOLD_KEY]: DEFAULT_BULK_DELETE_CONFIRM_THRESHOLD });
  }
});

bulkCloseConfirmThresholdInput.addEventListener("change", () => {
  const n = parseInt(bulkCloseConfirmThresholdInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [BULK_CLOSE_CONFIRM_THRESHOLD_KEY]: n });
  } else {
    bulkCloseConfirmThresholdInput.value = DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD;
    chrome.storage.local.set({ [BULK_CLOSE_CONFIRM_THRESHOLD_KEY]: DEFAULT_BULK_CLOSE_CONFIRM_THRESHOLD });
  }
});

openModeSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [OPEN_MODE_KEY]: openModeSelect.value });
});

openModeFallbackSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [OPEN_MODE_FALLBACK_KEY]: openModeFallbackSelect.value });
});

const undoRestoreModeSelect = document.getElementById("undo-restore-mode");
const undoRestoreFallbackSelect = document.getElementById("undo-restore-fallback");
const undoRestoreFallbackThresholdInput = document.getElementById("undo-restore-fallback-threshold");
chrome.storage.local
  .get([UNDO_RESTORE_MODE_KEY, UNDO_RESTORE_FALLBACK_KEY, UNDO_RESTORE_FALLBACK_THRESHOLD_KEY])
  .then((result) => {
    undoRestoreModeSelect.value = result[UNDO_RESTORE_MODE_KEY] || DEFAULT_UNDO_RESTORE_MODE;
    undoRestoreFallbackSelect.value = result[UNDO_RESTORE_FALLBACK_KEY] || DEFAULT_UNDO_RESTORE_FALLBACK;
    undoRestoreFallbackThresholdInput.value = Number.isFinite(result[UNDO_RESTORE_FALLBACK_THRESHOLD_KEY])
      ? result[UNDO_RESTORE_FALLBACK_THRESHOLD_KEY]
      : DEFAULT_UNDO_RESTORE_FALLBACK_THRESHOLD;
  });
undoRestoreModeSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [UNDO_RESTORE_MODE_KEY]: undoRestoreModeSelect.value });
});
undoRestoreFallbackSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [UNDO_RESTORE_FALLBACK_KEY]: undoRestoreFallbackSelect.value });
});
undoRestoreFallbackThresholdInput.addEventListener("change", () => {
  const n = parseInt(undoRestoreFallbackThresholdInput.value, 10);
  const value = Number.isFinite(n) && n > 0 ? n : DEFAULT_UNDO_RESTORE_FALLBACK_THRESHOLD;
  undoRestoreFallbackThresholdInput.value = value;
  chrome.storage.local.set({ [UNDO_RESTORE_FALLBACK_THRESHOLD_KEY]: value });
});

openModeFallbackThresholdInput.addEventListener("change", () => {
  const n = parseInt(openModeFallbackThresholdInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [OPEN_MODE_FALLBACK_THRESHOLD_KEY]: n });
  } else {
    openModeFallbackThresholdInput.value = DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD;
    chrome.storage.local.set({ [OPEN_MODE_FALLBACK_THRESHOLD_KEY]: DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD });
  }
});


// Vimium-style page navigation (page-nav.js) — storage keys/defaults live
// in page-nav-keymap.js, shared with the content script and
// keybindings.html (which has its own copy of the on/off checkbox).
const pageNavKeymap = globalThis.VimscopePageNavKeymap;
const pageNavEnabledCheckbox = document.getElementById("page-nav-enabled");
const pageNavScrollStepInput = document.getElementById("page-nav-scroll-step");
const pageNavScrollStyleSelect = document.getElementById("page-nav-scroll-style");
const pageNavHintCharsInput = document.getElementById("page-nav-hint-chars");
const pageNavBareTabJumpsCheckbox = document.getElementById("page-nav-bare-tab-jumps");

chrome.storage.local.get(pageNavKeymap.BARE_TAB_JUMPS_KEY).then((result) => {
  pageNavBareTabJumpsCheckbox.checked = result[pageNavKeymap.BARE_TAB_JUMPS_KEY] !== false;
});
pageNavBareTabJumpsCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.BARE_TAB_JUMPS_KEY]: pageNavBareTabJumpsCheckbox.checked });
});

const moveTabWrapBox = document.getElementById("move-tab-wrap");
chrome.storage.local.get("vimscopeMoveTabWrap").then((r) => (moveTabWrapBox.checked = r.vimscopeMoveTabWrap !== false));
moveTabWrapBox.addEventListener("change", () => chrome.storage.local.set({ vimscopeMoveTabWrap: moveTabWrapBox.checked }));

chrome.storage.local
  .get([
    pageNavKeymap.ENABLED_KEY,
    pageNavKeymap.SCROLL_STEP_KEY,
    pageNavKeymap.SMOOTH_SCROLL_KEY,
    pageNavKeymap.HINT_CHARS_KEY
  ])
  .then((result) => {
    pageNavEnabledCheckbox.checked = result[pageNavKeymap.ENABLED_KEY] !== false;
    pageNavScrollStepInput.value =
      Number.isFinite(result[pageNavKeymap.SCROLL_STEP_KEY]) && result[pageNavKeymap.SCROLL_STEP_KEY] > 0
        ? result[pageNavKeymap.SCROLL_STEP_KEY]
        : pageNavKeymap.DEFAULT_SCROLL_STEP;
    pageNavScrollStyleSelect.value = result[pageNavKeymap.SMOOTH_SCROLL_KEY] === false ? "instant" : "smooth";
    showHintChars();
  });

const escapeAlwaysBox = document.getElementById("escape-always-leaves");
chrome.storage.local.get("vimscopeEscapeAlwaysLeaves").then((r) => (escapeAlwaysBox.checked = r.vimscopeEscapeAlwaysLeaves === true));
escapeAlwaysBox.addEventListener("change", () => chrome.storage.local.set({ vimscopeEscapeAlwaysLeaves: escapeAlwaysBox.checked }));

pageNavEnabledCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.ENABLED_KEY]: pageNavEnabledCheckbox.checked });
});

const pageNavScrolloffInput = document.getElementById("page-nav-scrolloff");
chrome.storage.local.get(pageNavKeymap.SCROLLOFF_KEY).then((result) => {
  const so = parseInt(result[pageNavKeymap.SCROLLOFF_KEY], 10);
  pageNavScrolloffInput.value = Number.isFinite(so) && so > 0 ? so : 0;
});
pageNavScrolloffInput.addEventListener("change", () => {
  const so = Math.max(0, Math.min(999, parseInt(pageNavScrolloffInput.value, 10) || 0));
  pageNavScrolloffInput.value = so;
  chrome.storage.local.set({ [pageNavKeymap.SCROLLOFF_KEY]: so });
});

const pageNavLineNumbersSelect = document.getElementById("page-nav-line-numbers");
chrome.storage.local.get(pageNavKeymap.LINE_NUMBERS_KEY).then((result) => {
  const v = result[pageNavKeymap.LINE_NUMBERS_KEY];
  pageNavLineNumbersSelect.value = pageNavKeymap.LINE_NUMBER_STYLES.includes(v) ? v : "off";
});
const pageNavMarksScopeSelect = document.getElementById("page-nav-marks-scope");
chrome.storage.local.get(pageNavKeymap.MARKS_SCOPE_KEY).then((result) => {
  pageNavMarksScopeSelect.value = result[pageNavKeymap.MARKS_SCOPE_KEY] === "shared" ? "shared" : "page";
});
pageNavMarksScopeSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.MARKS_SCOPE_KEY]: pageNavMarksScopeSelect.value });
});

const pageNavElementSearchInput = document.getElementById("page-nav-element-search-seconds");
chrome.storage.local.get(pageNavKeymap.ELEMENT_SEARCH_SECONDS_KEY).then((result) => {
  const v = Number(result[pageNavKeymap.ELEMENT_SEARCH_SECONDS_KEY]);
  pageNavElementSearchInput.value = Number.isFinite(v) && v >= 0 ? v : pageNavKeymap.ELEMENT_SEARCH_SECONDS_DEFAULT;
});
pageNavElementSearchInput.addEventListener("change", () => {
  let v = Number(pageNavElementSearchInput.value);
  if (!Number.isFinite(v) || v < 0) v = pageNavKeymap.ELEMENT_SEARCH_SECONDS_DEFAULT;
  v = Math.min(600, v);
  pageNavElementSearchInput.value = v;
  chrome.storage.local.set({ [pageNavKeymap.ELEMENT_SEARCH_SECONDS_KEY]: v });
});

// Delete feedback (picker.js's showDeleteFeedback()), per mode.
const DELETE_FEEDBACK = [
  ["delete-notice-bookmarks", "vimscopeDeleteNoticeBookmarks", true],
  ["delete-flash-bookmarks", "vimscopeDeleteFlashBookmarks", true],
  ["delete-notice-tabs", "vimscopeDeleteNoticeTabs", true],
  ["delete-flash-tabs", "vimscopeDeleteFlashTabs", false]
];
const deleteFlashStyleSelect = document.getElementById("delete-flash-style");
chrome.storage.local.get("vimscopeDeleteFlashStyle").then((result) => {
  deleteFlashStyleSelect.value = result.vimscopeDeleteFlashStyle === "full" ? "full" : "outline";
});
deleteFlashStyleSelect.addEventListener("change", () => {
  chrome.storage.local.set({ vimscopeDeleteFlashStyle: deleteFlashStyleSelect.value });
});
chrome.storage.local.get(DELETE_FEEDBACK.map(([, key]) => key)).then((result) => {
  for (const [id, key, def] of DELETE_FEEDBACK) {
    const box = document.getElementById(id);
    box.checked = typeof result[key] === "boolean" ? result[key] : def;
    box.addEventListener("change", () => chrome.storage.local.set({ [key]: box.checked }));
  }
});

// Where the new-tab keys (Ctrl+G etc.) open the tab (background.js's
// openNewTabSearch()).
const newTabPositionSelect = document.getElementById("new-tab-position");
chrome.storage.local.get("vimscopeNewTabPosition").then((result) => {
  newTabPositionSelect.value = result.vimscopeNewTabPosition === "end" ? "end" : "right";
});
newTabPositionSelect.addEventListener("change", () => {
  chrome.storage.local.set({ vimscopeNewTabPosition: newTabPositionSelect.value });
});

// What the e menu lists (page-elements.js's KINDS_KEY): each kind on
// unless false.
const ELEMENT_KINDS_KEY = "vimscopeElementsKinds";
const elementKindBoxes = [...document.querySelectorAll("[data-element-kind]")];
function showElementKinds(kinds) {
  for (const box of elementKindBoxes) box.checked = !(kinds && kinds[box.dataset.elementKind] === false);
}
chrome.storage.local.get(ELEMENT_KINDS_KEY).then((r) => showElementKinds(r[ELEMENT_KINDS_KEY]));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[ELEMENT_KINDS_KEY]) showElementKinds(changes[ELEMENT_KINDS_KEY].newValue);
});
for (const box of elementKindBoxes) {
  box.addEventListener("change", async () => {
    const r = await chrome.storage.local.get(ELEMENT_KINDS_KEY);
    chrome.storage.local.set({ [ELEMENT_KINDS_KEY]: { ...(r[ELEMENT_KINDS_KEY] || {}), [box.dataset.elementKind]: box.checked } });
  });
}

// The picker's saved favicon size (picker.js's faviconUrlFor()).
for (const [id, key] of [
  ["unloaded-tag", "vimscopeUnloadedTag"],
  ["dim-unloaded-titles", "vimscopeDimUnloadedTitles"],
  ["dim-unloaded-icons", "vimscopeDimUnloadedIcons"]
]) {
  const box = document.getElementById(id);
  chrome.storage.local.get(key).then((r) => (box.checked = r[key] === true));
  box.addEventListener("change", () => chrome.storage.local.set({ [key]: box.checked }));
}
const skipTransitionsBox = document.getElementById("skip-page-transitions");
chrome.storage.local.get("vimscopeSkipPageTransitions").then((r) => (skipTransitionsBox.checked = r.vimscopeSkipPageTransitions === true));
skipTransitionsBox.addEventListener("change", () => chrome.storage.local.set({ vimscopeSkipPageTransitions: skipTransitionsBox.checked }));
const firstDrawSelect = document.getElementById("first-draw");
chrome.storage.local.get("vimscopePickerFirstDraw").then((r) => {
  firstDrawSelect.value = r.vimscopePickerFirstDraw === "together" ? "together" : "fast";
});
firstDrawSelect.addEventListener("change", () => chrome.storage.local.set({ vimscopePickerFirstDraw: firstDrawSelect.value }));
const faviconSizeSelect = document.getElementById("favicon-size");
chrome.storage.local.get("vimscopeFaviconSize").then((result) => {
  faviconSizeSelect.value = String(result.vimscopeFaviconSize) === "16" ? "16" : "32";
});
faviconSizeSelect.addEventListener("change", () => {
  chrome.storage.local.set({ vimscopeFaviconSize: faviconSizeSelect.value });
});

// Downloads from the page: save dialog or not (background.js).
const downloadAskSelect = document.getElementById("download-ask");
chrome.storage.local.get("vimscopeDownloadAsk").then((result) => {
  const v = result.vimscopeDownloadAsk;
  downloadAskSelect.value = v === "always" ? v : "browser";
});
downloadAskSelect.addEventListener("change", () => {
  chrome.storage.local.set({ vimscopeDownloadAsk: downloadAskSelect.value });
});

// The M marks list (marks-list.js): default sort, line numbers, dock.
const marksDefaultSortSelect = document.getElementById("marks-default-sort");
const marksLineNumbersSelect = document.getElementById("marks-line-numbers");
const marksDockX = document.getElementById("marks-dock-x");
const marksDockW = document.getElementById("marks-dock-w");
const marksDockY = document.getElementById("marks-dock-y");
const marksDockH = document.getElementById("marks-dock-h");
const marksRememberDock = document.getElementById("marks-remember-dock");
const MARKS_BUILT_IN_DOCK = { x: "center", w: 0, y: "top", h: 0 };
function paintMarksDock(dock) {
  const d = { ...MARKS_BUILT_IN_DOCK, ...(dock || {}) };
  marksDockX.value = d.x;
  marksDockY.value = d.y;
  marksDockW.value = Math.round(d.w * 100);
  marksDockH.value = Math.round(d.h * 100);
  marksDockW.disabled = d.x === "full";
  marksDockH.disabled = d.y === "full";
}
function saveMarksDock() {
  const pct = (input) => {
    const v = parseInt(input.value, 10);
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) / 100 : 0;
  };
  const dock = {
    x: marksDockX.value,
    w: marksDockX.value === "full" ? 1 : pct(marksDockW),
    y: marksDockY.value,
    h: marksDockY.value === "full" ? 1 : pct(marksDockH)
  };
  paintMarksDock(dock);
  chrome.storage.local.set({ [pageNavKeymap.MARKS_DEFAULT_DOCK_KEY]: dock });
}
chrome.storage.local
  .get([pageNavKeymap.MARKS_DEFAULT_SORT_KEY, pageNavKeymap.MARKS_LINE_NUMBERS_KEY, pageNavKeymap.MARKS_DEFAULT_DOCK_KEY, pageNavKeymap.MARKS_REMEMBER_DOCK_KEY])
  .then((result) => {
    const sort = result[pageNavKeymap.MARKS_DEFAULT_SORT_KEY];
    marksDefaultSortSelect.value = ["pos", "alpha", "ascii", "time"].includes(sort) ? sort : "pos";
    const ln = result[pageNavKeymap.MARKS_LINE_NUMBERS_KEY];
    marksLineNumbersSelect.value = pageNavKeymap.LINE_NUMBER_STYLES.includes(ln) ? ln : "both";
    paintMarksDock(result[pageNavKeymap.MARKS_DEFAULT_DOCK_KEY]);
    marksRememberDock.checked = !!result[pageNavKeymap.MARKS_REMEMBER_DOCK_KEY];
  });
marksDefaultSortSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.MARKS_DEFAULT_SORT_KEY]: marksDefaultSortSelect.value });
});
marksLineNumbersSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.MARKS_LINE_NUMBERS_KEY]: marksLineNumbersSelect.value });
});
for (const el of [marksDockX, marksDockY, marksDockW, marksDockH]) el.addEventListener("change", saveMarksDock);
marksRememberDock.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.MARKS_REMEMBER_DOCK_KEY]: marksRememberDock.checked });
});

// Video timestamps (video-stamps.js): the colour new ones get.
const stampDefaultColorInput = document.getElementById("stamp-default-color");
chrome.storage.local.get("vimscopeStampDefaultColor").then((result) => {
  const c = result.vimscopeStampDefaultColor;
  stampDefaultColorInput.value = /^#[0-9a-f]{6}$/i.test(c || "") ? c : "#ffd93d";
});
stampDefaultColorInput.addEventListener("change", () => {
  chrome.storage.local.set({ vimscopeStampDefaultColor: stampDefaultColorInput.value });
});
// When a section ends: a note (default on), a pause (default off).
const stampEndNote = document.getElementById("stamp-section-end-note");
const stampEndPause = document.getElementById("stamp-section-end-pause");
chrome.storage.local.get(["vimscopeStampSectionEndNote", "vimscopeStampSectionEndPause"]).then((r) => {
  stampEndNote.checked = r.vimscopeStampSectionEndNote !== false;
  stampEndPause.checked = r.vimscopeStampSectionEndPause === true;
});
stampEndNote.addEventListener("change", () => chrome.storage.local.set({ vimscopeStampSectionEndNote: stampEndNote.checked }));
stampEndPause.addEventListener("change", () => chrome.storage.local.set({ vimscopeStampSectionEndPause: stampEndPause.checked }));
// Undo bringing tabs back lighter (background.js's undoTabMode()), and the
// picker's cursor after u.
for (const [id, key] of [
  ["undo-cached-sites-on", "vimscopeUndoCachedSitesOn"],
  ["undo-load-limit-on", "vimscopeUndoLoadLimitOn"],
  ["undo-cursor-to-restored", "vimscopeUndoCursorToRestored"]
]) {
  const box = document.getElementById(id);
  chrome.storage.local.get(key).then((r) => (box.checked = r[key] === true));
  box.addEventListener("change", () => chrome.storage.local.set({ [key]: box.checked }));
}
const undoCachedSites = document.getElementById("undo-cached-sites");
const undoLoadLimit = document.getElementById("undo-load-limit");
chrome.storage.local.get(["vimscopeUndoCachedSites", "vimscopeUndoLoadLimit"]).then((r) => {
  undoCachedSites.value = typeof r.vimscopeUndoCachedSites === "string" ? r.vimscopeUndoCachedSites : "youtube.com";
  undoLoadLimit.value = Number.isFinite(r.vimscopeUndoLoadLimit) ? r.vimscopeUndoLoadLimit : 4;
});
undoCachedSites.addEventListener("change", () => chrome.storage.local.set({ vimscopeUndoCachedSites: undoCachedSites.value.trim() }));
undoLoadLimit.addEventListener("change", () => {
  const v = Math.round(Number(undoLoadLimit.value));
  const n = Number.isFinite(v) && undoLoadLimit.value !== "" ? Math.min(1000, Math.max(0, v)) : 4;
  undoLoadLimit.value = n;
  chrome.storage.local.set({ vimscopeUndoLoadLimit: n });
});
// Slow loading of Cached tabs (background.js).
const slowLoadBox = document.getElementById("slow-load");
const slowLoadFields = [
  [document.getElementById("slow-load-every"), "vimscopeSlowLoadEvery", 30, 3, 600],
  [document.getElementById("slow-load-cpu"), "vimscopeSlowLoadMaxCpu", 25, 5, 100],
  [document.getElementById("slow-load-mem"), "vimscopeSlowLoadMinFreeMem", 20, 0, 90]
];
chrome.storage.local.get(["vimscopeSlowLoad", ...slowLoadFields.map((f) => f[1])]).then((r) => {
  slowLoadBox.checked = r.vimscopeSlowLoad === true;
  for (const [el, key, def] of slowLoadFields) el.value = Number.isFinite(Number(r[key])) && r[key] != null ? r[key] : def;
});
slowLoadBox.addEventListener("change", () => chrome.storage.local.set({ vimscopeSlowLoad: slowLoadBox.checked }));
for (const [el, key, def, lo, hi] of slowLoadFields) {
  el.addEventListener("change", () => {
    const v = Math.round(Number(el.value));
    const n = Number.isFinite(v) && el.value !== "" ? Math.min(hi, Math.max(lo, v)) : def;
    el.value = n;
    chrome.storage.local.set({ [key]: n });
  });
}
// What it's doing now, while this page is open.
const slowLoadStatus = document.getElementById("slow-load-status");
async function paintSlowLoadStatus() {
  try {
    const r = await chrome.runtime.sendMessage({ type: "vimscope:slow_load_status" });
    if (!r || !r.ok || !slowLoadBox.checked) return (slowLoadStatus.textContent = "");
    const last = r.last ? ` Last check: ${r.last.did}${r.last.cpu != null ? ` (CPU ${Math.round(r.last.cpu * 100)}%` + (r.last.free != null ? `, ${Math.round(r.last.free * 100)}% memory free)` : ")") : ""}.` : "";
    slowLoadStatus.textContent = ` Now: ${r.left} Cached tab${r.left === 1 ? "" : "s"} left.${last}`;
  } catch {}
}
paintSlowLoadStatus();
setInterval(paintSlowLoadStatus, 3000);

const timelineMovesSelect = document.getElementById("timeline-moves");
chrome.storage.local.get("vimscopeTimelineMoves").then((r) => {
  timelineMovesSelect.value = ["lanes", "starts", "startEnd"].includes(r.vimscopeTimelineMoves) ? r.vimscopeTimelineMoves : "lanes";
});
timelineMovesSelect.addEventListener("change", () => chrome.storage.local.set({ vimscopeTimelineMoves: timelineMovesSelect.value }));
// Labels linked to colours: { label (lower-case): "#rrggbb" }.
const STAMP_LINKS_KEY = "vimscopeStampLabelColors";
const stampLinksEl = document.getElementById("stamp-label-colors");
let stampLinks = {};
function paintStampLinks() {
  stampLinksEl.textContent = "";
  const labels = Object.keys(stampLinks).sort();
  if (!labels.length) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "None yet.";
    stampLinksEl.append(p);
  }
  for (const label of labels) {
    const row = document.createElement("label");
    row.className = "row";
    const name = document.createElement("span");
    name.textContent = label;
    const color = document.createElement("input");
    color.type = "color";
    color.value = /^#[0-9a-f]{6}$/i.test(stampLinks[label]) ? stampLinks[label] : "#ffffff";
    color.style.cssText = "width: 4em; padding: 0";
    color.addEventListener("change", () => saveStampLinks({ ...stampLinks, [label]: color.value }));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      const next = { ...stampLinks };
      delete next[label];
      saveStampLinks(next);
    });
    row.append(name, color, remove);
    stampLinksEl.append(row);
  }
}
function saveStampLinks(next) {
  stampLinks = next;
  chrome.storage.local.set({ [STAMP_LINKS_KEY]: next });
  paintStampLinks();
}
chrome.storage.local.get(STAMP_LINKS_KEY).then((r) => {
  stampLinks = r[STAMP_LINKS_KEY] && typeof r[STAMP_LINKS_KEY] === "object" ? r[STAMP_LINKS_KEY] : {};
  paintStampLinks();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STAMP_LINKS_KEY]) {
    stampLinks = changes[STAMP_LINKS_KEY].newValue || {};
    paintStampLinks();
  }
});
document.getElementById("stamp-link-add").addEventListener("click", () => {
  const input = document.getElementById("stamp-link-label");
  const label = input.value.trim().toLowerCase();
  if (!label) return input.focus();
  saveStampLinks({ ...stampLinks, [label]: document.getElementById("stamp-link-color").value });
  input.value = "";
});

const pageNavFindAcrossInput = document.getElementById("page-nav-find-across-lines");
chrome.storage.local.get(pageNavKeymap.FIND_ACROSS_LINES_KEY).then((result) => {
  pageNavFindAcrossInput.checked = result[pageNavKeymap.FIND_ACROSS_LINES_KEY] === true;
});
pageNavFindAcrossInput.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.FIND_ACROSS_LINES_KEY]: pageNavFindAcrossInput.checked });
});
pageNavLineNumbersSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.LINE_NUMBERS_KEY]: pageNavLineNumbersSelect.value });
});

pageNavScrollStepInput.addEventListener("change", () => {
  const n = parseInt(pageNavScrollStepInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [pageNavKeymap.SCROLL_STEP_KEY]: n });
  } else {
    pageNavScrollStepInput.value = pageNavKeymap.DEFAULT_SCROLL_STEP;
    chrome.storage.local.set({ [pageNavKeymap.SCROLL_STEP_KEY]: pageNavKeymap.DEFAULT_SCROLL_STEP });
  }
});

// Stored as a boolean (true = smooth) — page-nav.js reads it that way.
pageNavScrollStyleSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.SMOOTH_SCROLL_KEY]: pageNavScrollStyleSelect.value === "smooth" });
});

// Link hint colours (page-nav-keymap.js's HINT_COLOR_*): each input
// names its storage key.
const hintColorInputs = [...document.querySelectorAll("input[data-hint-color]")];
chrome.storage.local.get(hintColorInputs.map((i) => i.dataset.hintColor)).then((result) => {
  for (const input of hintColorInputs) input.value = result[input.dataset.hintColor] || input.dataset.default;
});
for (const input of hintColorInputs) {
  input.addEventListener("input", () => chrome.storage.local.set({ [input.dataset.hintColor]: input.value }));
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const input of hintColorInputs) {
    const c = changes[input.dataset.hintColor];
    if (c && document.activeElement !== input) input.value = c.newValue || input.dataset.default;
  }
});

const hintStyleSelect = document.getElementById("hint-style");
// The hint characters box: yours, or the style's default (Vimium's for
// Vimium style).
function defaultHintChars() {
  return hintStyleSelect.value === "vimium" ? pageNavKeymap.DEFAULT_HINT_CHARS : pageNavKeymap.DEFAULT_VIMSCOPE_HINT_CHARS;
}
function showHintChars() {
  chrome.storage.local.get([pageNavKeymap.HINT_CHARS_KEY, pageNavKeymap.HINT_STYLE_KEY]).then((r) => {
    hintStyleSelect.value = r[pageNavKeymap.HINT_STYLE_KEY] === "vimium" ? "vimium" : "vimscope";
    pageNavHintCharsInput.value = r[pageNavKeymap.HINT_CHARS_KEY] || defaultHintChars();
    warnHintChars();
  });
}
// Vimscope style: hint characters that also move you (j k h l d u g) type
// labels instead while f's labels are up — say so.
function warnHintChars() {
  const warning = document.getElementById("hint-chars-warning");
  const moving = [..."jkhldug"].filter((c) => pageNavHintCharsInput.value.includes(c));
  warning.hidden = hintStyleSelect.value === "vimium" || !moving.length;
  warning.textContent = `⚠ ${moving.join(" ")} ${moving.length > 1 ? "are" : "is"} in these, so while f's labels are up ${moving.length > 1 ? "they type" : "it types"} labels instead of moving the page. Take ${moving.length > 1 ? "them" : "it"} out to scroll with f's labels up.`;
}
hintStyleSelect.addEventListener("change", () =>
  chrome.storage.local.set({ [pageNavKeymap.HINT_STYLE_KEY]: hintStyleSelect.value }).then(showHintChars)
);

// Labels while the page moves: hide by default or not, the sites that do
// the other, and how long without movement brings hidden ones back.
const hintsHideBox = document.getElementById("hints-hide");
const hintsHideSites = document.getElementById("hints-hide-sites");
const hintsHideSitesLabel = document.getElementById("hints-hide-sites-label");
const hintsReturnMs = document.getElementById("hints-return-ms");
function showHintsHideLabel() {
  hintsHideSitesLabel.textContent = hintsHideBox.checked ? "Sites where labels move with the page:" : "Sites where labels hide while moving:";
}
chrome.storage.local
  .get([pageNavKeymap.HINTS_HIDE_KEY, pageNavKeymap.HINTS_HIDE_SITES_KEY, pageNavKeymap.HINTS_RETURN_MS_KEY])
  .then((r) => {
    hintsHideBox.checked = r[pageNavKeymap.HINTS_HIDE_KEY] === true;
    hintsHideSites.value = r[pageNavKeymap.HINTS_HIDE_SITES_KEY] || "";
    const ms = Number(r[pageNavKeymap.HINTS_RETURN_MS_KEY]);
    hintsReturnMs.value = Number.isFinite(ms) && ms >= 0 ? ms : pageNavKeymap.DEFAULT_HINTS_RETURN_MS;
    showHintsHideLabel();
  });
hintsHideBox.addEventListener("change", () => {
  chrome.storage.local.set({ [pageNavKeymap.HINTS_HIDE_KEY]: hintsHideBox.checked });
  showHintsHideLabel();
});
hintsHideSites.addEventListener("change", () => chrome.storage.local.set({ [pageNavKeymap.HINTS_HIDE_SITES_KEY]: hintsHideSites.value }));
hintsReturnMs.addEventListener("change", () => {
  const ms = Math.min(3000, Math.max(0, Math.round(Number(hintsReturnMs.value))));
  hintsReturnMs.value = Number.isFinite(ms) ? ms : pageNavKeymap.DEFAULT_HINTS_RETURN_MS;
  chrome.storage.local.set({ [pageNavKeymap.HINTS_RETURN_MS_KEY]: Number(hintsReturnMs.value) });
});

const marksPreviewBox = document.getElementById("marks-preview");
chrome.storage.local.get(pageNavKeymap.MARKS_PREVIEW_KEY).then((r) => (marksPreviewBox.checked = r[pageNavKeymap.MARKS_PREVIEW_KEY] === true));
marksPreviewBox.addEventListener("change", () => chrome.storage.local.set({ [pageNavKeymap.MARKS_PREVIEW_KEY]: marksPreviewBox.checked }));

for (const [id, key, def] of [
  ["hints-closed", pageNavKeymap.HINTS_CLOSED_KEY, true],
  ["hints-in-frame", pageNavKeymap.HINTS_IN_FRAME_KEY, false]
]) {
  const box = document.getElementById(id);
  chrome.storage.local.get(key).then((r) => (box.checked = key in r ? r[key] === true : def));
  box.addEventListener("change", () => chrome.storage.local.set({ [key]: box.checked }));
}
const hintShiftPickBox = document.getElementById("hint-shift-pick");
chrome.storage.local.get(pageNavKeymap.HINT_SHIFT_PICK_KEY).then((r) => (hintShiftPickBox.checked = r[pageNavKeymap.HINT_SHIFT_PICK_KEY] !== false));
hintShiftPickBox.addEventListener("change", () => chrome.storage.local.set({ [pageNavKeymap.HINT_SHIFT_PICK_KEY]: hintShiftPickBox.checked }));

const stickyShiftPickBox = document.getElementById("sticky-shift-pick");
chrome.storage.local.get(pageNavKeymap.STICKY_SHIFT_PICK_KEY).then((r) => (stickyShiftPickBox.checked = r[pageNavKeymap.STICKY_SHIFT_PICK_KEY] !== false));
stickyShiftPickBox.addEventListener("change", () => chrome.storage.local.set({ [pageNavKeymap.STICKY_SHIFT_PICK_KEY]: stickyShiftPickBox.checked }));


const stickyHintCharsInput = document.getElementById("sticky-hint-chars");
chrome.storage.local.get(pageNavKeymap.STICKY_HINT_CHARS_KEY).then((r) => {
  stickyHintCharsInput.value = r[pageNavKeymap.STICKY_HINT_CHARS_KEY] || pageNavKeymap.DEFAULT_STICKY_HINT_CHARS;
});
stickyHintCharsInput.addEventListener("change", () => {
  const value = pageNavKeymap.cleanStickyChars(stickyHintCharsInput.value) || pageNavKeymap.DEFAULT_STICKY_HINT_CHARS;
  stickyHintCharsInput.value = value;
  chrome.storage.local.set({ [pageNavKeymap.STICKY_HINT_CHARS_KEY]: value });
});

pageNavHintCharsInput.addEventListener("change", () => {
  const chars = [...new Set(pageNavHintCharsInput.value.toLowerCase().replace(/\s/g, ""))].join("");
  const value = chars.length >= 2 ? chars : defaultHintChars();
  pageNavHintCharsInput.value = value;
  warnHintChars();
  chrome.storage.local.set({ [pageNavKeymap.HINT_CHARS_KEY]: value });
});

// Tabs mode's B — see picker.js's own copy of this key for both
// behaviors.
const SESSION_BOOKMARK_ASK_NAME_KEY = "vimscopeSessionBookmarkAskName";
const sessionBookmarkAskNameCheckbox = document.getElementById("session-bookmark-ask-name");
chrome.storage.local.get(SESSION_BOOKMARK_ASK_NAME_KEY).then((result) => {
  sessionBookmarkAskNameCheckbox.checked = !!result[SESSION_BOOKMARK_ASK_NAME_KEY];
});
sessionBookmarkAskNameCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [SESSION_BOOKMARK_ASK_NAME_KEY]: sessionBookmarkAskNameCheckbox.checked });
});

const NAME_FOLDER_WINDOWS_KEY = "vimscopeNameFolderWindows";
const nameFolderWindowsCheckbox = document.getElementById("name-folder-windows");
chrome.storage.local.get(NAME_FOLDER_WINDOWS_KEY).then((result) => {
  nameFolderWindowsCheckbox.checked = result[NAME_FOLDER_WINDOWS_KEY] !== false;
});
nameFolderWindowsCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [NAME_FOLDER_WINDOWS_KEY]: nameFolderWindowsCheckbox.checked });
});

// Ctrl+D straight into a folder (background.js's quickBookmark).
const QUICK_BOOKMARK_KEY = "vimscopeQuickBookmark";
const quickBookmarkMode = document.getElementById("quick-bookmark-mode");
const quickBookmarkFolder = document.getElementById("quick-bookmark-folder");
const quickBookmarkFolderRow = document.getElementById("quick-bookmark-folder-row");
let quickBookmarkPaths = new Map(); // folder id → [titles from the top]
async function loadQuickBookmark() {
  const [root] = await chrome.bookmarks.getTree();
  const setting = (await chrome.storage.local.get(QUICK_BOOKMARK_KEY))[QUICK_BOOKMARK_KEY] || {};
  quickBookmarkPaths = new Map();
  const options = [];
  const walk = (node, path, depth) => {
    for (const child of node.children || []) {
      if (child.url) continue;
      const childPath = [...path, child.title];
      quickBookmarkPaths.set(child.id, childPath);
      const option = document.createElement("option");
      option.value = child.id;
      option.textContent = "\u00a0\u00a0".repeat(depth) + (child.title || "(untitled)");
      options.push(option);
      walk(child, childPath, depth + 1);
    }
  };
  walk(root, [], 0);
  quickBookmarkFolder.replaceChildren(...options);
  let id = setting.folderId && quickBookmarkPaths.has(String(setting.folderId)) ? String(setting.folderId) : null;
  if (!id && Array.isArray(setting.path)) {
    const want = JSON.stringify(setting.path);
    id = [...quickBookmarkPaths].find(([, p]) => JSON.stringify(p) === want)?.[0] || null;
  }
  quickBookmarkFolder.value = id || (quickBookmarkPaths.has("1") ? "1" : options[0]?.value || "");
  quickBookmarkMode.value = setting.on ? "folder" : "ask";
  quickBookmarkFolderRow.hidden = !setting.on;
}
function saveQuickBookmark() {
  const on = quickBookmarkMode.value === "folder";
  quickBookmarkFolderRow.hidden = !on;
  const folderId = quickBookmarkFolder.value;
  chrome.storage.local.set({
    [QUICK_BOOKMARK_KEY]: { on, folderId, path: quickBookmarkPaths.get(folderId) || [] }
  });
}
loadQuickBookmark();
quickBookmarkMode.addEventListener("change", saveQuickBookmark);
quickBookmarkFolder.addEventListener("change", saveQuickBookmark);

const SESSION_BOOKMARK_LOCATION_KEY = "vimscopeSessionBookmarkLocation";
const sessionBookmarkLocationSelect = document.getElementById("session-bookmark-location");
chrome.storage.local.get(SESSION_BOOKMARK_LOCATION_KEY).then((result) => {
  sessionBookmarkLocationSelect.value = result[SESSION_BOOKMARK_LOCATION_KEY] === "other" ? "other" : "bar";
});
sessionBookmarkLocationSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [SESSION_BOOKMARK_LOCATION_KEY]: sessionBookmarkLocationSelect.value });
});

const BOOKMARK_TABS_MODE_KEY = "vimscopeBookmarkTabsMode";
const bookmarkTabsModeSelect = document.getElementById("bookmark-tabs-mode");
chrome.storage.local.get(BOOKMARK_TABS_MODE_KEY).then((result) => {
  bookmarkTabsModeSelect.value = result[BOOKMARK_TABS_MODE_KEY] === "folderPicker" ? "folderPicker" : "bookmarksBar";
});
bookmarkTabsModeSelect.addEventListener("change", () => {
  chrome.storage.local.set({ [BOOKMARK_TABS_MODE_KEY]: bookmarkTabsModeSelect.value });
});

// Bookmarks mode's Save / Discard / Keep editing dialog on q/Esc/:q — see
// picker.js's own copy of this key.
const BOOKMARKS_CONFIRM_UNSAVED_KEY = "vimscopeBookmarksConfirmUnsaved";
const bookmarksConfirmUnsavedCheckbox = document.getElementById("bookmarks-confirm-unsaved");
chrome.storage.local.get(BOOKMARKS_CONFIRM_UNSAVED_KEY).then((result) => {
  bookmarksConfirmUnsavedCheckbox.checked = !!result[BOOKMARKS_CONFIRM_UNSAVED_KEY];
});
bookmarksConfirmUnsavedCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [BOOKMARKS_CONFIRM_UNSAVED_KEY]: bookmarksConfirmUnsavedCheckbox.checked });
});

// Bookmarks mode: close or stay after Enter / l opens one tab, or several —
// see picker.js's ENTER_ONE_KEY.
for (const [id, key] of [["bookmarks-enter-one", "vimscopeBookmarksEnterOne"], ["bookmarks-enter-many", "vimscopeBookmarksEnterMany"]]) {
  const select = document.getElementById(id);
  const paint = (v) => (select.value = v === "stay" ? "stay" : "close");
  chrome.storage.local.get(key).then((r) => paint(r[key]));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[key]) paint(changes[key].newValue);
  });
  select.addEventListener("change", () => chrome.storage.local.set({ [key]: select.value }));
}

// Page navigation's element list (page-elements.js): default dock, reopen
// where last left, auto-fit. The dock is stored as fractions
// ({ x, w, y, h }); the page shows percentages.
const ELEMENTS_DEFAULT_DOCK_KEY = "vimscopeElementsDefaultDock";
const ELEMENTS_REMEMBER_DOCK_KEY = "vimscopeElementsRememberDock";
const ELEMENTS_AUTO_FIT_KEY = "vimscopeElementsAutoFit";
const ELEMENTS_BUILT_IN_DOCK = { x: "right", w: 0.4, y: "bottom", h: 0.5 };
const elementsDockX = document.getElementById("elements-dock-x");
const elementsDockW = document.getElementById("elements-dock-w");
const elementsDockY = document.getElementById("elements-dock-y");
const elementsDockH = document.getElementById("elements-dock-h");
const elementsRememberDock = document.getElementById("elements-remember-dock");
const elementsAutoFit = document.getElementById("elements-auto-fit");
const ELEMENTS_PREVIEWS_KEY = "vimscopeElementsPreviews";
const elementsPreviews = document.getElementById("elements-previews");

function paintElementsDock(dock) {
  const d = { ...ELEMENTS_BUILT_IN_DOCK, ...(dock || {}) };
  elementsDockX.value = d.x;
  elementsDockY.value = d.y;
  elementsDockW.value = Math.round(d.w * 100);
  elementsDockH.value = Math.round(d.h * 100);
  elementsDockW.disabled = d.x === "full";
  elementsDockH.disabled = d.y === "full";
}

function saveElementsDock() {
  const pct = (input, fallback) => {
    const n = Math.round(Number(input.value));
    return Number.isFinite(n) && n >= 10 && n <= 100 ? n / 100 : fallback;
  };
  const dock = {
    x: elementsDockX.value,
    w: elementsDockX.value === "full" ? 1 : pct(elementsDockW, ELEMENTS_BUILT_IN_DOCK.w),
    y: elementsDockY.value,
    h: elementsDockY.value === "full" ? 1 : pct(elementsDockH, ELEMENTS_BUILT_IN_DOCK.h)
  };
  paintElementsDock(dock);
  chrome.storage.local.set({ [ELEMENTS_DEFAULT_DOCK_KEY]: dock });
}

chrome.storage.local.get([ELEMENTS_DEFAULT_DOCK_KEY, ELEMENTS_REMEMBER_DOCK_KEY, ELEMENTS_AUTO_FIT_KEY, ELEMENTS_PREVIEWS_KEY]).then((result) => {
  elementsPreviews.checked = result[ELEMENTS_PREVIEWS_KEY] !== false;
  paintElementsDock(result[ELEMENTS_DEFAULT_DOCK_KEY]);
  elementsRememberDock.checked = !!result[ELEMENTS_REMEMBER_DOCK_KEY];
  elementsAutoFit.checked = !!result[ELEMENTS_AUTO_FIT_KEY];
});
for (const el of [elementsDockX, elementsDockY]) el.addEventListener("change", saveElementsDock);
for (const el of [elementsDockW, elementsDockH]) el.addEventListener("change", saveElementsDock);
elementsRememberDock.addEventListener("change", () => {
  chrome.storage.local.set({ [ELEMENTS_REMEMBER_DOCK_KEY]: elementsRememberDock.checked });
});
elementsAutoFit.addEventListener("change", () => {
  chrome.storage.local.set({ [ELEMENTS_AUTO_FIT_KEY]: elementsAutoFit.checked });
});
elementsPreviews.addEventListener("change", () => {
  chrome.storage.local.set({ [ELEMENTS_PREVIEWS_KEY]: elementsPreviews.checked });
});
// a / p inside the list flip auto-fit / previews; keep the checkboxes in step.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (ELEMENTS_AUTO_FIT_KEY in changes) elementsAutoFit.checked = !!changes[ELEMENTS_AUTO_FIT_KEY].newValue;
  if (ELEMENTS_PREVIEWS_KEY in changes) elementsPreviews.checked = changes[ELEMENTS_PREVIEWS_KEY].newValue !== false;
});

const TABS_QUIT_KEY = "vimscopeTabsQuitCommands";
const tabsQuitCheckbox = document.getElementById("tabs-quit-commands");
chrome.storage.local.get(TABS_QUIT_KEY).then((result) => {
  tabsQuitCheckbox.checked = result[TABS_QUIT_KEY] !== false;
});
tabsQuitCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [TABS_QUIT_KEY]: tabsQuitCheckbox.checked });
});

const TABS_REGEX_NARROW_KEY = "vimscopeTabsRegexNarrow";
const tabsRegexNarrowCheckbox = document.getElementById("tabs-regex-narrow");
chrome.storage.local.get(TABS_REGEX_NARROW_KEY).then((result) => {
  tabsRegexNarrowCheckbox.checked = result[TABS_REGEX_NARROW_KEY] === true;
});
tabsRegexNarrowCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [TABS_REGEX_NARROW_KEY]: tabsRegexNarrowCheckbox.checked });
});
