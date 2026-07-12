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
  await chrome.windows.create({
    url: chrome.runtime.getURL(`popup.html?mode=${mode}`),
    type: "popup",
    width: PICKER_WIDTH,
    height: PICKER_HEIGHT
  });
}
