const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";

const keepOpenCheckbox = document.getElementById("keep-open");

chrome.storage.local.get(KEEP_OPEN_KEY).then((result) => {
  keepOpenCheckbox.checked = !!result[KEEP_OPEN_KEY];
});

keepOpenCheckbox.addEventListener("change", () => {
  chrome.storage.local.set({ [KEEP_OPEN_KEY]: keepOpenCheckbox.checked });
});
