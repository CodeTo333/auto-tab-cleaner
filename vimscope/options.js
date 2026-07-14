const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";
const RELATIVE_NUMBERS_KEY = "vimscopeRelativeNumbers";
const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor";
const DEFAULT_RELATIVE_NUMBER_COLOR = "#f38ba8";
const SELECTION_COLOR_KEY = "vimscopeSelectionColor";
const DEFAULT_SELECTION_COLOR = "#cba6f7";
const CURSOR_START_KEY = "vimscopeCursorStartOnActiveTab";
const UNDO_CAP_KEY = "vimscopeUndoCap";
const DEFAULT_UNDO_CAP = 1000;
const PREVIEW_MAX_ITEMS_KEY = "vimscopePreviewMaxItems";
const DEFAULT_PREVIEW_MAX_ITEMS = 60;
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

const keepOpenCheckbox = document.getElementById("keep-open");
const relativeNumbersCheckbox = document.getElementById("relative-numbers");
const relativeNumberColorInput = document.getElementById("relative-number-color");
const selectionColorInput = document.getElementById("selection-color");
const cursorStartCheckbox = document.getElementById("cursor-start-active");
const undoCapInput = document.getElementById("undo-cap");
const previewMaxItemsInput = document.getElementById("preview-max-items");
const bulkOpenConfirmThresholdInput = document.getElementById("bulk-open-confirm-threshold");
const tabHistoryLimitInput = document.getElementById("tab-history-limit");
const bulkDeleteConfirmThresholdInput = document.getElementById("bulk-delete-confirm-threshold");
const bulkCloseConfirmThresholdInput = document.getElementById("bulk-close-confirm-threshold");
const openModeSelect = document.getElementById("open-mode");
const openModeFallbackSelect = document.getElementById("open-mode-fallback");
const openModeFallbackThresholdInput = document.getElementById("open-mode-fallback-threshold");

chrome.storage.local
  .get([
    KEEP_OPEN_KEY,
    RELATIVE_NUMBERS_KEY,
    RELATIVE_NUMBER_COLOR_KEY,
    SELECTION_COLOR_KEY,
    CURSOR_START_KEY,
    UNDO_CAP_KEY,
    PREVIEW_MAX_ITEMS_KEY,
    BULK_OPEN_CONFIRM_THRESHOLD_KEY,
    TAB_HISTORY_LIMIT_KEY,
    BULK_DELETE_CONFIRM_THRESHOLD_KEY,
    BULK_CLOSE_CONFIRM_THRESHOLD_KEY,
    OPEN_MODE_KEY,
    OPEN_MODE_FALLBACK_KEY,
    OPEN_MODE_FALLBACK_THRESHOLD_KEY
  ])
  .then((result) => {
    keepOpenCheckbox.checked = !!result[KEEP_OPEN_KEY];
    relativeNumbersCheckbox.checked = !!result[RELATIVE_NUMBERS_KEY];
    relativeNumberColorInput.value = result[RELATIVE_NUMBER_COLOR_KEY] || DEFAULT_RELATIVE_NUMBER_COLOR;
    selectionColorInput.value = result[SELECTION_COLOR_KEY] || DEFAULT_SELECTION_COLOR;
    cursorStartCheckbox.checked = CURSOR_START_KEY in result ? !!result[CURSOR_START_KEY] : true;
    undoCapInput.value = Number.isFinite(result[UNDO_CAP_KEY]) ? result[UNDO_CAP_KEY] : DEFAULT_UNDO_CAP;
    previewMaxItemsInput.value = Number.isFinite(result[PREVIEW_MAX_ITEMS_KEY])
      ? result[PREVIEW_MAX_ITEMS_KEY]
      : DEFAULT_PREVIEW_MAX_ITEMS;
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

keepOpenCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [KEEP_OPEN_KEY]: keepOpenCheckbox.checked });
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

previewMaxItemsInput.addEventListener("change", () => {
  const n = parseInt(previewMaxItemsInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [PREVIEW_MAX_ITEMS_KEY]: n });
  } else {
    previewMaxItemsInput.value = DEFAULT_PREVIEW_MAX_ITEMS;
    chrome.storage.local.set({ [PREVIEW_MAX_ITEMS_KEY]: DEFAULT_PREVIEW_MAX_ITEMS });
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

openModeFallbackThresholdInput.addEventListener("change", () => {
  const n = parseInt(openModeFallbackThresholdInput.value, 10);
  if (Number.isFinite(n) && n > 0) {
    chrome.storage.local.set({ [OPEN_MODE_FALLBACK_THRESHOLD_KEY]: n });
  } else {
    openModeFallbackThresholdInput.value = DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD;
    chrome.storage.local.set({ [OPEN_MODE_FALLBACK_THRESHOLD_KEY]: DEFAULT_OPEN_MODE_FALLBACK_THRESHOLD });
  }
});

