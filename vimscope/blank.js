const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";
const windowIdParam = params.get("windowId");
const windowId = windowIdParam ? Number(windowIdParam) : undefined;
const displayType = params.get("displayType") || "overlay";

// Chrome disallows content-script injection into any chrome-extension://
// page, including the extension's own — neither the manifest's static
// content_scripts entry nor chrome.scripting.executeScript (background.js's
// toggleOverlay(), used by reopenPicker()) can reach this page the way they
// reach a real webpage. So blank.html embeds picker.js/overlay.js directly
// via <script> tags instead (same approach popup.html already uses) and
// opens the overlay itself here, rather than waiting for the usual
// vimscope:toggle runtime message that would never arrive.
//
// Skipped for "popup" displayType: reopenPicker() (background.js, called
// right after this tab is created) opens a genuinely separate OS popup
// window for that case, unrelated to anything on this tab — self-toggling
// an overlay here too would just show a redundant second picker.
if (displayType !== "popup") {
  // startInInsert: true — landing here means there was nothing left to
  // Enter/l onto, so the user almost always wants to type a URL straight
  // away rather than look at a single-row list first. See picker.js's
  // createPicker()/initialLoad() for what this actually does.
  window.__vimscopeOverlay.toggle(mode, windowId, false, true);
}
