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

const keepOpenCheckbox = document.getElementById("keep-open");
const relativeNumbersCheckbox = document.getElementById("relative-numbers");
const relativeNumberColorInput = document.getElementById("relative-number-color");
const selectionColorInput = document.getElementById("selection-color");
const cursorStartCheckbox = document.getElementById("cursor-start-active");
const undoCapInput = document.getElementById("undo-cap");
const previewMaxItemsInput = document.getElementById("preview-max-items");
const bulkOpenConfirmThresholdInput = document.getElementById("bulk-open-confirm-threshold");

chrome.storage.local
  .get([
    KEEP_OPEN_KEY,
    RELATIVE_NUMBERS_KEY,
    RELATIVE_NUMBER_COLOR_KEY,
    SELECTION_COLOR_KEY,
    CURSOR_START_KEY,
    UNDO_CAP_KEY,
    PREVIEW_MAX_ITEMS_KEY,
    BULK_OPEN_CONFIRM_THRESHOLD_KEY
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

// --- Recently deleted bookmarks (7-day safety net) ---
// background.js writes entries here (see recordDeletion()/
// recordRecentlyDeleted()) whenever a bookmarks-mode :w commits a delete.
// This page only reads/restores/prunes them — options.html is a
// privileged extension page like this one, so it can call
// chrome.bookmarks.* directly with no need to relay through background.js.
const RECENTLY_DELETED_KEY = "vimscopeRecentlyDeleted";
const recentlyDeletedListEl = document.getElementById("recently-deleted-list");

function formatRelativeTime(ts) {
  const diffMin = Math.round((Date.now() - ts) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

function renderRecentlyDeleted(entries) {
  recentlyDeletedListEl.innerHTML = "";
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "deleted-empty";
    empty.textContent = "Nothing deleted in the last 7 days.";
    recentlyDeletedListEl.appendChild(empty);
    return;
  }
  // Newest first, but restoreEntry() needs the real index into the stored
  // (chronological) array, not the display position.
  entries
    .map((entry, index) => ({ entry, index }))
    .reverse()
    .forEach(({ entry, index }) => {
      const row = document.createElement("div");
      row.className = "deleted-row";

      const label = document.createElement("span");
      label.className = "label";
      const what = entry.title || entry.url || "(untitled)";
      label.textContent = `${what}${entry.parentTitle ? " — " + entry.parentTitle : ""} (${formatRelativeTime(
        entry.deletedAt
      )})`;
      row.appendChild(label);

      const button = document.createElement("button");
      button.textContent = "Restore";
      button.addEventListener("click", () => restoreEntry(index));
      row.appendChild(button);

      recentlyDeletedListEl.appendChild(row);
    });
}

async function createBookmarkRecursive(node, parentId) {
  const created = await chrome.bookmarks.create({ parentId, title: node.title, url: node.url });
  if (node.children) {
    for (const child of node.children) await createBookmarkRecursive(child, created.id);
  }
  return created;
}

async function resolveRestoreParent(entry) {
  if (entry.parentId) {
    try {
      await chrome.bookmarks.get(entry.parentId);
      return entry.parentId;
    } catch (err) {
      // Original parent folder is itself gone — fall through to a default.
    }
  }
  const tree = await chrome.bookmarks.getTree();
  const roots = tree[0]?.children || [];
  const other = roots.find((r) => /other/i.test(r.title || ""));
  return (other || roots[0] || tree[0])?.id;
}

async function restoreEntry(index) {
  const result = await chrome.storage.local.get(RECENTLY_DELETED_KEY);
  const list = result[RECENTLY_DELETED_KEY] || [];
  const entry = list[index];
  if (!entry) return;

  const parentId = await resolveRestoreParent(entry);
  await createBookmarkRecursive(entry.tree, parentId);

  list.splice(index, 1);
  await chrome.storage.local.set({ [RECENTLY_DELETED_KEY]: list });
}

function loadRecentlyDeleted() {
  chrome.storage.local.get(RECENTLY_DELETED_KEY).then((result) => {
    renderRecentlyDeleted(result[RECENTLY_DELETED_KEY] || []);
  });
}

// Keeps this page's list in sync if a deletion (from the picker, in
// another tab) or a restore happens while options.html is already open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[RECENTLY_DELETED_KEY]) {
    renderRecentlyDeleted(changes[RECENTLY_DELETED_KEY].newValue || []);
  }
});

loadRecentlyDeleted();
