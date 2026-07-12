(function () {
  // Experimental (branch: vimscope-content-script-experiment): persistent,
  // always-on listener for bare "/" and "o", Vimium-style. This is what
  // requires the manifest's content_scripts entry (matches <all_urls>) —
  // there's no user gesture to hang on-demand injection off of when the
  // whole point is "a bare keystroke does something, unprompted, on any
  // page." Deliberately NOT on main: broader upfront permission footprint,
  // a live listener in every tab regardless of whether Vimscope is ever
  // used there, and inherent collision risk with sites that bind these same
  // keys themselves (mitigated below only for the focus-in-a-text-field
  // case, same as Vimium's own convention — not a complete fix).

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

  // Deliberately NOT a capture-phase listener: the picker's own keydown
  // handler is attached directly to its (focused) container and already
  // calls stopPropagation() for every key. Bubble-phase ordering means that
  // handler fires first and stops the event before it ever reaches this
  // document-level listener whenever the picker itself has focus — e.g.
  // typing a literal "/" as part of a ?regex pattern in the picker's own
  // search box is unaffected. The isOpen() check below is a redundant,
  // cheap belt-and-suspenders on top of that, not the only thing preventing
  // a collision.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (isEditable(document.activeElement)) return;
    if (window.__vimscopeOverlay && window.__vimscopeOverlay.isOpen && window.__vimscopeOverlay.isOpen()) return;

    if (event.key === "/") {
      event.preventDefault();
      openVimscope("tabs", true);
    } else if (event.key === "o") {
      event.preventDefault();
      openVimscope("tabs", false);
    }
  });
})();
