// Recently deleted bookmarks (a safety net: kept vimscopeRecentlyDeletedDays
// days, 7 by default — options page)
// background.js writes entries here (see recordDeletion()/
// recordRecentlyDeleted()) whenever a bookmarks-mode :w commits a delete.
// This page only reads/restores/prunes them — recently-deleted.html is a
// privileged extension page like options.html, so it can call
// chrome.bookmarks.* directly with no need to relay through background.js.
//
// Split out of options.js into its own page/file so a long list here (a
// week's worth of deletes) can't push the rest of the settings page's
// controls down out of view — see options.html's own link to this page.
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

// Same favicon endpoint picker.js uses for its own bookmark rows. This page
// is a privileged extension page (not a content script), so unlike
// picker.js it doesn't need a web_accessible_resources grant —
// chrome-extension://<id>/_favicon/... is same-origin here.
// Size: the options page's "Saved icon size" (vimscopeFaviconSize), 32 by
// default — read once below before the list renders.
let faviconSize = 32;
function faviconUrlFor(url) {
  return chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + encodeURIComponent(url) + "&size=" + faviconSize;
}

// Builds a favicon + clickable title/URL block for a single deleted
// bookmark (used both at the top level and nested inside expanded folder
// contents). Opens in a new tab so clicking never navigates this page away.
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

let retentionDays = 7;
chrome.storage.local.get("vimscopeRecentlyDeletedDays").then((r) => {
  const d = r.vimscopeRecentlyDeletedDays;
  if (Number.isInteger(d) && d >= 1 && d <= 365) retentionDays = d;
  const note = document.getElementById("retention-days-text");
  if (note) note.textContent = `${retentionDays} day${retentionDays === 1 ? "" : "s"}`;
});

function renderRecentlyDeleted(entries) {
  recentlyDeletedListEl.innerHTML = "";
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "deleted-empty";
    empty.textContent = `Nothing deleted in the last ${retentionDays} day${retentionDays === 1 ? "" : "s"}.`;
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

      const buttons = document.createElement("div");
      buttons.className = "row-buttons";
      const restoreButton = document.createElement("button");
      restoreButton.className = "restore-btn";
      restoreButton.textContent = "Restore";
      restoreButton.addEventListener("click", () => restoreEntry(index));
      const deleteButton = document.createElement("button");
      deleteButton.className = "delete-btn danger";
      deleteButton.textContent = "Delete forever";
      deleteButton.addEventListener("click", () =>
        confirmPermanentDelete(isFolder ? `The folder "${what}" and everything in it` : `"${what}"`, entry, index)
      );
      buttons.append(restoreButton, deleteButton);
      main.appendChild(buttons);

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

// "Delete forever": the bookmark itself is already gone from the browser —
// this drops the safety-net copy too, after a confirmation dialog (Cancel,
// Escape or a click outside backs out). The entry is matched again by its
// deletion time and title at confirm time, in case the list changed while
// the dialog was open (another tab's delete, the retention prune).
const deleteDialog = document.getElementById("delete-dialog");
const deleteDialogWhat = document.getElementById("delete-dialog-what");
let pendingPermanentDelete = null;

function confirmPermanentDelete(description, entry, index) {
  pendingPermanentDelete = { entry, index };
  deleteDialogWhat.textContent = description;
  deleteDialog.showModal();
  document.getElementById("delete-dialog-cancel").focus();
}

async function permanentlyDelete({ entry, index }) {
  const result = await chrome.storage.local.get(RECENTLY_DELETED_KEY);
  const list = result[RECENTLY_DELETED_KEY] || [];
  const same = (e) => e && e.deletedAt === entry.deletedAt && e.title === entry.title && e.url === entry.url;
  const at = same(list[index]) ? index : list.findIndex(same);
  if (at < 0) return;
  list.splice(at, 1);
  await chrome.storage.local.set({ [RECENTLY_DELETED_KEY]: list });
}

document.getElementById("delete-dialog-cancel").addEventListener("click", () => deleteDialog.close());
document.getElementById("delete-dialog-confirm").addEventListener("click", () => {
  const pending = pendingPermanentDelete;
  deleteDialog.close();
  if (pending) permanentlyDelete(pending);
});
deleteDialog.addEventListener("close", () => {
  pendingPermanentDelete = null;
});
// A click on the backdrop lands on the <dialog> itself, but so does one on
// its padding — only a click outside its box counts.
deleteDialog.addEventListener("click", (event) => {
  if (event.target !== deleteDialog) return;
  const r = deleteDialog.getBoundingClientRect();
  const inside = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
  if (!inside) deleteDialog.close();
});

function loadRecentlyDeleted() {
  chrome.storage.local.get([RECENTLY_DELETED_KEY, "vimscopeFaviconSize"]).then((result) => {
    if (String(result.vimscopeFaviconSize) === "16") faviconSize = 16;
    renderRecentlyDeleted(result[RECENTLY_DELETED_KEY] || []);
  });
}

// Keeps this page's list in sync if a deletion (from the picker, in
// another tab) or a restore happens while this page is already open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[RECENTLY_DELETED_KEY]) {
    renderRecentlyDeleted(changes[RECENTLY_DELETED_KEY].newValue || []);
  }
});

loadRecentlyDeleted();
