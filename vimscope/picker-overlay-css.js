// Tabs mode and bookmarks mode as a box over the page: the styles, shared
// by overlay.js (the in-page box: Vimscope's own pages, and websites with
// the old way on) and frame.html (the frame on websites). A script, not a
// .css file, so the in-page box has them at once on any website: a
// website can't load a file of Vimscope's (it isn't web-accessible).
globalThis.VimscopeOverlayCSS = `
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
`;
