// Ctrl+[ is Esc, everywhere in Vimscope (as in Vim and a terminal): every
// menu, search bar, mode and box that Esc leaves, Ctrl+[ leaves too.
//
// Loaded before any other Vimscope script (first in the manifest's content
// scripts, and first on Vimscope's own pages), it catches the key at the
// very start (window, capture) and makes the event read as Esc to every
// Vimscope listener after it: key "Escape", code "Escape", keyCode 27,
// Ctrl off. Content scripts have their own view of an event, so the page
// itself still sees a plain Ctrl+[; on Vimscope's own pages it's
// Vimscope's either way. Still trusted (it's the same event), so the
// handlers that only take a real key press take this one too.
(() => {
  if (globalThis.__vimscopeCtrlBracket) return;
  globalThis.__vimscopeCtrlBracket = true;
  // Only real key presses work Vimscope. A web page can make key events of
  // its own (dispatchEvent: isTrusted false) to press Vimscope's keys for
  // you — close tabs, delete bookmarks — so every key listener of
  // Vimscope's asks isReal() first and ignores the rest. Vimscope's own
  // made-up presses (overlay.js replaying keys typed while the picker was
  // opening) are marked with ownKey() and count as real. The WeakSet is
  // in the content scripts' own world, where a page can't reach it.
  const own = new WeakSet();
  globalThis.VimscopeKeys = Object.freeze({
    ownKey: (event) => (own.add(event), event),
    isReal: (event) => !!event && (event.isTrusted === true || own.has(event))
  });
  const asEscape = (event) => {
    if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "[" && event.code !== "BracketLeft") return;
    const define = (name, value) => {
      try {
        Object.defineProperty(event, name, { value, configurable: true });
      } catch {}
    };
    define("key", "Escape");
    define("code", "Escape");
    define("keyCode", 27);
    define("which", 27);
    define("ctrlKey", false);
    const getModifierState = event.getModifierState.bind(event);
    define("getModifierState", (k) => (k === "Control" ? false : getModifierState(k)));
  };
  for (const type of ["keydown", "keyup", "keypress"]) window.addEventListener(type, asEscape, true);
})();
