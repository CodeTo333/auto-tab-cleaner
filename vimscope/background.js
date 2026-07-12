const PICKER_WIDTH = 760;
const PICKER_HEIGHT = 480;

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-tab-scope") {
    openPicker("tabs");
  } else if (command === "open-bookmark-scope") {
    openPicker("bookmarks");
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "vimscope:get_tabs") {
    chrome.tabs.query({ windowId: message.windowId }).then((tabs) => {
      sendResponse({ tabs: tabs.sort((a, b) => a.index - b.index).map(serializeTab) });
    });
    return true;
  }

  if (message?.type === "vimscope:activate_tab") {
    chrome.tabs
      .update(message.tabId, { active: true })
      .then(() => chrome.windows.update(message.windowId, { focused: true }))
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});

function serializeTab(tab) {
  return {
    id: tab.id,
    windowId: tab.windowId,
    index: tab.index,
    title: tab.title,
    url: tab.url,
    favIconUrl: tab.favIconUrl,
    active: tab.active,
    pinned: tab.pinned
  };
}

async function openPicker(mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const windowId = tab?.windowId;

  if (tab?.id) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["picker.js", "overlay.js"] });
      await chrome.tabs.sendMessage(tab.id, { type: "vimscope:toggle", mode, windowId });
      return;
    } catch (err) {
      // Restricted page (chrome://, Web Store, other extension pages, PDF viewer, etc.)
      // — content scripts can't be injected there. Fall back to a popup window below.
    }
  }

  await openPopupWindow(mode, windowId);
}

async function openPopupWindow(mode, windowId) {
  await chrome.windows.create({
    url: chrome.runtime.getURL(`popup.html?mode=${mode}&windowId=${windowId ?? ""}`),
    type: "popup",
    width: PICKER_WIDTH,
    height: PICKER_HEIGHT
  });
}
