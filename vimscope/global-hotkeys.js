(function () {
  // Experimental (branch: vimscope-content-script-experiment): persistent,
  // always-on listener for bare, unmodified keys, Vimium-style. This is what
  // requires the manifest's content_scripts entry (matches <all_urls>) —
  // there's no user gesture to hang on-demand injection off of when the
  // whole point is "a bare keystroke does something, unprompted, on any
  // page." Deliberately NOT on main: broader upfront permission footprint,
  // a live listener in every tab regardless of whether Vimscope is ever
  // used there, and inherent collision risk with sites that bind these same
  // keys themselves (mitigated below only for the focus-in-a-text-field
  // case, same as Vimium's own convention — not a complete fix).
  //
  // Guarded against double-registration: this file is loaded both by the
  // static content_scripts entry (every page, from load) and, as a
  // backstop, by the on-demand executeScript path the real chrome.commands
  // hotkeys use (background.js's toggleOverlay) — for tabs where the
  // static injection didn't happen (a tab open before the extension was
  // reloaded, or a site like YouTube that navigates via its own in-app
  // routing without a real page load in between).
  if (window.__vimscopeGlobalHotkeysInstalled) return;
  window.__vimscopeGlobalHotkeysInstalled = true;

  const KEY_TABS = "vimscopeGlobalKeyTabs";
  const KEY_SEARCH = "vimscopeGlobalKeySearch";
  const KEY_BOOKMARKS = "vimscopeGlobalKeyBookmarks";
  // Bare-key alternative to the Ctrl+D hotkey (background.js's
  // bookmark-current-page command) — added since Ctrl+D is also Chrome's
  // own built-in bookmark shortcut, which chrome.commands isn't guaranteed
  // to be able to claim (reported live: it didn't, without first freeing
  // it up in Chrome's own shortcut settings). A bare key sidesteps that
  // entirely — it's this content script's own keydown listener, not a
  // browser-level shortcut, so there's nothing for Chrome to be holding
  // onto in the first place.
  const KEY_BOOKMARK_PAGE = "vimscopeGlobalKeyBookmarkPage";

  // Configurable via keybindings.html (linked from options.html). Filled in
  // with sane defaults immediately so the listener works correctly even
  // before the storage read below resolves; overwritten if the user's
  // customized them.
  let keyTabs = "o";
  let keySearch = "/";
  let keyBookmarks = "b";
  let keyBookmarkPage = "d";

  chrome.storage.local.get([KEY_TABS, KEY_SEARCH, KEY_BOOKMARKS, KEY_BOOKMARK_PAGE]).then((result) => {
    if (result[KEY_TABS]) keyTabs = result[KEY_TABS];
    if (result[KEY_SEARCH]) keySearch = result[KEY_SEARCH];
    if (result[KEY_BOOKMARKS]) keyBookmarks = result[KEY_BOOKMARKS];
    if (result[KEY_BOOKMARK_PAGE]) keyBookmarkPage = result[KEY_BOOKMARK_PAGE];
  });

  function isEditable(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function openVimscope(mode, startInSearch) {
    chrome.runtime.sendMessage({ type: "vimscope:global_open", mode, startInSearch });
  }

  // Capture phase, deliberately: many sites (YouTube, LeetCode, ChatGPT,
  // Brave's own search page, MS Paint Online's tool shortcuts, etc.) bind
  // their own "/" or "o" via a normal bubble-phase document listener,
  // registered by their own scripts before ours gets a chance to run
  // otherwise. If we only listened on the bubble phase too, theirs fires
  // first, moves focus into their own search box in reaction to the very
  // same keystroke, and by the time we check document.activeElement it
  // looks like the user was already typing somewhere — so we'd wrongly
  // defer. Capture phase runs before any bubble-phase listener gets the
  // event at all, so we see the TRUE pre-keystroke focus state, and
  // stopPropagation() (once we've decided to act) keeps the page's own
  // handler from running afterward and stealing focus anyway. Paired with
  // running this script at document_start (see manifest) so we're
  // registered before the page's own scripts typically get a chance to run.
  //
  // This does not change how legitimate typing behaves: isEditable() below
  // reflects focus as it was BEFORE this keystroke, so clicking into a real
  // text field and typing "/" or "o" normally is completely unaffected —
  // only the specific race where a page reacts to this same keystroke by
  // moving focus is what capture phase fixes.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (isEditable(document.activeElement)) return;
      if (window.__vimscopeOverlay && window.__vimscopeOverlay.isOpen && window.__vimscopeOverlay.isOpen()) return;

      if (event.key === keySearch) {
        event.preventDefault();
        event.stopPropagation();
        openVimscope("tabs", true);
      } else if (event.key === keyTabs) {
        event.preventDefault();
        event.stopPropagation();
        openVimscope("tabs", false);
      } else if (event.key === keyBookmarks) {
        event.preventDefault();
        event.stopPropagation();
        openVimscope("bookmarks", false);
      } else if (event.key === keyBookmarkPage) {
        event.preventDefault();
        event.stopPropagation();
        openVimscope("bookmark-page", false);
      }
    },
    true
  );
})();
