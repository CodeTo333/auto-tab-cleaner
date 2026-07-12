const PICKER_WIDTH = 760;
const PICKER_HEIGHT = 480;

const UNDO_KEY = "vimscopeUndoStack";
const REDO_KEY = "vimscopeRedoStack";

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-tab-scope") {
    openPicker("tabs");
  } else if (command === "open-bookmark-scope") {
    openPicker("bookmarks");
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message).then(sendResponse);
  return true;
});

async function handleMessage(message) {
  switch (message?.type) {
    case "vimscope:get_tabs": {
      const tabs = await chrome.tabs.query({ windowId: message.windowId });
      return { tabs: tabs.sort((a, b) => a.index - b.index).map(serializeTab) };
    }

    case "vimscope:activate_tab": {
      await chrome.tabs.update(message.tabId, { active: true });
      await chrome.windows.update(message.windowId, { focused: true });
      return { ok: true };
    }

    case "vimscope:close_tab": {
      const tab = await chrome.tabs.get(message.tabId);
      await chrome.tabs.remove(message.tabId);
      await recordAction({
        type: "materialize_tab",
        tab: { url: tab.url, index: tab.index, pinned: tab.pinned, windowId: tab.windowId }
      });
      return { ok: true };
    }

    case "vimscope:create_tab": {
      const createOptions = { windowId: message.windowId, index: message.index, active: false };
      if (message.url) createOptions.url = message.url;
      const newTab = await chrome.tabs.create(createOptions);
      await recordAction({
        type: "remove_tab_by_id",
        tabId: newTab.id,
        tab: { url: newTab.url, index: newTab.index, pinned: newTab.pinned, windowId: newTab.windowId }
      });
      return { ok: true, tab: serializeTab(newTab) };
    }

    case "vimscope:move_tab": {
      const tab = await chrome.tabs.get(message.tabId);
      const fromIndex = tab.index;
      await chrome.tabs.move(message.tabId, { index: message.toIndex });
      await recordAction({
        type: "move_tab",
        tabId: message.tabId,
        fromIndex,
        toIndex: message.toIndex
      });
      return { ok: true };
    }

    case "vimscope:undo":
      return { ok: await performUndo() };

    case "vimscope:redo":
      return { ok: await performRedo() };

    default:
      return undefined;
  }
}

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

async function getStack(key) {
  const result = await chrome.storage.session.get(key);
  return result[key] || [];
}

async function setStack(key, stack) {
  await chrome.storage.session.set({ [key]: stack });
}

async function recordAction(entry) {
  const undoStack = await getStack(UNDO_KEY);
  undoStack.push(entry);
  await setStack(UNDO_KEY, undoStack);
  await setStack(REDO_KEY, []);
}

// Each entry type's apply function performs the mutation and returns the
// companion entry to push onto the *other* stack, so undo/redo can keep
// oscillating indefinitely without needing separate forward/inverse code paths.
async function applyEntry(entry, direction) {
  switch (entry.type) {
    case "materialize_tab": {
      const newTab = await chrome.tabs.create({
        windowId: entry.tab.windowId,
        index: entry.tab.index,
        url: entry.tab.url,
        pinned: entry.tab.pinned,
        active: false
      });
      return { type: "remove_tab_by_id", tabId: newTab.id, tab: entry.tab };
    }

    case "remove_tab_by_id": {
      await chrome.tabs.remove(entry.tabId);
      return { type: "materialize_tab", tab: entry.tab };
    }

    case "move_tab": {
      const targetIndex = direction === "undo" ? entry.fromIndex : entry.toIndex;
      await chrome.tabs.move(entry.tabId, { index: targetIndex });
      return entry;
    }

    default:
      return null;
  }
}

async function performUndo() {
  const undoStack = await getStack(UNDO_KEY);
  const entry = undoStack.pop();
  if (!entry) return false;
  await setStack(UNDO_KEY, undoStack);

  const companion = await applyEntry(entry, "undo");
  if (companion) {
    const redoStack = await getStack(REDO_KEY);
    redoStack.push(companion);
    await setStack(REDO_KEY, redoStack);
  }
  return true;
}

async function performRedo() {
  const redoStack = await getStack(REDO_KEY);
  const entry = redoStack.pop();
  if (!entry) return false;
  await setStack(REDO_KEY, redoStack);

  const companion = await applyEntry(entry, "redo");
  if (companion) {
    const undoStack = await getStack(UNDO_KEY);
    undoStack.push(companion);
    await setStack(UNDO_KEY, undoStack);
  }
  return true;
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
