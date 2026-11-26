const NTP_ENABLED_KEY = "vimscopeNtpOverrideEnabled";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";
const windowIdParam = params.get("windowId");
const displayType = params.get("displayType") || "overlay";
const isRealNtpOpen = windowIdParam == null;
// ?insert=0 opens the picker without its "go to" bar — tabs mode exactly
// as o on a page opens it. Used by launcher shortcuts, e.g.
// blank.html?mode=tabs&insert=0 (tabs mode) or ?mode=bookmarks.
const startInInsert = params.get("insert") !== "0";
// ?search=1: tabs mode's fuzzy search (the new-tab-in-search key).
const startInSearch = params.get("search") === "1";
// A bookmarks-mode folder link (picker.js makeLinkUrl) clicked from
// Brave's own bookmarks bar or menu: bookmarks mode opens at the linked
// folder (by id, else by its path of titles). picker.js reads this once.
if (params.has("vimscope-link")) {
  let path = [];
  try {
    path = JSON.parse(params.get("path") || "[]");
  } catch {}
  window.__vimscopeLinkTarget = { id: params.get("vimscope-link") || "", path: Array.isArray(path) ? path.map(String) : [] };
}

// Chrome disallows content-script injection into any chrome-extension://
// page, including the extension's own — neither the manifest's static
// content_scripts entry nor chrome.scripting.executeScript (background.js's
// toggleOverlay(), used by reopenPicker()) can reach this page the way they
// reach a real webpage. So blank.html embeds picker.js/overlay.js directly
// via <script> tags instead (same approach popup.html already uses) and
// opens the overlay itself here, rather than waiting for the usual
// vimscope:toggle runtime message that would never arrive.
async function boot() {
  // vimscopeNtpOverrideEnabled (options page, default on) only gates the
  // real-New-Tab-Page path — chrome_url_overrides.newtab in manifest.json
  // is a static key Chrome reads once at load time, so there's no runtime
  // way to actually stop new tabs from landing on blank.html at all; this
  // setting only controls whether that landing auto-opens the picker or
  // leaves the page genuinely blank instead. It deliberately does NOT gate
  // the empty-list fallback (isRealNtpOpen false there, since background.js
  // always passes windowId explicitly) — that recovery path always opens
  // the picker regardless of this setting, since it's a distinct feature
  // from "replace my new tab page."
  if (isRealNtpOpen) {
    const result = await chrome.storage.local.get(NTP_ENABLED_KEY);
    const enabled = NTP_ENABLED_KEY in result ? !!result[NTP_ENABLED_KEY] : true;
    if (!enabled) return;
  }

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
    window.__vimscopeOverlay.toggle(mode, windowId, startInSearch, startInInsert);

    // Brave focuses its own address bar by default when a fresh tab opens
    // (most noticeable on a real Ctrl+T, via chrome_url_overrides.newtab —
    // but harmless to do unconditionally either way), and that can win the
    // focus race against the line above: createPicker()'s initialLoad()
    // only actually calls searchInputEl.focus() once the async
    // vimscope:get_tabs round-trip resolves, which is enough of a delay for
    // the address bar to already have it by then. Re-asserting focus a few
    // times over the following moment reliably wins that race without
    // fighting the user if they deliberately click elsewhere afterward —
    // this is a bounded burst, not an ongoing blur listener.
    for (const delay of [0, 50, 150, 300, 600]) {
      setTimeout(() => window.__vimscopeOverlay.focus(), delay);
    }
  }
}

boot();
