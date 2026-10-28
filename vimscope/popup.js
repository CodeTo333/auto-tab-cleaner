const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";
const windowIdParam = params.get("windowId");
const windowId = windowIdParam ? Number(windowIdParam) : undefined;
const startInSearch = params.get("startInSearch") === "1";
const startInInsert = params.get("startInInsert") === "1";
// Ctrl+D's bookmark-page flow (background.js's openPopupWindow) — only
// present when mode is "bookmark-page"; undefined otherwise, same as the
// overlay's own equivalent when bookmarkPage was never set.
const bookmarkUrl = params.get("bookmarkUrl");
const bookmarkPage = bookmarkUrl ? { title: params.get("bookmarkTitle") || "", url: bookmarkUrl } : undefined;

const container = document.getElementById("root");

// Rebuilt in place by onOpenMode (tabs mode's B, in its "folderPicker"
// setting → bookmarks folder picker), the same swap overlay.js's own
// open() does.
let picker = null;
function openPicker(pickerMode, opts) {
  picker?.destroy();
  picker = window.VimscopePicker.createPicker({
    container,
    mode: pickerMode,
    windowId,
    onRequestClose: () => window.close(),
    displayType: "popup",
    startInSearch: opts.startInSearch,
    startInInsert: opts.startInInsert,
    bookmarkPage: opts.bookmarkPage,
    onOpenMode: (nextMode, nextOpts) => openPicker(nextMode, nextOpts)
  });
  picker.focus();
}

openPicker(mode, { startInSearch, startInInsert, bookmarkPage });
