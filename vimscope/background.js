const PICKER_WIDTH = 760;
const PICKER_HEIGHT = 480;

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-tab-scope") {
    openPicker("tabs");
  } else if (command === "open-bookmark-scope") {
    openPicker("bookmarks");
  }
});

async function openPicker(mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (tab?.id) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["overlay.js"] });
      await chrome.tabs.sendMessage(tab.id, { type: "vimscope:toggle", mode });
      return;
    } catch (err) {
      // Restricted page (chrome://, Web Store, other extension pages, PDF viewer, etc.)
      // — content scripts can't be injected there. Fall back to a popup window below.
    }
  }

  await openPopupWindow(mode);
}

async function openPopupWindow(mode) {
  await chrome.windows.create({
    url: chrome.runtime.getURL(`popup.html?mode=${mode}`),
    type: "popup",
    width: PICKER_WIDTH,
    height: PICKER_HEIGHT
  });
}
