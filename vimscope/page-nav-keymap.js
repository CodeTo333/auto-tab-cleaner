(function () {
  // Vimium-style page navigation (page-nav.js) — the action list, default
  // bindings and storage keys, shared by the content script and
  // keybindings.html's "Page navigation" section. Loaded both as a content
  // script (manifest + background.js's executeScript backstop, so it can
  // run twice in one tab — hence the guard) and as a plain <script> there.
  if (globalThis.VimscopePageNavKeymap) return;

  // Default on. options.html and keybindings.html both show a checkbox for
  // this same key.
  const ENABLED_KEY = "vimscopePageNavEnabled";
  // { actionName: binding } — only actions the user has changed are
  // stored; anything absent falls back to ACTIONS' default. An empty string
  // means "deliberately unbound".
  const KEYMAP_KEY = "vimscopePageNavKeymap";
  const SCROLL_STEP_KEY = "vimscopePageNavScrollStep";
  const DEFAULT_SCROLL_STEP = 60;
  const SMOOTH_SCROLL_KEY = "vimscopePageNavSmoothScroll";
  const HINT_CHARS_KEY = "vimscopePageNavHintChars";
  const DEFAULT_HINT_CHARS = "sadfjklewcmpgh";

  // Same order keybindings.html lists them in. Defaults are Vimium's own.
  // A binding is a space-separated sequence of keys, each in the same
  // format global-hotkeys.js's bindings use — a bare character ("j", "G")
  // or "Mod+KEY" ("Ctrl+E") — so "g g" is gg and "z H" is zH.
  const ACTIONS = [
    { group: "Scrolling", name: "scrollDown", label: "Scroll down", key: "j" },
    { group: "Scrolling", name: "scrollUp", label: "Scroll up", key: "k" },
    { group: "Scrolling", name: "scrollLeft", label: "Scroll left", key: "h" },
    { group: "Scrolling", name: "scrollRight", label: "Scroll right", key: "l" },
    { group: "Scrolling", name: "scrollHalfDown", label: "Scroll half a page down", key: "d" },
    { group: "Scrolling", name: "scrollHalfUp", label: "Scroll half a page up", key: "u" },
    { group: "Scrolling", name: "scrollToTop", label: "Scroll to top", key: "g g" },
    { group: "Scrolling", name: "scrollToBottom", label: "Scroll to bottom", key: "G" },
    { group: "Scrolling", name: "scrollFarLeft", label: "Scroll all the way left", key: "z H" },
    { group: "Scrolling", name: "scrollFarRight", label: "Scroll all the way right", key: "z L" },
    { group: "Links", name: "linkHints", label: "Follow a link (hints)", key: "f" },
    { group: "Links", name: "linkHintsNewTab", label: "Open a link in a new background tab (hints)", key: "F" },
    { group: "Links", name: "copyLinkUrl", label: "Copy a link's URL (hints)", key: "y f" },
    { group: "Links", name: "prevPage", label: "Follow the page's \"previous\" link", key: "[ [" },
    { group: "Links", name: "nextPage", label: "Follow the page's \"next\" link", key: "] ]" },
    { group: "History & URL", name: "goBack", label: "Go back in history", key: "H" },
    { group: "History & URL", name: "goForward", label: "Go forward in history", key: "L" },
    { group: "History & URL", name: "reload", label: "Reload the page", key: "r" },
    { group: "History & URL", name: "copyUrl", label: "Copy the page's URL", key: "y y" },
    { group: "History & URL", name: "goUp", label: "Go up one level in the URL", key: "g u" },
    { group: "History & URL", name: "goToRoot", label: "Go to the site's root", key: "g U" },
    { group: "Inputs & modes", name: "focusInput", label: "Focus the first text input", key: "g i" },
    { group: "Inputs & modes", name: "insertMode", label: "Insert mode (pass every key to the page until Escape)", key: "i" }
  ];

  function defaultKeymap() {
    return Object.fromEntries(ACTIONS.map((a) => [a.name, a.key]));
  }

  // Stored overrides layered over the defaults.
  function resolveKeymap(stored) {
    return { ...defaultKeymap(), ...(stored || {}) };
  }

  // One keydown → one token, the same "Ctrl+Alt+Shift+Meta+KEY" convention
  // keybindings.js's formatBinding() records. A bare key keeps its exact
  // case (Shift+g is "G", not "Shift+G"); with a modifier the key is
  // uppercased. Space is spelled out so it survives the space-separated
  // sequence format.
  function tokenFromEvent(event) {
    const parts = [];
    if (event.ctrlKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey && (parts.length || event.metaKey)) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");
    const key = event.key === " " ? "Space" : event.key;
    parts.push(parts.length ? key.toUpperCase() : key);
    return parts.join("+");
  }

  function splitBinding(binding) {
    return (binding || "").split(" ").filter(Boolean);
  }

  globalThis.VimscopePageNavKeymap = {
    ENABLED_KEY,
    KEYMAP_KEY,
    SCROLL_STEP_KEY,
    DEFAULT_SCROLL_STEP,
    SMOOTH_SCROLL_KEY,
    HINT_CHARS_KEY,
    DEFAULT_HINT_CHARS,
    ACTIONS,
    defaultKeymap,
    resolveKeymap,
    tokenFromEvent,
    splitBinding
  };
})();
