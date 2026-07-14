const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";
const windowIdParam = params.get("windowId");
const displayType = params.get("displayType") || "overlay";

// Chrome disallows content-script injection into any chrome-extension://
// page, including the extension's own — neither the manifest's static
// content_scripts entry nor chrome.scripting.executeScript (background.js's
// toggleOverlay(), used by reopenPicker()) can reach this page the way they
// reach a real webpage. So blank.html embeds picker.js/overlay.js directly
// via <script> tags instead (same approach popup.html already uses) and
// opens the overlay itself here, rather than waiting for the usual
// vimscope:toggle runtime message that would never arrive.
async function boot() {
  let windowId = windowIdParam ? Number(windowIdParam) : undefined;
  if (windowId === undefined) {
    // No query params at all means this is a real New Tab Page (manifest's
    // chrome_url_overrides.newtab) rather than the empty-list fallback's
    // own chrome.tabs.create — Brave doesn't attach anything to the URL for
    // that case, so mode/displayType fall back to their tabs/overlay
    // defaults above and windowId needs an actual lookup instead.
    const win = await chrome.windows.getCurrent();
    windowId = win.id;
  }

  // Skipped for "popup" displayType: reopenPicker() (background.js, called
  // right after this tab is created by the empty-list fallback) opens a
  // genuinely separate OS popup window for that case, unrelated to
  // anything on this tab — self-toggling an overlay here too would just
  // show a redundant second picker. Real New Tab Page opens never carry
  // "popup" (there's no message to attach it to), so this always runs
  // there.
  if (displayType !== "popup") {
    // startInInsert: true — there's essentially never a reason to look at
    // this page's tab list before typing where to actually go. See
    // picker.js's createPicker()/initialLoad() for what this actually does.
    window.__vimscopeOverlay.toggle(mode, windowId, false, true);
  }
}

boot();
