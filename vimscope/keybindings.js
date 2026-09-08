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

for (const key of Object.keys(DEFAULTS)) {
  inputs[key].addEventListener("input", () => {
    const value = inputs[key].value.slice(0, 1);
    inputs[key].value = value;
    if (value) {
      chrome.storage.local.set({ [key]: value });
    }
  });
}
