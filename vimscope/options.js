const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";
const RELATIVE_NUMBERS_KEY = "vimscopeRelativeNumbers";
const CURSOR_START_KEY = "vimscopeCursorStartOnActiveTab";
const UNDO_CAP_KEY = "vimscopeUndoCap";
const DEFAULT_UNDO_CAP = 1000;

const keepOpenCheckbox = document.getElementById("keep-open");
const relativeNumbersCheckbox = document.getElementById("relative-numbers");
const cursorStartCheckbox = document.getElementById("cursor-start-active");
const undoCapInput = document.getElementById("undo-cap");

chrome.storage.local.get([KEEP_OPEN_KEY, RELATIVE_NUMBERS_KEY, CURSOR_START_KEY, UNDO_CAP_KEY]).then((result) => {
  keepOpenCheckbox.checked = !!result[KEEP_OPEN_KEY];
  relativeNumbersCheckbox.checked = !!result[RELATIVE_NUMBERS_KEY];
  cursorStartCheckbox.checked = CURSOR_START_KEY in result ? !!result[CURSOR_START_KEY] : true;
  undoCapInput.value = Number.isFinite(result[UNDO_CAP_KEY]) ? result[UNDO_CAP_KEY] : DEFAULT_UNDO_CAP;
});

keepOpenCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [KEEP_OPEN_KEY]: keepOpenCheckbox.checked });
});

relativeNumbersCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [RELATIVE_NUMBERS_KEY]: relativeNumbersCheckbox.checked });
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
