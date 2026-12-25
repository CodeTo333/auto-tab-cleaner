(function () {
  // The options page's settings, as data — so the ? keys panel can list,
  // search and change them from the keyboard (keys-panel.js, . or s
  // there). Each entry reads its value out of a chrome.storage snapshot
  // and turns a new value into the storage patch to write, exactly as
  // options.js does (same keys, defaults, bounds and stored shapes), so
  // the two never disagree.
  //
  // Not here, on purpose: the GitHub sign-in, repos and backup settings
  // (and how long deleted bookmarks stay restorable, which is checked
  // against the backup schedule), the supporter key, and the settings that need the bookmarks tree to
  // choose from (bookmarks mode's starting folder, Ctrl+D's folder) or a
  // list editor (timestamp labels linked to colours) — those stay on the
  // options page.
  //
  // Entry: { id, area, group, label, type: "bool" | "number" | "choice" |
  // "color" | "text", def, min, max, unit, options: [{ value, label }],
  // key (the storage key), read(store) → value, write(value, store) →
  // patch, normalize(text) → { value } | { error } (text only) }. read /
  // write default to the plain one-key forms.
  //
  // area: which ? panel key list it shows under (with . or s): "picker"
  // (both picker modes), "tabs", "bookmarks", "page", "marks", "stamps".
  //
  // Loaded wherever keys-panel.js is (content script, popup.html,
  // blank.html) — hence the guard.
  if (globalThis.VimscopeSettings) return;

  const OPEN_MODES = [
    { value: "normal", label: "Normal — real, fully-loaded tabs" },
    { value: "memory-saving", label: "Memory-saving — real tabs, unloaded immediately" },
    { value: "full-load-discard", label: "Full load then discard — real tabs, loaded fully first" },
    { value: "cached", label: "Cached — lazy placeholders, load on click" }
  ];
  const LINE_NUMBER_CHOICES = [
    { value: "off", label: "Off" },
    { value: "number", label: "Numbers" },
    { value: "relative", label: "Relative" },
    { value: "both", label: "Both (relative and numbers side by side)" }
  ];
  const INSERT_JUMP_KEY = "vimscopeInsertJumpAfter";
  const INSERT_JUMP_DEFAULT = { i: true, I: true, a: true, A: true, "0": true, $: true };
  const QUICK_BOOKMARK_KEY = "vimscopeQuickBookmark";

  const S = [];
  const add = (area, group, list) => list.forEach((s) => S.push({ area, group, ...s }));

  // --- Picker (both modes) -------------------------------------------------
  add("picker", "Picker look", [
    { id: "relativeNumbers", type: "bool", key: "vimscopeRelativeNumbers", def: false, label: "Relative row numbers" },
    {
      id: "newTabPosition",
      type: "choice",
      key: "vimscopeNewTabPosition",
      def: "right",
      label: "New tabs from Ctrl+G (and the other new-tab keys) open",
      options: [
        { value: "right", label: "To the right of the tab you're on" },
        { value: "end", label: "At the very end" }
      ]
    },
    { id: "skipPageTransitions", type: "bool", key: "vimscopeSkipPageTransitions", def: false, label: "Keep the menu above page animations (YouTube's as it loads)" },
    {
      id: "firstDraw",
      type: "choice",
      key: "vimscopePickerFirstDraw",
      def: "fast",
      label: "Opening tabs / bookmarks mode",
      options: [
        { value: "together", label: "Everything at once — steady" },
        { value: "fast", label: "Rows first — sooner, may jump" }
      ]
    },
    {
      id: "faviconSize",
      type: "choice",
      key: "vimscopeFaviconSize",
      def: "32",
      label: "Saved icon size (bookmarks mode, and tabs whose own icon won't load)",
      options: [
        { value: "32", label: "32px — sharper" },
        { value: "16", label: "16px — lighter, the old size" }
      ]
    },
    { id: "unloadedTag", type: "bool", key: "vimscopeUnloadedTag", def: false, label: "Tabs mode: a cached / asleep tag on tabs that aren't loaded" },
    { id: "dimUnloadedTitles", type: "bool", key: "vimscopeDimUnloadedTitles", def: false, label: "Tabs mode: dim the titles of tabs that aren't loaded" },
    { id: "dimUnloadedIcons", type: "bool", key: "vimscopeDimUnloadedIcons", def: false, label: "Tabs mode: grey out the icons of tabs that aren't loaded" },
    { id: "relativeNumberColor", type: "color", key: "vimscopeRelativeNumberColor", def: "#f38ba8", label: "Relative row number colour" },
    { id: "selectionColor", type: "color", key: "vimscopeSelectionColor", def: "#cba6f7", label: "Bulk selection (Space) colour" },
    { id: "widthPercent", type: "number", key: "vimscopeWidthPercent", def: 50, min: 10, max: 100, unit: "%", label: "Picker width (% of the window)" },
    { id: "heightPercent", type: "number", key: "vimscopeHeightPercent", def: 55, min: 10, max: 100, unit: "%", label: "Picker height (% of the window)" },
    { id: "fontMin", type: "number", key: "vimscopeFontMinSize", def: 9, min: 1, max: 200, unit: "px", label: "Min font size" },
    { id: "fontMax", type: "number", key: "vimscopeFontMaxSize", def: 26, min: 1, max: 200, unit: "px", label: "Max font size" },
    { id: "fontConstant", type: "bool", key: "vimscopeFontSizeConstant", def: false, label: "Keep font size constant, whatever the window size or zoom" },
    { id: "fontLegacy", type: "bool", key: "vimscopeFontSizeLegacy", def: false, label: "Use the old, fixed font size (ignores the font settings)" },
    { id: "scrolloff", type: "number", key: "vimscopeScrolloff", def: 0, min: 0, max: 999, label: "Scrolloff (rows kept visible above/below the cursor)" },
    {
      id: "jumpHintPosition",
      type: "choice",
      key: "vimscopeJumpHintPosition",
      def: "right",
      label: "w label position",
      options: [
        { value: "right", label: "Right end of the row" },
        { value: "middle", label: "Middle of the row" },
        { value: "favicon", label: "Just right of the icon" },
        { value: "custom", label: "Custom (percent across the row)" }
      ]
    },
    { id: "jumpHintPercent", type: "number", key: "vimscopeJumpHintPercent", def: 50, min: 0, max: 100, unit: "%", label: "w label custom position (% across the row)" }
  ]);
  add("picker", "Picker behaviour", [
    { id: "undoCap", type: "number", key: "vimscopeUndoCap", def: 1000, min: 1, max: 100000, label: "Undo/redo history limit" },
    { id: "ntpOverride", type: "bool", key: "vimscopeNtpOverrideEnabled", def: true, label: "Open the tab picker (in insert mode) on every new tab" }
  ]);

  // --- Tabs mode ---------------------------------------------------------
  add("tabs", "Tabs mode", [
    { id: "keepOpen", type: "bool", key: "vimscopeKeepOpenAfterActivate", def: false, label: "Keep Vimscope open after activating a tab (Enter/l), until Escape" },
    { id: "cursorStart", type: "bool", key: "vimscopeCursorStartOnActiveTab", def: true, label: "Start the cursor on the current tab" },
    ...[
      ["i", "i (retarget the hovered tab)"],
      ["I", "I (new tab before the hovered row)"],
      ["a", "a (new tab after the hovered row)"],
      ["A", "A (new tab at the very end)"],
      ["0", "0 (new tab at the very start)"],
      ["$", "$ (new tab at the very end)"]
    ].map(([k, what]) => ({
      id: `insertJump_${k}`,
      type: "bool",
      key: INSERT_JUMP_KEY,
      def: true,
      label: `After ${what}, jump straight to it`,
      read: (store) => !!{ ...INSERT_JUMP_DEFAULT, ...(store[INSERT_JUMP_KEY] || {}) }[k],
      write: (value, store) => ({ [INSERT_JUMP_KEY]: { ...INSERT_JUMP_DEFAULT, ...(store[INSERT_JUMP_KEY] || {}), [k]: !!value } })
    })),
    { id: "insertSuggestionsOpen", type: "bool", key: "vimscopeInsertSuggestionsOpen", def: false, label: "Show history & bookmark suggestions as soon as the insert field opens" },
    { id: "tabsRegexNarrow", type: "bool", key: "vimscopeTabsRegexNarrow", def: false, label: "> regex search shows only the matches" },
    { id: "tabsQuitCommands", type: "bool", key: "vimscopeTabsQuitCommands", def: true, label: ":q and :wq close tabs mode (nothing is saved: there's nothing to save)" },
    { id: "bulkCloseThreshold", type: "number", key: "vimscopeBulkCloseConfirmThreshold", def: 10, min: 1, max: 100000, label: "Confirm before D closes this many tabs or more" },
    { id: "deleteNoticeTabs", type: "bool", key: "vimscopeDeleteNoticeTabs", def: true, label: "Closing or cutting tabs: say how many, under the strip's title and URL" },
    { id: "deleteFlashTabs", type: "bool", key: "vimscopeDeleteFlashTabs", def: false, label: "Closing or cutting tabs: flash the list red" },
    { id: "tabHistoryLimit", type: "number", key: "vimscopeTabHistoryLimit", def: 100, min: 1, max: 100000, label: "Tab history (o/O) limit per window" },
    { id: "undoRestoreMode", type: "choice", key: "vimscopeUndoRestoreMode", def: "normal", options: OPEN_MODES, label: "Undo reopens closed tabs as" },
    { id: "undoRestoreFallback", type: "choice", key: "vimscopeUndoRestoreFallback", def: "cached", options: OPEN_MODES, label: "…but for big undos, as" },
    {
      id: "undoRestoreFallbackThreshold",
      type: "number",
      key: "vimscopeUndoRestoreFallbackThreshold",
      def: 20,
      min: 1,
      max: 100000,
      label: "…when one undo reopens this many tabs or more"
    },
    { id: "undoCachedSitesOn", type: "bool", key: "vimscopeUndoCachedSitesOn", def: false, label: "Undo brings heavy sites back Cached" },
    { id: "undoCachedSites", type: "text", key: "vimscopeUndoCachedSites", def: "youtube.com", label: "…these sites (commas or spaces)" },
    { id: "undoLoadLimitOn", type: "bool", key: "vimscopeUndoLoadLimitOn", def: false, label: "Undoing several tabs in a row: load only the first few" },
    { id: "undoLoadLimit", type: "number", key: "vimscopeUndoLoadLimit", def: 4, min: 0, max: 1000, label: "…this many, then the rest come back Cached" },
    { id: "liveRefreshMs", type: "number", key: "vimscopeLiveRefreshMs", def: 500, min: 100, max: 10000, unit: "ms", label: "Tabs mode: refresh at most this often while tabs are changing" },
    { id: "undoCursorToRestored", type: "bool", key: "vimscopeUndoCursorToRestored", def: false, label: "After u brings a tab back, put the cursor on it" },
    {
      id: "bookmarkTabsMode",
      type: "choice",
      key: "vimscopeBookmarkTabsMode",
      def: "bookmarksBar",
      label: "B (bookmark tabs)",
      options: [
        { value: "bookmarksBar", label: "Name a folder, add to the end of the Bookmarks bar" },
        { value: "folderPicker", label: "Choose a folder in the bookmarks picker" }
      ]
    },
    { id: "sessionAskName", type: "bool", key: "vimscopeSessionBookmarkAskName", def: false, label: "Ask for the folder name before bookmarking every tab (b / Ctrl+B / ZZ / ZX)" },
    {
      id: "sessionLocation",
      type: "choice",
      key: "vimscopeSessionBookmarkLocation",
      def: "bar",
      label: "Where b / Ctrl+B / ZZ / ZX put the folder",
      options: [
        { value: "bar", label: "End of Bookmarks bar" },
        { value: "other", label: "Other bookmarks" }
      ]
    }
  ]);

  // --- Bookmarks mode ------------------------------------------------------
  add("bookmarks", "Bookmarks mode", [
    {
      id: "quickBookmark",
      type: "choice",
      key: QUICK_BOOKMARK_KEY,
      def: "ask",
      label: "Ctrl+D (bookmark this page)",
      options: [
        { value: "ask", label: "Opens the folder picker" },
        { value: "folder", label: "Saves straight into a folder (chosen on the options page; Bookmarks bar until then)" }
      ],
      read: (store) => (store[QUICK_BOOKMARK_KEY] && store[QUICK_BOOKMARK_KEY].on ? "folder" : "ask"),
      write: (value, store) => ({ [QUICK_BOOKMARK_KEY]: { ...(store[QUICK_BOOKMARK_KEY] || {}), on: value === "folder" } })
    },
    {
      id: "bookmarksSearchScope",
      type: "choice",
      key: "vimscopeBookmarksSearchScope",
      def: "recursive",
      label: "/ and > search reach",
      options: [
        { value: "recursive", label: "Current folder and all subfolders" },
        { value: "folder", label: "Current folder only" }
      ]
    },
    { id: "bookmarksRegexNarrow", type: "bool", key: "vimscopeBookmarksRegexNarrow", def: false, label: "> regex search shows only the matches" },
    { id: "bookmarksPreviewPath", type: "bool", key: "vimscopeBookmarksPreviewPath", def: true, label: "Show a search match's folder path in the preview pane" },
    { id: "foldersOnlyPreviewBookmarks", type: "bool", key: "vimscopeFoldersOnlyPreviewBookmarks", def: true, label: "Show bookmarks in the preview pane while the list is folders-only" },
    {
      id: "bookmarksEnterOne",
      type: "choice",
      key: "vimscopeBookmarksEnterOne",
      def: "close",
      label: "Bookmarks mode, Enter / l opening one tab",
      options: [
        { value: "close", label: "Close bookmarks mode" },
        { value: "stay", label: "Stay open (the tab opens behind)" }
      ]
    },
    {
      id: "bookmarksEnterMany",
      type: "choice",
      key: "vimscopeBookmarksEnterMany",
      def: "close",
      label: "Bookmarks mode, Enter opening several tabs (a folder or selection)",
      options: [
        { value: "close", label: "Close bookmarks mode" },
        { value: "stay", label: "Stay open" }
      ]
    },
    { id: "confirmUnsaved", type: "bool", key: "vimscopeBookmarksConfirmUnsaved", def: false, label: "Ask to save or discard changes when closing bookmarks mode" },
    { id: "bulkOpenThreshold", type: "number", key: "vimscopeBulkOpenConfirmThreshold", def: 20, min: 1, max: 100000, label: "Confirm before opening a folder with more than this many bookmarks" },
    { id: "bulkDeleteThreshold", type: "number", key: "vimscopeBulkDeleteConfirmThreshold", def: 20, min: 1, max: 100000, label: "Confirm before D deletes more than this many bookmarks" },
    { id: "deleteNoticeBookmarks", type: "bool", key: "vimscopeDeleteNoticeBookmarks", def: true, label: "Deleting bookmarks: say how many, under the strip's title and URL" },
    { id: "deleteFlashBookmarks", type: "bool", key: "vimscopeDeleteFlashBookmarks", def: true, label: "Deleting bookmarks: flash the list red" },
    {
      id: "deleteFlashStyle",
      type: "choice",
      key: "vimscopeDeleteFlashStyle",
      def: "outline",
      label: "Delete flash, both modes",
      options: [
        { value: "outline", label: "Just the red outline" },
        { value: "full", label: "Red over the rows, inside a red outline" }
      ]
    },
    { id: "openMode", type: "choice", key: "vimscopeOpenMode", def: "normal", options: OPEN_MODES, label: "Opening a folder's bookmarks: open them as" },
    { id: "openModeFallback", type: "choice", key: "vimscopeOpenModeFallback", def: "cached", options: OPEN_MODES, label: "…but for big folders, as" },
    { id: "openModeFallbackThreshold", type: "number", key: "vimscopeOpenModeFallbackThreshold", def: 7, min: 1, max: 100000, label: "…for folders with this many bookmarks or more" },
    { id: "nameFolderWindows", type: "bool", key: "vimscopeNameFolderWindows", def: true, label: "Name a window opened from a folder (W) after the folder" },
    { id: "slowLoad", type: "bool", key: "vimscopeSlowLoad", def: false, label: "Slowly load Cached tabs in the background while the computer isn't busy" },
    { id: "slowLoadEvery", type: "number", key: "vimscopeSlowLoadEvery", def: 30, min: 3, max: 600, unit: "s", label: "…one every" },
    { id: "slowLoadMaxCpu", type: "number", key: "vimscopeSlowLoadMaxCpu", def: 25, min: 5, max: 100, unit: "%", label: "…only once the CPU has stayed under this (% busy) for 10 s" },
    { id: "slowLoadMinFreeMem", type: "number", key: "vimscopeSlowLoadMinFreeMem", def: 20, min: 0, max: 90, unit: "%", label: "…and at least this much memory is free" }
  ]);

  // --- Page navigation -----------------------------------------------------
  add("page", "Page navigation", [
    { id: "pageNavEnabled", type: "bool", key: "vimscopePageNavEnabled", def: true, label: "Vimium-style page navigation (when the picker isn't open)" },
    { id: "escapeAlwaysLeaves", type: "bool", key: "vimscopeEscapeAlwaysLeaves", def: false, label: "Escape always leaves text boxes, even on sites that keep you in them" },
    { id: "scrollStep", type: "number", key: "vimscopePageNavScrollStep", def: 60, min: 1, max: 2000, unit: "px", label: "Scroll step (j/k/h/l)" },
    {
      id: "scrollStyle",
      type: "choice",
      key: "vimscopePageNavSmoothScroll",
      def: "smooth",
      label: "Scrolling style",
      options: [
        { value: "smooth", label: "Smooth (Vimium-style)" },
        { value: "instant", label: "Instant (jumps)" }
      ],
      read: (store) => (store.vimscopePageNavSmoothScroll === false ? "instant" : "smooth"),
      write: (value) => ({ vimscopePageNavSmoothScroll: value === "smooth" })
    },
    {
      id: "hintChars",
      type: "text",
      key: "vimscopePageNavHintChars",
      def: "safewqrcmptyivn",
      label: "Link hint characters (default: safewqrcmptyivn; Vimium style: sadfjklewcmpgh)",
      // Lower-case, no spaces, each once; at least two.
      normalize(text) {
        const chars = [...new Set(String(text).toLowerCase().replace(/\s/g, ""))].join("");
        return chars.length >= 2 ? { value: chars } : { error: "Needs at least 2 different characters" };
      }
    },
    {
      id: "hintStyle",
      type: "choice",
      key: "vimscopeHintStyle",
      def: "vimscope",
      label: "Link hint style (f / F / yf)",
      options: [
        { value: "vimscope", label: "Vimscope: your order; other keys close them and do their job" },
        { value: "vimium", label: "Vimium: Vimium's order; other keys ignored" }
      ]
    },
    { id: "hintShiftPick", type: "bool", key: "vimscopeHintShiftPick", def: true, label: "f / F (Vimscope style): Shift + a label opens it the way Shift switched to" },
    { id: "hintsClosed", type: "bool", key: "vimscopeHintsClosed", def: true, label: "Link hints: labels in a closed container, so the website can't read them" },
    { id: "hintsInFrame", type: "bool", key: "vimscopeHintsInFrame", def: false, label: "Link hints: labels in Vimscope's own frame, out of the website entirely (they trail the page a little while it scrolls)" },
    { id: "stickyShiftPick", type: "bool", key: "vimscopeStickyShiftPick", def: true, label: "g f / g F: Shift + a label opens it the way Shift switched to" },
    { id: "hintsHide", type: "bool", key: "vimscopeHintsHideWhileMoving", def: false, label: "f / F / g f / g F: hide labels while moving by default (what ; switches to)" },
    { id: "hintsReturnMs", type: "number", key: "vimscopeHintsReturnMs", def: 200, min: 0, max: 3000, unit: "ms", label: "Hidden labels come back after this long without movement (or when you let go of the key)" },
    {
      id: "stickyHintChars",
      type: "text",
      key: "vimscopeStickyHintChars",
      def: "saweqrtyipcvnmz,.",
      label: "Multi-follow (g f) label keys — the rest keep their usual job",
      // Lower-case letters and symbols, each once; at least two.
      normalize(text) {
        const chars = [...new Set(String(text).toLowerCase().replace(/[\s0-9]/g, ""))].join("");
        return chars.length >= 2 ? { value: chars } : { error: "Needs at least 2 different characters" };
      }
    },
    { id: "hintColor", type: "color", key: "vimscopeHintColor", def: "#f9e2af", label: "Link hints: colour for opening in this tab" },
    { id: "hintColorNewTab", type: "color", key: "vimscopeHintColorNewTab", def: "#89dceb", label: "Link hints: colour for opening in a new tab" },
    { id: "hintColorText", type: "color", key: "vimscopeHintColorText", def: "#a6e3a1", label: "Link hints: colour for blocks of text" },
    { id: "hintColorScroll", type: "color", key: "vimscopeHintColorScroll", def: "#fab387", label: "Link hints: colour for scrollable areas" },
    { id: "bareTabJumps", type: "bool", key: "vimscopePageNavBareTabJumps", def: true, label: "Bare 0 / $ also go to the first / last tab" },
    { id: "moveTabWrap", type: "bool", key: "vimscopeMoveTabWrap", def: true, label: "<< / >> go round the ends (past the last tab is the first)" },
    { id: "visualScrolloff", type: "number", key: "vimscopeVisualScrolloff", def: 0, min: 0, max: 999, label: "Visual mode scrolloff (lines; 999 keeps the line centred)" },
    { id: "textLineNumbers", type: "choice", key: "vimscopeTextLineNumbers", def: "off", options: LINE_NUMBER_CHOICES, label: "Line numbers in a comment's cursor / visual mode" },
    { id: "findAcrossLines", type: "bool", key: "vimscopeTextFindAcrossLines", def: false, label: "There, f / t / F / T go on to the next lines" },
    { id: "marksPreview", type: "bool", key: "vimscopeMarksPreviewDefault", def: false, label: "Marks list: preview on when it opens" },
    {
      id: "marksScope",
      type: "choice",
      key: "vimscopeMarksScope",
      def: "page",
      label: "Marks (m sets, \" goes back)",
      options: [
        { value: "page", label: "Per page — every page has its own a, b, …" },
        { value: "shared", label: "Shared — one set for all pages" }
      ]
    },
    {
      id: "elementSearchSeconds",
      type: "number",
      key: "vimscopeElementSearchSeconds",
      def: 12,
      min: 0,
      max: 600,
      float: true,
      unit: "s",
      label: "Keep looking for a marked or bookmarked element for"
    },
    {
      id: "downloadAsk",
      type: "choice",
      key: "vimscopeDownloadAsk",
      def: "browser",
      label: "Downloads (e's d, f then *) ask where to save",
      options: [
        { value: "browser", label: "As the browser's own setting says" },
        { value: "always", label: "Always — a save dialog for each file" }
      ]
    }
  ]);

  // Docks ({ x, w, y, h }, fractions) — the element list's and the marks
  // list's, each shown as four settings.
  function dockSettings(area, group, key, builtIn, minPercent, xs, ys) {
    const dock = (store) => ({ ...builtIn, ...(store[key] || {}) });
    return [
      {
        id: `${key}_x`,
        type: "choice",
        key,
        def: builtIn.x,
        label: "Opens on the",
        options: xs,
        read: (store) => dock(store).x,
        write: (value, store) => ({ [key]: { ...dock(store), x: value, ...(value === "full" ? { w: 1 } : {}) } })
      },
      {
        id: `${key}_w`,
        type: "number",
        key,
        def: Math.round(builtIn.w * 100),
        min: minPercent,
        max: 100,
        unit: "%",
        label: "…this wide (% of the window)",
        read: (store) => Math.round(dock(store).w * 100),
        write: (value, store) => ({ [key]: { ...dock(store), w: value / 100 } })
      },
      {
        id: `${key}_y`,
        type: "choice",
        key,
        def: builtIn.y,
        label: "…and the",
        options: ys,
        read: (store) => dock(store).y,
        write: (value, store) => ({ [key]: { ...dock(store), y: value, ...(value === "full" ? { h: 1 } : {}) } })
      },
      {
        id: `${key}_h`,
        type: "number",
        key,
        def: Math.round(builtIn.h * 100),
        min: minPercent,
        max: 100,
        unit: "%",
        label: "…this tall (% of the window)",
        read: (store) => Math.round(dock(store).h * 100),
        write: (value, store) => ({ [key]: { ...dock(store), h: value / 100 } })
      }
    ].map((s) => ({ area, group, ...s }));
  }

  S.push(
    ...dockSettings(
      "page",
      "Element list (e)",
      "vimscopeElementsDefaultDock",
      { x: "right", w: 0.4, y: "bottom", h: 0.5 },
      10,
      [
        { value: "right", label: "right" },
        { value: "left", label: "left" },
        { value: "center", label: "centre" },
        { value: "full", label: "full width" }
      ],
      [
        { value: "bottom", label: "bottom" },
        { value: "top", label: "top" },
        { value: "center", label: "middle" },
        { value: "full", label: "full height" }
      ]
    )
  );
  add("page", "Element list (e)", [
    { id: "elementsRememberDock", type: "bool", key: "vimscopeElementsRememberDock", def: false, label: "Reopen it where I last left it" },
    { id: "elementsAutoFit", type: "bool", key: "vimscopeElementsAutoFit", def: false, label: "Auto-fit around the highlighted element so it's never covered" },
    { id: "elementsPreviews", type: "bool", key: "vimscopeElementsPreviews", def: true, label: "Show a preview beside each row" },
    ...[["link", "links"], ["media", "media"], ["button", "buttons"], ["input", "inputs"], ["text", "text"]].map(([kind, what]) => ({
      id: `elementsKind_${kind}`,
      type: "bool",
      key: "vimscopeElementsKinds",
      def: true,
      label: `List ${what} (z ${kind[0]} inside the list)`,
      read: (store) => (store.vimscopeElementsKinds || {})[kind] !== false,
      write: (value, store) => ({ vimscopeElementsKinds: { ...(store.vimscopeElementsKinds || {}), [kind]: !!value } })
    }))
  ]);

  // --- Marks list ------------------------------------------------------------
  add("marks", "Marks list (M)", [
    {
      id: "marksDefaultSort",
      type: "choice",
      key: "vimscopeMarksDefaultSort",
      def: "pos",
      label: "Sorted by default",
      options: [
        { value: "pos", label: "Position (%) — tabs in vimscope's order, then how far down" },
        { value: "alpha", label: "Alphabetically (a A b B …)" },
        { value: "ascii", label: "ASCII (A B … Z a b … z)" },
        { value: "time", label: "Chronologically (oldest first)" }
      ]
    },
    { id: "marksLineNumbers", type: "choice", key: "vimscopeMarksLineNumbers", def: "both", options: LINE_NUMBER_CHOICES, label: "Line numbers" }
  ]);
  S.push(
    ...dockSettings(
      "marks",
      "Marks list (M)",
      "vimscopeMarksDefaultDock",
      { x: "center", w: 0, y: "top", h: 0 },
      0,
      [
        { value: "center", label: "centre" },
        { value: "left", label: "left" },
        { value: "right", label: "right" },
        { value: "full", label: "full width" }
      ],
      [
        { value: "top", label: "top" },
        { value: "center", label: "middle" },
        { value: "bottom", label: "bottom" },
        { value: "full", label: "full height" }
      ]
    )
  );
  add("marks", "Marks list (M)", [
    { id: "marksRememberDock", type: "bool", key: "vimscopeMarksRememberDock", def: false, label: "Reopen it where I last left it" }
  ]);

  // --- Video timestamps ------------------------------------------------------
  add("stamps", "Video timestamps", [
    { id: "stampDefaultColor", type: "color", key: "vimscopeStampDefaultColor", def: "#ffd93d", label: "New timestamps' colour" },
    { id: "stampSectionEndNote", type: "bool", key: "vimscopeStampSectionEndNote", def: true, label: "Show a note when a section ends while the video plays" },
    { id: "stampSectionEndPause", type: "bool", key: "vimscopeStampSectionEndPause", def: false, label: "Pause the video when a section ends" },
    {
      id: "timelineMoves",
      type: "choice",
      key: "vimscopeTimelineMoves",
      def: "lanes",
      label: "On the timeline / page map, h and l go",
      options: [
        { value: "lanes", label: "Left / right along the lane you're on (j/k change lane)" },
        { value: "starts", label: "To the next / previous start, any lane (starts marked s)" },
        { value: "startEnd", label: "l to the next start, h to the previous end (marked s and e)" }
      ]
    }
  ]);

  // --- Reading and writing ---------------------------------------------------

  const COLOR_RE = /^#[0-9a-f]{6}$/i;

  // The value options.js would show for this setting.
  function read(setting, store) {
    if (setting.read) return setting.read(store);
    const v = store[setting.key];
    switch (setting.type) {
      case "bool":
        return setting.key in store && typeof v === "boolean" ? v : setting.def;
      case "number": {
        const n = Number(v);
        return v != null && v !== "" && Number.isFinite(n) && n >= setting.min && n <= setting.max ? n : setting.def;
      }
      case "choice":
        return setting.options.some((o) => o.value === v) ? v : setting.def;
      case "color":
        return COLOR_RE.test(v || "") ? v.toLowerCase() : setting.def;
      default:
        return typeof v === "string" && v ? v : setting.def;
    }
  }

  // Typed text → { value } or { error }, for number, color and text.
  function parse(setting, text) {
    const t = String(text).trim();
    if (setting.type === "number") {
      if (!/^-?\d+(\.\d+)?$/.test(t)) return { error: `"${t}" isn't a number` };
      const n = setting.float ? Number(t) : Math.round(Number(t));
      if (n < setting.min || n > setting.max) return { error: `Has to be ${setting.min}–${setting.max}` };
      return { value: n };
    }
    if (setting.type === "color") {
      const c = t.startsWith("#") ? t : "#" + t;
      if (/^#[0-9a-f]{3}$/i.test(c)) return { value: ("#" + [...c.slice(1)].map((x) => x + x).join("")).toLowerCase() };
      return COLOR_RE.test(c) ? { value: c.toLowerCase() } : { error: `"${t}" isn't a colour — #rrggbb, like #f38ba8` };
    }
    if (setting.normalize) return setting.normalize(t);
    return t ? { value: t } : { error: "Can't be empty" };
  }

  function patchFor(setting, value, store) {
    return setting.write ? setting.write(value, store) : { [setting.key]: value };
  }

  // How a value reads in the panel.
  function format(setting, value) {
    switch (setting.type) {
      case "bool":
        return value ? "on" : "off";
      case "choice": {
        const option = setting.options.find((o) => o.value === value);
        return option ? option.label : String(value);
      }
      case "number":
        return `${value}${setting.unit ? (setting.unit === "%" ? "%" : " " + setting.unit) : ""}`;
      default:
        return String(value);
    }
  }

  // Every storage key the catalog reads, for one chrome.storage get.
  const STORAGE_KEYS = [...new Set(S.map((s) => s.key))];

  // --- The : line's set step (custom-commands.js, background.js) ------------
  // :set <setting> [value]. A setting goes by its id written with dashes
  // (escapeAlwaysLeaves → escape-always-leaves); case, dashes and
  // underscores don't matter.
  const cliName = (setting) => setting.id.replace(/_/g, "-").replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
  const squash = (t) => String(t || "").toLowerCase().replace(/[-_\s]/g, "");
  function findSetting(name) {
    const want = squash(name);
    return want ? S.find((x) => squash(x.id) === want) || null : null;
  }
  // Other words for a choice's values (line numbers: none = off, regular =
  // number), used only when the setting has that value.
  const CHOICE_ALIASES = { none: "off", no: "off", hide: "off", hidden: "off", regular: "number", numbers: "number", normal: "number", absolute: "number", on: "both", all: "both" };
  const BOOL_WORDS = { on: true, true: true, yes: true, "1": true, enable: true, off: false, false: false, no: false, "0": false, disable: false };
  // Typed value (or none) → { value } | { show: true } (just say what it
  // is: a number, colour or text with no value) | { error }. With no
  // value, or "toggle": a switch flips, a choice steps to its next option.
  function valueFor(setting, text, current) {
    const t = String(text == null ? "" : text).trim();
    const lower = t.toLowerCase();
    if (setting.type === "bool") {
      if (!t || lower === "toggle") return { value: !current };
      if (lower in BOOL_WORDS) return { value: BOOL_WORDS[lower] };
      return { error: `${cliName(setting)} takes on, off or toggle` };
    }
    if (setting.type === "choice") {
      const values = setting.options.map((o) => o.value);
      if (!t || lower === "toggle" || lower === "next") return { value: values[(values.indexOf(current) + 1) % values.length] };
      const exact = values.find((v) => String(v).toLowerCase() === lower);
      if (exact != null) return { value: exact };
      if (CHOICE_ALIASES[lower] && values.includes(CHOICE_ALIASES[lower])) return { value: CHOICE_ALIASES[lower] };
      const starts = values.filter((v) => String(v).toLowerCase().startsWith(lower));
      if (starts.length === 1) return { value: starts[0] };
      return { error: `${cliName(setting)} takes ${values.join(", ")}` };
    }
    if (!t) return { show: true };
    return parse(setting, t);
  }
  // What can follow a setting's name, for the : line's dropdown: [{ name,
  // detail }] to pick from, or { hint } for a number / colour / text.
  function valueChoices(setting) {
    if (setting.type === "bool") {
      return [
        { name: "on", detail: "Turn it on" },
        { name: "off", detail: "Turn it off" },
        { name: "toggle", detail: "Flip it (what no value does)" }
      ];
    }
    if (setting.type === "choice") return setting.options.map((o) => ({ name: String(o.value), detail: o.label }));
    if (setting.type === "number") return { hint: `a number, ${setting.min}–${setting.max}${setting.unit ? " " + setting.unit : ""} (default ${setting.def}); nothing: say what it is` };
    if (setting.type === "color") return { hint: `a colour, #rrggbb (default ${setting.def}); nothing: say what it is` };
    return { hint: "text; nothing: say what it is" };
  }

  globalThis.VimscopeSettings = { SETTINGS: S, STORAGE_KEYS, read, parse, patchFor, format, cliName, findSetting, valueFor, valueChoices };
})();
