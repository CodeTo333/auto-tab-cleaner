// Offscreen document (background.js's ensureClipboardDocument()) — reads
// the clipboard for page navigation's p/P. execCommand("paste") into a
// textarea is the one clipboard read that works here without a focused,
// user-activated page, given the extension's clipboardRead permission.
// Every other runtime message (content scripts talking to background.js)
// reaches this listener too, so anything else is ignored without a reply.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "vimscope:offscreen_read_clipboard") return false;
  const target = document.getElementById("paste-target");
  target.value = "";
  target.focus();
  document.execCommand("paste");
  sendResponse({ text: target.value });
  return false;
});
