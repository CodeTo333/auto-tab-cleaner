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
