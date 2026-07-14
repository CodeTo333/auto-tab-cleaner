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

// Counts leaf bookmarks (not folders) in a stripped tree node, recursively
// — matches how the picker's own bulk-open-confirm threshold counts a
// folder's size, so the number shown here means the same thing.
function countTreeBookmarks(node) {
  if (!node.children) return node.url ? 1 : 0;
  return node.children.reduce((sum, child) => sum + countTreeBookmarks(child), 0);
}

// Same favicon endpoint picker.js uses for its own bookmark rows. options.html
// is a privileged extension page (not a content script), so unlike picker.js
// this doesn't need a web_accessible_resources grant — chrome-extension://<id>/_favicon/...
// is same-origin here.
function faviconUrlFor(url) {
  return chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + encodeURIComponent(url) + "&size=16";
}

// Builds a favicon + clickable title/URL block for a single deleted
// bookmark (used both at the top level and nested inside expanded folder
// contents). Opens in a new tab so clicking never navigates the options
// page itself away.
function renderBookmarkEntry(title, url) {
  const wrap = document.createElement("div");
  wrap.className = "bm-entry";

  const favicon = document.createElement("img");
  favicon.className = "bm-favicon";
  favicon.src = faviconUrlFor(url);
  favicon.alt = "";
  favicon.addEventListener("error", () => {
    favicon.style.visibility = "hidden";
  });
  wrap.appendChild(favicon);

  const text = document.createElement("div");
  text.className = "bm-entry-text";

  const titleLine = document.createElement("div");
  titleLine.className = "bm-title-line";

  const link = document.createElement("a");
  link.className = "bm-link";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = title || url;
  titleLine.appendChild(link);
  text.appendChild(titleLine);

  const urlLine = document.createElement("div");
  urlLine.className = "bm-url";
  urlLine.textContent = url;
  text.appendChild(urlLine);

  wrap.appendChild(text);
  return wrap;
}

// Read-only recursive listing of a deleted folder's captured contents —
// what you get by clicking a deleted folder's row. Indented one level per
// nesting depth; each nested folder is itself just a label (not further
// collapsible — these lists are for confirming what would come back on
// restore, not for browsing at length).
function renderTreeContents(children, depth) {
  const container = document.createElement("div");
  container.className = "deleted-contents";
  container.style.paddingLeft = `${(depth + 1) * 16}px`;
  children.forEach((child) => {
    const item = document.createElement("div");
    item.className = "deleted-tree-item";
    if (child.children) {
      const folderLabel = document.createElement("div");
      folderLabel.textContent = `\u{1F4C1} ${child.title || "(untitled folder)"}`;
      item.appendChild(folderLabel);
      item.appendChild(renderTreeContents(child.children, depth + 1));
    } else if (child.url) {
      item.appendChild(renderBookmarkEntry(child.title, child.url));
    } else {
      const bookmarkLabel = document.createElement("div");
      bookmarkLabel.textContent = child.title || "(untitled)";
      item.appendChild(bookmarkLabel);
    }
    container.appendChild(item);
  });
  return container;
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
      const isFolder = !!entry.tree.children;
      const row = document.createElement("div");
      row.className = "deleted-row";

      const main = document.createElement("div");
      main.className = "deleted-row-main";

      const what = entry.title || entry.url || "(untitled)";
      const context = `${entry.parentTitle ? " — " + entry.parentTitle : ""} (${formatRelativeTime(entry.deletedAt)})`;

      if (isFolder) {
        // A folder's row is clickable to expand/collapse its captured
        // contents — a <button> rather than a <span> so it's keyboard-
        // operable too, styled back to look like plain text.
        const label = document.createElement("button");
        label.type = "button";
        label.className = "label label-folder";
        const count = countTreeBookmarks(entry.tree);
        const arrow = document.createElement("span");
        arrow.className = "deleted-arrow";
        arrow.textContent = "▸";
        label.appendChild(arrow);
        label.appendChild(
          document.createTextNode(` \u{1F4C1} ${what} (${count} bookmark${count === 1 ? "" : "s"})${context}`)
        );

        let expanded = false;
        let contentsEl = null;
        label.addEventListener("click", () => {
          expanded = !expanded;
          arrow.textContent = expanded ? "▾" : "▸";
          if (expanded) {
            contentsEl = renderTreeContents(entry.tree.children, 0);
            row.appendChild(contentsEl);
          } else if (contentsEl) {
            contentsEl.remove();
            contentsEl = null;
          }
        });
        main.appendChild(label);
      } else {
        const entryEl = renderBookmarkEntry(what, entry.url);
        const contextEl = document.createElement("span");
        contextEl.className = "bm-context";
        contextEl.textContent = context;
        entryEl.querySelector(".bm-title-line").appendChild(contextEl);
        main.appendChild(entryEl);
      }

      const restoreButton = document.createElement("button");
      restoreButton.className = "restore-btn";
      restoreButton.textContent = "Restore";
      restoreButton.addEventListener("click", () => restoreEntry(index));
      main.appendChild(restoreButton);

      row.appendChild(main);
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
