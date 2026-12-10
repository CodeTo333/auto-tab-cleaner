(function () {
  if (window.__vimscopeOverlay) {
    return;
  }

  function build() {
    const host = document.createElement("div");
    host.id = "vimscope-overlay-host";
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    host.style.display = "none";
    // In the browser's top layer while open (a manual popover), where no
    // z-index can reach: YouTube's player puts parts of itself there (and
    // fullscreen is there), and they drew over the picker. The top layer
    // stacks in the order things were shown, so it's raised again when the
    // page goes fullscreen. Inline styles above beat the popover's own
    // (border, padding, background, sizing). Without popover support it's
    // the z-index alone, as before.
    const canPopover = typeof host.showPopover === "function";
    if (canPopover) host.setAttribute("popover", "manual");

    const shadow = host.attachShadow({ mode: "open" });
    window.VimscopePicker.setHTML(
      shadow,
      `
      <style>
        :host { all: initial; }
        .backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.45);
          display: flex;
          align-items: center;
          justify-content: center;
          font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
          /* Not font-size — .card sets its own (see there); nothing here
             is real content, just the dimmed backdrop .card floats over. */
        }
        .card {
          /* Percentage-of-viewport by default (options page: "Picker
             width/height"), not a fixed pixel box — a fixed box visibly
             grows relative to the page the more you zoom in, since zooming
             shrinks the viewport in CSS px while a fixed px size stays put.
             min/max-* below are just a sanity clamp so an extreme setting
             (or a tiny/huge viewport) can't collapse or blow out the UI.
             Deliberately plain vw/vh, NOT wrapped in the zoom-correction
             calc() font-size uses below — confirmed live (2026-09-02) that
             a bare, unclamped vw/vh value already renders at a constant
             physical size regardless of zoom on its own (matching the
             usual CSS viewport-unit theory after all); wrapping it in the
             same 1/zoomFactor correction on top double-corrected it,
             visibly changing size on every zoom step instead of holding
             steady. Font-size needs the correction because its clamp()
             saturates against fixed-px min/max bounds, which are NOT
             viewport-relative and so aren't zoom-invariant on their own —
             a difference specific to using clamp() with px bounds, not a
             general property of vw/vh. See setUpFontSizing()'s own
             comment in picker.js for the full history. */
          width: var(--vimscope-picker-width, 50vw);
          min-width: 420px;
          max-width: 98vw;
          height: var(--vimscope-picker-height, 55vh);
          min-height: 280px;
          max-height: 95vh;
          /* Unlike width/height above, --vimscope-font-size already has
             zoom correction (and everything else — min/max/constant/the
             "old fixed font size" toggle) baked directly into the string
             picker.js's computeFontSizeValue()/setUpFontSizing() compute
             and set here, so this is just a plain var() with no extra
             calc() needed on this end. Every other font-size in this file
             is expressed in em relative to this one so they all scale (or
             stay put) together. */
          font-size: var(--vimscope-font-size, 14px);
          background: #1e1e2e;
          color: #cdd6f4;
          border-radius: 8px;
          box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
          padding: 12px;
          box-sizing: border-box;
          outline: none;
          display: flex;
          flex-direction: column;
          gap: 8px;
          /* Positioning context for .search-bar (see below) — lets it
             overlay the top of the list instead of pushing .list down when
             it appears, which would otherwise shift which rows are in view
             without the scroll position itself changing (the exact bug
             bookmarks-mode's own command bar had, fixed the same way). */
          position: relative;
        }
        .status {
          flex: 0 0 auto;
          opacity: 0.7;
          font-size: 0.857em;
          /* Truncate instead of wrap — a longer status line (e.g. a yank
             buffer label appearing) must never grow this element's height,
             since that would shrink .bm-list's available space and shift
             which rows are in view without the scroll position itself
             actually changing. */
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        /* /, ?, and (now) i/I/a/A/0/$'s shared text-input bar — a child of
           .card positioned to overlay the top of .list rather than a
           normal-flow sibling pushing it down. Used to be flex: 0 0 auto;
           see .card's own comment for why that changed. */
        .search-bar {
          position: absolute;
          /* .card's own padding, not 0 — an absolutely positioned child's
             offsets are relative to the containing block's padding EDGE
             (i.e. flush against .card's border), not its padding AREA, so
             this has to repeat the 12px inset to actually line up with
             .status/.list, which stay in normal flow and get it for free. */
          top: 12px;
          left: 12px;
          right: 12px;
          z-index: 10;
          align-items: center;
          gap: 6px;
          padding: 4px 6px;
          border-radius: 4px;
          background: #313244;
        }
        .search-prefix {
          opacity: 0.6;
          flex: 0 0 auto;
        }
        .search-input {
          flex: 1 1 auto;
          background: transparent;
          border: none;
          outline: none;
          color: inherit;
          font: inherit;
        }
        /* fzf-style suggestion preview (Ctrl-p, §4 step 11) — a child of
           .search-bar (itself already position: absolute) rather than
           .card directly, so "below the bar" is just top: 100% of its own
           parent box instead of a hand-computed pixel offset that would
           have to track .search-bar's height. */
        .suggestions-panel {
          position: absolute;
          top: 100%;
          left: 0;
          right: 0;
          margin-top: 4px;
          background: #1e1e2e;
          border: 1px solid #45475a;
          border-radius: 4px;
          max-height: 220px;
          overflow-y: auto;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
        }
        .suggestions-panel .row {
          cursor: pointer;
        }
        .list {
          flex: 1 1 auto;
          overflow-y: auto;
        }
        /* : command input — a sibling of .status/.bm-layout (not nested
           inside .bm-layout), overlaying the status line exactly like
           tabs mode's own .search-bar does (same class, no positioning
           override needed) instead of covering the list's first row. */
        .bm-layout {
          flex: 1 1 auto;
          display: flex;
          gap: 8px;
          overflow: hidden;
        }
        .bm-list {
          flex: 1 1 50%;
          overflow-y: auto;
        }
        /* Stand-ins for the off-window rows in a virtualized (large-folder)
           render — height set inline per render, keeping scroll position
           and scrollbar proportion accurate without those rows actually
           existing as DOM. flex-shrink: 0 is defensive only; .bm-list
           itself isn't a flex container, so this has no effect today. */
        .bm-list-spacer {
          flex-shrink: 0;
        }
        /* Right-hand preview pane — a folder row shows its own children
           one level down; a bookmark row shows its url (see
           renderFolderPreview()). */
        .bm-preview {
          flex: 1 1 50%;
          overflow-y: auto;
          opacity: 0.75;
          border-left: 1px solid #45475a;
          padding-left: 8px;
        }
        .preview-row {
          opacity: 0.9;
        }
        /* Which folder the cursor row actually lives in — only shown
           during an active search, where a nested match isn't necessarily
           a child of whatever folder is currently open (see
           renderFolderPreview()'s own comment). Truncated single-line,
           with a thin bottom border separating it from the url/children
           preview below, same idea as .bm-detail's own border-top. */
        .bm-preview-path {
          font-size: 0.786em;
          opacity: 0.7;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          margin-bottom: 4px;
          padding-bottom: 4px;
          border-bottom: 1px solid #45475a;
        }
        /* Small, fixed-height (one line each) strip below .bm-layout
           showing the cursor row's own title/url — truncated with an
           ellipsis rather than wrapped, so it never grows beyond two
           lines regardless of how long either one is. flex: 0 0 auto so
           it only ever takes that fixed space, never competing with
           .bm-layout for room. */
        .bm-detail {
          flex: 0 0 auto;
          padding-top: 6px;
          border-top: 1px solid #45475a;
          font-size: 0.857em;
        }
        /* picker.js's showDeleteFeedback(): "Deleted 3 items · …", red,
           under the strip's title and URL. */
        .vimscope-delete-notice {
          margin-top: 3px;
          color: #f38ba8;
          font-weight: bold;
          font-size: 0.9em;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .vimscope-delete-notice[hidden] {
          display: none;
        }
        .bm-detail-title,
        .bm-detail-url {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .bm-detail-title {
          font-weight: bold;
        }
        .bm-detail-url {
          opacity: 0.6;
        }
        .bm-icon {
          flex: 0 0 auto;
          /* em, not a fixed 16px — so the icon stays proportionate to
             whatever font-size settings/zoom currently resolve to instead
             of looking oddly big/small next to a font-size that's now
             user-configurable (previously font-size was itself a fixed
             14px, so a fixed-px icon never looked mismatched). 1.143em
             matches the old 16px at that old 14px default exactly. */
          width: 1.143em;
          height: 1.143em;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .bm-folder-icon {
          opacity: 0.6;
        }
        /* A folder link (picker.js isLinkUrl). */
        .bm-link-icon {
          color: #89b4fa;
          opacity: 0.85;
        }
        /* Task checkboxes (picker.js isTask): done steps dim and struck. */
        .bm-check {
          flex: none;
          margin-right: 6px;
          color: #a6e3a1;
        }
        .row.done .bm-item-title {
          opacity: 0.5;
          text-decoration: line-through;
        }
        .bm-item-title {
          flex: 1 1 auto;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .empty {
          opacity: 0.6;
          padding: 8px;
        }
        .row {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 4px 6px;
          border-radius: 4px;
          white-space: nowrap;
        }
        /* Deliberately no transition here: cursor movement toggles .active
           on a live element (see updateCursor() in picker.js) and needs to
           feel instant, not fade in — a background-color transition on
           .row previously made every j/k/gg/G/Ctrl-d/Ctrl-u look laggy.
           Every other row state (flash/cut/pending/selected/match) is
           applied via a full HTML rebuild, which never animates regardless
           of any transition rule, so there's nothing to preserve here. */
        .row.active {
          background: #313244;
        }
        .row.selected {
          background-color: color-mix(in srgb, var(--vimscope-selection-color, #cba6f7) 28%, transparent);
          box-shadow: inset 4px 0 0 0 var(--vimscope-selection-color, #cba6f7);
        }
        /* A row that's both selected AND the cursor's current row previously
           looked identical to a plain selected row — .selected's background-
           color (declared after .active) silently won the cascade, hiding
           the cursor's own solid #313244 background entirely. Mixes the two
           instead (a visibly more saturated fill than plain .selected's
           transparent wash) and adds a thin light ring on top of the
           existing left-edge bar, so "cursor is here too" reads clearly at
           a glance. */
        .row.active.selected {
          background-color: color-mix(in srgb, var(--vimscope-selection-color, #cba6f7) 45%, #313244);
          box-shadow:
            inset 4px 0 0 0 var(--vimscope-selection-color, #cba6f7),
            inset 0 0 0 1px rgba(255, 255, 255, 0.4);
        }
        /* All-windows view's window-header pseudo-rows (§4/§13) — visually
           distinct from a real tab row (bold label, subtle tint, a divider
           above each one but the very first) so the grouping reads at a
           glance without needing a favicon/title/url of its own. */
        .row.window-header {
          font-weight: bold;
          opacity: 0.85;
          background: rgba(137, 180, 250, 0.08);
          border-top: 1px solid #45475a;
        }
        .row.window-header:first-child {
          border-top: none;
        }
        .row.window-header.active {
          background: #313244;
        }
        .window-header-label {
          flex: 1 1 auto;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .row.match .title,
        .row.match .url,
        .row.match .bm-item-title {
          color: #a6e3a1;
        }
        .url.page-snippet {
          color: #89dceb;
          opacity: 0.85;
          font-style: italic;
        }
        .url.page-snippet .snip-hit {
          background: #89dceb;
          color: #1e1e2e;
          border-radius: 2px;
          padding: 0 1px;
          font-style: normal;
        }
        .row.match .match-chars {
          background: #fab387;
          color: #1e1e2e;
          border-radius: 2px;
          padding: 0 1px;
        }
        .row.pending {
          outline: 1px solid #f38ba8;
          opacity: 0.7;
        }
        .row.cut {
          opacity: 0.5;
          font-style: italic;
        }
        /* A pasted cut tab: kept open, still in the buffer. */
        /* Dashed: not the selection's left bar, not pending's solid red. */
        .row.in-buffer {
          outline: 1px dashed #94e2d5;
          outline-offset: -1px;
        }
        .row.in-buffer .marker {
          color: #94e2d5;
        }
        .load-tag {
          flex: none;
          font-size: 0.75em;
          line-height: 1.4;
          padding: 0 5px;
          margin-right: 6px;
          border-radius: 3px;
          border: 1px solid #6c7086;
          color: #a6adc8;
        }
        .load-tag.cached {
          border-style: dashed;
        }
        .row.unloaded.dim-icon .favicon {
          opacity: 0.45;
          filter: grayscale(1);
        }
        .row.unloaded.dim-title .title {
          color: #a6adc8;
        }
        .row.flash {
          background-color: #f9e2af;
          color: #1e1e2e;
        }
        .marker {
          margin-left: auto;
          flex: 0 1 auto;
          min-width: 0;
          max-width: 55%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 0.786em;
          opacity: 0.7;
        }
        .rownum {
          flex: 0 0 auto;
          width: 2em;
          text-align: right;
          opacity: 0.4;
          font-size: 0.857em;
        }
        /* The Vimscope Tutor's marks (picker.js tutorMarkFor): a colour each.
           On the cursor row, stronger, with an outline, so you can see
           you're on it. */
        .row.tutor-mark { --tm: #40d97a; box-shadow: inset 3px 0 0 var(--tm); background: color-mix(in srgb, var(--tm) 13%, transparent); }
        .row.tutor-close, .row.tutor-delete { --tm: #ff5c7a; }
        .row.tutor-redo { --tm: #fab387; }
        .row.tutor-select { --tm: #f9e2af; }
        .row.tutor-cut { --tm: #cba6f7; }
        .row.tutor-find { --tm: #89b4fa; }
        .row.tutor-read { --tm: #74c7ec; }
        .row.tutor-hover { --tm: #89dceb; }
        .row.tutor-mark .favicon { outline: 2px solid var(--tm); outline-offset: 1px; border-radius: 50%; }
        .row.tutor-mark .title, .row.tutor-mark .bm-item-title { color: color-mix(in srgb, var(--tm) 75%, white); font-weight: 700; }
        .row.tutor-mark.active { background: color-mix(in srgb, var(--tm) 32%, transparent); box-shadow: inset 5px 0 0 var(--tm), inset 0 0 0 2px var(--tm); }
        .row.tutor-mark.active .title, .row.tutor-mark.active .bm-item-title { color: #fff; }
        .tutor-goal-tag { flex: 0 0 auto; margin-right: 0.5em; padding: 0 0.45em; border-radius: 4px; background: #40d97a; color: #11111b; font-size: 0.75em; font-weight: 800; letter-spacing: 0.04em; line-height: 1.5; white-space: nowrap; }
        .tutor-tag-close, .tutor-tag-delete { background: #ff5c7a; }
        .tutor-tag-redo { background: #fab387; }
        .tutor-tag-select { background: #f9e2af; }
        .tutor-tag-cut { background: #cba6f7; }
        .tutor-tag-find { background: #89b4fa; }
        .tutor-tag-read { background: #74c7ec; }
        .tutor-tag-hover { background: #89dceb; }
        .rownum.relative {
          color: var(--vimscope-relative-number-color, #f38ba8);
          opacity: 0.8;
        }
        .current-indicator {
          flex: 0 0 auto;
          width: 0.8em;
          text-align: center;
          font-size: 0.571em;
          color: #a6e3a1;
        }
        .favicon {
          /* Same reasoning as .bm-icon above — em instead of a fixed 16px. */
          width: 1.143em;
          height: 1.143em;
          flex: 0 0 auto;
        }
        .audio-indicator {
          flex: 0 0 auto;
          color: #cdd6f4;
          opacity: 0.7;
        }
        .audio-indicator.muted {
          color: #f38ba8;
          opacity: 1;
        }
        /* Priority truncation: title should show in full whenever there's
           room, with the url only ever taking whatever's left over (and
           disappearing entirely if there isn't any) — never the two
           shrinking together proportionally, which is flexbox's default
           and was the actual bug here (a long url could start clipping
           the title before the title's own text was fully shown, even
           though there was no real need for both to compete for space at
           once). Achieved by giving .url a flex-basis of 0 instead of
           auto: with 0 free space in the row, flex-grow assigns .url
           nothing (title, having flex-grow: 0, doesn't compete for it
           either way) and it renders at 0 width; with positive free space
           after title takes its natural size, 100% of it goes to .url
           (the only item with flex-grow: 1). Only when title's own
           content doesn't fit the row at all — even with .url at 0 width
           — does flex-shrink kick in on title itself, since it's the only
           item left with a nonzero basis to shrink from. No max-width
           needed on title anymore; the layout itself enforces the
           priority order. min-width: 0 on both overrides flexbox's
           default automatic minimum size (which would otherwise refuse to
           shrink either one below its own content width, breaking
           text-overflow: ellipsis entirely). */
        .title {
          flex: 0 1 auto;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .url {
          flex: 1 1 0%;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          opacity: 0.6;
          font-size: 0.857em;
        }
      </style>
      <div class="backdrop">
        <div class="card" tabindex="-1"></div>
      </div>
    `
    );

    document.documentElement.appendChild(host);

    const backdrop = shadow.querySelector(".backdrop");
    const card = shadow.querySelector(".card");

    let picker = null;
    let currentMode = null;

    function isOpen() {
      return host.style.display !== "none";
    }

    function open(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial) {
      currentMode = mode;
      picker?.destroy();
      picker = window.VimscopePicker.createPicker({
        container: card,
        mode,
        windowId,
        onRequestClose: close,
        displayType: "overlay",
        startInSearch,
        startInInsert,
        bookmarkPage,
        initial,
        onOpenMode: (nextMode, opts) => open(nextMode, windowId, false, false, opts.bookmarkPage)
      });
      host.style.display = "block";
      skipPageTransition();
      raise();
      card.focus();
      startGuard();
    }

    // Off by default (options page: vimscopeSkipPageTransitions), in case
    // ending a page's animation upsets some page.
    let skipTransitionsOn = false;
    try {
      chrome.storage.local.get("vimscopeSkipPageTransitions").then((r) => (skipTransitionsOn = r.vimscopeSkipPageTransitions === true), () => {});
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.vimscopeSkipPageTransitions) {
          skipTransitionsOn = changes.vimscopeSkipPageTransitions.newValue === true;
          if (skipTransitionsOn && isOpen()) watchTransitions();
        }
      });
    } catch (err) {}
    // A page's View Transition draws snapshots of the page above
    // everything, the top layer included, for as long as it runs. YouTube
    // starts one as it loads (startViewTransition(loadPage), about a
    // second), so a picker opened then had the player over it until the
    // transition ended (found by probing a real hard reload: hit-testing
    // only reached <html> for that second, and the transition's end was
    // the moment the picker came back). Skipping it ends the page's
    // animation at once, the page in its final state; done on open, and
    // every frame while open, for one started later.
    function skipPageTransition() {
      if (!skipTransitionsOn) return;
      try {
        const vt = document.activeViewTransition;
        if (vt) vt.skipTransition();
      } catch (err) {
        // A browser without document.activeViewTransition.
      }
    }
    let transitionFrame = 0;
    function watchTransitions() {
      cancelAnimationFrame(transitionFrame);
      if (!skipTransitionsOn) return;
      const tick = () => {
        if (!isOpen() || !skipTransitionsOn) return;
        skipPageTransition();
        transitionFrame = requestAnimationFrame(tick);
      };
      transitionFrame = requestAnimationFrame(tick);
    }

    function raise() {
      if (!canPopover) return;
      try {
        if (host.matches(":popover-open")) host.hidePopover();
        host.showPopover();
        raisedOver = topLayerOthers();
      } catch (err) {
        // Not connected (the page replaced <html>'s children), say: the
        // z-index still applies.
      }
    }
    // Fullscreen entered (or left) while open: back on top, keys still here.
    document.addEventListener("fullscreenchange", () => {
      if (!isOpen()) return;
      raise();
      refocus();
    });

    function refocus() {
      picker ? picker.focus() : card.focus();
    }

    // The top layer stacks in the order things are shown, so anything the
    // page shows there after the picker opened — YouTube's player as it
    // starts up on a page that's still loading — lands above it. While
    // it's open this puts it back on top whenever that happens: at once
    // for a popover (its toggle event) or a video starting, and every
    // 400 ms for the rest (a modal dialog, one inside a shadow root, the
    // page throwing the host out of the document). Checked by what's in
    // the top layer now that wasn't when it was last raised, and by what's
    // actually under the middle of the card.
    function topLayerOthers() {
      const found = new Set();
      for (const sel of [":popover-open", "dialog:modal", ":fullscreen"]) {
        try {
          for (const el of document.querySelectorAll(sel)) if (el !== host) found.add(el);
        } catch (err) {
          // A selector this browser doesn't know.
        }
      }
      return found;
    }
    let guardTimer = null;
    let raisedOver = new Set();
    function onTop() {
      // A page's modal dialog makes everything outside it inert, which
      // hit-testing skips: what's under the card is always the dialog, so
      // the check would raise forever. The raise over a newly shown one
      // (topLayerOthers) still happens, and keys reach the picker through
      // global-hotkeys.js's window listener, not focus.
      try {
        if (document.querySelector("dialog:modal")) return true;
      } catch (err) {}
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return true;
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 40));
      return !el || el === host;
    }
    function guard() {
      if (!isOpen()) return stopGuard();
      skipPageTransition();
      let lost = false;
      if (!host.isConnected) {
        (document.documentElement || document).appendChild(host);
        lost = true;
      } else if (canPopover && !host.matches(":popover-open")) {
        lost = true;
      } else {
        const now = topLayerOthers();
        for (const el of now) if (!raisedOver.has(el)) lost = true;
        if (!lost && !onTop()) lost = true;
      }
      if (lost) {
        raise();
        refocus();
      }
    }
    const onPageToggle = (event) => {
      if (event.target !== host && event.newState === "open" && isOpen()) setTimeout(guard, 0);
    };
    const onMediaStart = () => isOpen() && setTimeout(guard, 0);
    function startGuard() {
      stopGuard();
      raisedOver = topLayerOthers();
      guardTimer = setInterval(guard, 400);
      watchTransitions();
      document.addEventListener("toggle", onPageToggle, true);
      document.addEventListener("playing", onMediaStart, true);
    }
    function stopGuard() {
      cancelAnimationFrame(transitionFrame);
      clearInterval(guardTimer);
      guardTimer = null;
      document.removeEventListener("toggle", onPageToggle, true);
      document.removeEventListener("playing", onMediaStart, true);
    }

    function close() {
      stopGuard();
      try {
        if (canPopover && host.matches(":popover-open")) host.hidePopover();
      } catch (err) {}
      host.style.display = "none";
      picker?.destroy();
      picker = null;
      currentMode = null;
    }

    function toggle(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial) {
      if (isOpen() && currentMode === mode) {
        close();
      } else {
        open(mode, windowId, startInSearch, startInInsert, bookmarkPage, initial);
      }
    }

    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) close();
    });

    // Exposed for blank.html's repeated post-load refocus attempts (see
    // blank.js) — re-asserts focus on whichever element the currently open
    // picker itself considers its real focus target (see createPicker()'s
    // own returned focus(), which knows about insert/search mode).
    function focus() {
      picker?.focus();
    }

    // Called by global-hotkeys.js's own window-capture keydown listener
    // whenever the panel's open, instead of relying on the event's native
    // bubble path (which that listener has already stopPropagation()'d
    // away, precisely so another extension's own document-level listener —
    // Vimium's hjkl/gg handler, reported live — never gets a look at it
    // first). Just forwards to whichever picker is actually open; a no-op
    // if somehow called with none (shouldn't happen, since the caller only
    // calls this after its own isOpen() check already passed).
    function handleKeydown(event) {
      // A key a page made up (dispatchEvent) never works the picker.
      if (!globalThis.VimscopeKeys.isReal(event)) return;
      picker?.handleGlobalKeydown(event);
    }

    // Open, and its picker loaded and taking keys.
    function isReady() {
      return isOpen() && (!picker || !picker.isReady || picker.isReady());
    }

    // Keys typed while it was on its way (global-hotkeys.js held them —
    // a heavy page can take a moment to open it): played into it in order,
    // as if typed now. Each goes to the picker as a keydown; one it
    // doesn't take (a letter while you're in its search box) is typed into
    // the box it focused, as the browser would have — characters, and
    // Backspace / Delete.
    function replay(keys) {
      for (const k of keys) {
        if (!isOpen()) return;
        // Vimscope's own: marked, so handleKeydown takes it as real.
        const ev = globalThis.VimscopeKeys.ownKey(new KeyboardEvent("keydown", {
          key: k.key,
          code: k.code,
          shiftKey: k.shiftKey,
          ctrlKey: k.ctrlKey,
          altKey: k.altKey,
          metaKey: k.metaKey,
          bubbles: true,
          cancelable: true,
          composed: true
        }));
        handleKeydown(ev);
        if (ev.defaultPrevented) continue;
        let el = shadow.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        if (!el || !(el.tagName === "INPUT" || el.tagName === "TEXTAREA") || k.ctrlKey || k.metaKey || k.altKey) continue;
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? start;
        if (k.key.length === 1) el.setRangeText(k.key, start, end, "end");
        else if (k.key === "Backspace") el.setRangeText("", start === end ? Math.max(0, start - 1) : start, end, "end");
        else if (k.key === "Delete") el.setRangeText("", start, start === end ? Math.min(el.value.length, end + 1) : end, "end");
        else continue;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: k.key.length === 1 ? k.key : null, inputType: k.key.length === 1 ? "insertText" : "deleteContentBackward" }));
      }
    }

    return { toggle, isOpen, isReady, replay, focus, handleKeydown };
  }

  // Built on first open, not at load: this script runs in every tab (the
  // content_scripts entry), and most tabs never open the picker — no
  // reason for each of them to carry a hidden shadow-DOM host and its
  // stylesheet around. Same interface either way; isOpen()/focus()/
  // handleKeydown() are no-ops until the first toggle().
  let overlay = null;
  window.__vimscopeOverlay = {
    toggle(...args) {
      if (!overlay) overlay = build();
      overlay.toggle(...args);
    },
    isOpen: () => !!overlay && overlay.isOpen(),
    isReady: () => !!overlay && overlay.isReady(),
    replay: (keys) => overlay?.replay(keys),
    focus: () => overlay?.focus(),
    handleKeydown: (event) => overlay?.handleKeydown(event)
  };

  // On Vimscope's own new-tab page (blank.html) this runs as an extension
  // page, which the background can't reach with tabs.sendMessage — it
  // broadcasts the toggle instead, tagged with the tab it's for, and only
  // that tab's page acts on it. In a content script chrome.tabs doesn't
  // exist and untagged messages are the only kind that arrive.
  let ownTabId = null;
  if (chrome.tabs && chrome.tabs.getCurrent) {
    chrome.tabs.getCurrent((tab) => {
      ownTabId = tab ? tab.id : null;
    });
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "vimscope:toggle") {
      if (message.vimscopeTabId != null && message.vimscopeTabId !== ownTabId) return;
      window.__vimscopeOverlay.toggle(
        message.mode,
        message.windowId,
        message.startInSearch,
        message.startInInsert,
        message.bookmarkPage,
        message.initial
      );
    }
  });
})();
