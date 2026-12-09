(function () {
  // Remappable keys inside the picker (DESIGN.md step 15) — the action
  // lists, defaults and storage format for tabs mode and bookmarks mode,
  // shared by picker.js and keybindings.html's "Inside the picker"
  // section. Loaded as a content script (manifest + background.js's
  // executeScript backstop, so it can run twice in one tab — hence the
  // guard) and as a plain <script> on the extension pages that host the
  // picker or edit its keys.
  //
  // How remapping works: picker.js's two handleKey() functions still
  // dispatch on the default keys. translate() below turns each real
  // keydown into the default key of whichever action it's bound to, before
  // any of that dispatch runs — so the operator grammar composes with
  // remapped keys for free (rebind moveDown to "n" and "dn"/"d5n" work,
  // rebind cut to "c" and "cc" works), and a default key that's been moved
  // elsewhere stops doing anything on its own.
  if (globalThis.VimscopePickerKeymap) return;

  // { tabs: { actionName: binding }, bookmarks: { ... }, order: { tabs:
  // [actionName, ...], bookmarks: [...] } } — overrides only, same as
  // page-nav's keymap; anything absent falls back to the default, and an
  // empty string means "deliberately unbound". `order` lists the actions
  // the user has bound, oldest first: when two actions share a key, the
  // one bound last wins (keybindings.html warns until it's fixed).
  const KEYMAP_KEY = "vimscopePickerKeymap";
  // The options page's old single-character setting for Ctrl-o's letter,
  // from before the rest of the keymap was remappable. Still honored as
  // toggleAllWindows' binding when the new keymap doesn't set one.
  const LEGACY_ALL_WINDOWS_KEY = "vimscopeAllWindowsToggleKey";

  // A binding is one key, in page-nav-keymap.js's token format: a bare
  // character ("j", "G", "$"), "Space", or "Mod+KEY" ("Ctrl+D"). Chords
  // like gg/dd/d5j aren't bindings of their own — they're built from the
  // g/d/y prefix keys plus whatever the motion keys are bound to.
  //
  // supporter: true — locked until a supporter key is pasted: the
  // keybindings page and the ? panel grey it out with a 🔒, but it can be
  // bound anyway; until there's a key, pressing it opens the options
  // page's Supporter key section instead (picker.js's setUpDonate()).
  const MODES = {
    tabs: [
      { group: "Moving", name: "moveDown", label: "Move down", key: "j" },
      { group: "Moving", name: "moveUp", label: "Move up", key: "k" },
      { group: "Moving", name: "goPrefix", label: "Go-to prefix (gg = top, {n}g = row n)", key: "g" },
      { group: "Moving", name: "jumpBottom", label: "Jump to bottom ({n}G = row n)", key: "G" },
      { group: "Moving", name: "pageDown", label: "Move down 10 rows", key: "Ctrl+D" },
      { group: "Moving", name: "pageUp", label: "Move up 10 rows", key: "Ctrl+U" },
      { group: "Moving", name: "jumpToActive", label: "Jump to your current tab", key: "-" },
      { group: "Moving", name: "historyBack", label: "Back through tab history", key: "o" },
      { group: "Moving", name: "historyForward", label: "Forward through tab history", key: "O" },
      { group: "Opening & windows", name: "activate", label: "Open the tab (same as Enter)", key: "l" },
      { group: "Opening & windows", name: "jumpHints", label: "Jump hints: label every row, type one to open it", key: "w" },
      { group: "Opening & windows", name: "toggleAllWindows", label: "Toggle all-windows view", key: "Ctrl+O" },
      { group: "Opening & windows", name: "toggleAllWindowsAlt", label: "Toggle all-windows view (second key)", key: "h" },
      { group: "Editing", name: "cut", label: "Cut prefix (dd, d{n}j, dgg, dG)", key: "d" },
      { group: "Editing", name: "closeToEnd", label: "Close from the cursor to the end", key: "D" },
      { group: "Editing", name: "close", label: "Close the tab or selection", key: "x" },
      { group: "Editing", name: "yank", label: "Yank prefix (yy, y{n}j, ygg, yG)", key: "y" },
      { group: "Editing", name: "pasteAfter", label: "Paste after", key: "p" },
      { group: "Editing", name: "pasteBefore", label: "Paste before", key: "P" },
      { group: "Editing", name: "bookmarkTabs", label: "Bookmark the selected tabs", key: "B" },
      { group: "Editing", name: "bookmarkWindow", label: "Bookmark every tab in this window (new timestamped folder)", key: "b" },
      { group: "Editing", name: "bookmarkAllWindows", label: "Bookmark every tab in every window (new timestamped folder)", key: "Ctrl+B" },
      { group: "Editing", name: "saveAndRestart", label: "ZZ: bookmark every tab here, then close this window and start fresh", key: "Z" },
      { group: "Editing", name: "command", label: "Command line (custom commands and steps)", key: ":" },
      { group: "Editing", name: "toggleMute", label: "Mute / unmute the tab (the selection, or a whole window on its header)", key: "m" },
      { group: "Editing", name: "toggleMedia", label: "Play / pause the tab's video or audio without going to it", key: "M" },
      { group: "Editing", name: "saveAndClose", label: "ZX (Z, then this key): bookmark every tab here, then close this window", key: "X" },
      { group: "Editing", name: "undo", label: "Undo", key: "u" },
      { group: "Editing", name: "redo", label: "Redo", key: "Ctrl+R" },
      { group: "New tabs", name: "insertReplace", label: "Change the hovered tab's URL (on a window header: name the window)", key: "i" },
      { group: "New tabs", name: "insertBefore", label: "New tab before the hovered row", key: "I" },
      { group: "New tabs", name: "insertAfter", label: "New tab after the hovered row", key: "a" },
      { group: "New tabs", name: "appendEnd", label: "New tab at the end", key: "A" },
      { group: "New tabs", name: "insertStart", label: "New tab at the very start", key: "0" },
      { group: "New tabs", name: "appendEndAlt", label: "New tab at the end (second key)", key: "$" },
      { group: "Selecting & searching", name: "toggleSelect", label: "Select the row and move down", key: "Space" },
      { group: "Selecting & searching", name: "visualLine", label: "Visual line select", key: "V" },
      { group: "Selecting & searching", name: "selectAll", label: "Select everything on screen", key: "Ctrl+A" },
      { group: "Selecting & searching", name: "searchFuzzy", label: "Fuzzy filter", key: "/" },
      { group: "Selecting & searching", name: "searchRegex", label: "Regex search", key: ">" },
      { group: "Selecting & searching", name: "toggleRegexNarrow", label: "Regex search (>): show only matches, or every tab with matches marked", key: "R" },
      { group: "Selecting & searching", name: "superSearch", label: "Super search: the fuzzy search also looks at the text on each open page (again: off)", key: "S" },
      { group: "Selecting & searching", name: "nextMatch", label: "Next match", key: "n" },
      { group: "Selecting & searching", name: "prevMatch", label: "Previous match", key: "N" },
      { group: "Closing", name: "donate", label: "Open vimscope's Ko-fi donate page in a new tab (the button in the bottom right)", key: "" },
      { group: "Closing", name: "toggleSupporter", label: "Hide / show the Ko-fi button and social icons together (bottom right; a $5 key: just the button)", key: "", supporter: true },
      { group: "Closing", name: "toggleSupporterKofi", label: "Hide / show just the Ko-fi button (bottom right)", key: "", supporter: true },
      { group: "Closing", name: "toggleSupporterSocials", label: "Hide / show just the social icons and the Linktree link (bottom right)", key: "", supporter: "socials" },
      { group: "Closing", name: "toggleSupporterCard", label: "Hide / show the Ko-fi card on the settings pages (kept)", key: "", supporter: "all" },
      { group: "Closing", name: "keymapPanel", label: "Show and rebind this mode's keys", key: "?" },
      { group: "Closing", name: "quit", label: "Close the picker (same as Escape)", key: "q" }
    ],
    bookmarks: [
      { group: "Moving", name: "moveDown", label: "Move down", key: "j" },
      { group: "Moving", name: "moveUp", label: "Move up", key: "k" },
      { group: "Moving", name: "goPrefix", label: "Go-to prefix (gg = top, {n}g = row n)", key: "g" },
      { group: "Moving", name: "jumpBottom", label: "Jump to bottom ({n}G = row n)", key: "G" },
      { group: "Moving", name: "pageDown", label: "Move down 10 rows", key: "Ctrl+D" },
      { group: "Moving", name: "pageUp", label: "Move up 10 rows", key: "Ctrl+U" },
      { group: "Moving", name: "descend", label: "Open a bookmark / enter a folder", key: "l" },
      { group: "Moving", name: "openInNewWindow", label: "Open in a new window (a folder's bookmarks, the selection, or one bookmark)", key: "W" },
      { group: "Moving", name: "openAndCloseWindow", label: "Open in a new window and close the one you're in (u in tabs mode brings it back)", key: "Z" },
      { group: "Moving", name: "ascend", label: "Up to the parent folder", key: "h" },
      { group: "Moving", name: "jumpHints", label: "Jump hints: label every row, type one to open/enter it", key: "w" },
      { group: "Moving", name: "historyBack", label: "Back through jump history", key: "o" },
      { group: "Moving", name: "historyForward", label: "Forward through jump history", key: "O" },
      { group: "Editing", name: "cut", label: "Cut prefix (dd, d{n}j, dgg, dG)", key: "d" },
      { group: "Editing", name: "deleteToEnd", label: "Delete from the cursor to the end of the folder", key: "D" },
      { group: "Editing", name: "delete", label: "Delete the row or selection", key: "x" },
      { group: "Editing", name: "yank", label: "Yank prefix (yy, y{n}j, ygg, yG)", key: "y" },
      { group: "Editing", name: "pasteAfter", label: "Paste after", key: "p" },
      { group: "Editing", name: "pasteBefore", label: "Paste before", key: "P" },
      { group: "Editing", name: "newFolder", label: "New folder", key: "i" },
      { group: "Editing", name: "rename", label: "Rename the folder (or bookmark)", key: "r" },
      { group: "Links & tasks", name: "pasteLink", label: "Paste a link to the yanked folder: it shows that folder's contents, l goes in, h comes back out", key: "L" },
      { group: "Links & tasks", name: "toggleTask", label: "Make the folder a task (its steps get checkboxes), or a plain folder again", key: "T" },
      { group: "Links & tasks", name: "toggleDone", label: "Tick a task's step (or a task) off, or back on", key: "c" },
      { group: "Editing", name: "undo", label: "Undo", key: "u" },
      { group: "Editing", name: "redo", label: "Redo", key: "Ctrl+R" },
      { group: "Editing", name: "command", label: "Command line (:w, :q, :wq, custom commands and steps)", key: ":" },
      { group: "Selecting & searching", name: "toggleSelect", label: "Select the row and move down", key: "Space" },
      { group: "Selecting & searching", name: "visualLine", label: "Visual line select", key: "V" },
      { group: "Selecting & searching", name: "selectAll", label: "Select everything on screen", key: "Ctrl+A" },
      { group: "Selecting & searching", name: "searchFuzzy", label: "Fuzzy filter", key: "/" },
      { group: "Selecting & searching", name: "searchRegex", label: "Regex search", key: ">" },
      { group: "Selecting & searching", name: "nextMatch", label: "Next match", key: "n" },
      { group: "Selecting & searching", name: "prevMatch", label: "Previous match", key: "N" },
      { group: "Selecting & searching", name: "toggleRegexNarrow", label: "Regex search (>): show only matches, or every row with matches marked", key: "R" },
      { group: "Selecting & searching", name: "returnFromSearch", label: "Clear the search and go back to the folder you searched from (q goes to the hovered result's folder)", key: "Q" },
      { group: "Selecting & searching", name: "foldersOnly", label: "Show only folders (also filters searches; Ctrl+F while typing one)", key: "f" },
      { group: "Selecting & searching", name: "foldersOnlyPreview", label: "Folders-only: show bookmarks in the preview too, or only folders", key: "F" },
      { group: "Other", name: "donate", label: "Open vimscope's Ko-fi donate page in a new tab (the button in the bottom right)", key: "" },
      { group: "Other", name: "toggleSupporter", label: "Hide / show the Ko-fi button and social icons together (bottom right; a $5 key: just the button)", key: "", supporter: true },
      { group: "Other", name: "toggleSupporterKofi", label: "Hide / show just the Ko-fi button (bottom right)", key: "", supporter: true },
      { group: "Other", name: "toggleSupporterSocials", label: "Hide / show just the social icons and the Linktree link (bottom right)", key: "", supporter: "socials" },
      { group: "Other", name: "toggleSupporterCard", label: "Hide / show the Ko-fi card on the settings pages (kept)", key: "", supporter: "all" },
      { group: "Other", name: "togglePlacementBookmarks", label: "After a search: hide/show duplicate bookmarks (same URL). While placing one (Ctrl+D): show/hide bookmarks", key: "." },
      { group: "Other", name: "keymapPanel", label: "Show and rebind this mode's keys", key: "?" },
      { group: "Other", name: "quit", label: "Close the picker (same as Escape)", key: "q" }
    ],
    // The page's M marks list (marks-list.js) — not the picker, but the same
    // kind of list, so its keys live here too.
    marks: [
      { group: "Moving", name: "moveDown", label: "Move down (with preview on, goes there too)", key: "j" },
      { group: "Moving", name: "moveUp", label: "Move up", key: "k" },
      { group: "Moving", name: "goPrefix", label: "Go-to prefix (gg = top, {n}gg = row n)", key: "g" },
      { group: "Moving", name: "jumpBottom", label: "Jump to bottom ({n}G = row n)", key: "G" },
      { group: "Moving", name: "pageDown", label: "Move down half a list", key: "Ctrl+D" },
      { group: "Moving", name: "pageUp", label: "Move up half a list", key: "Ctrl+U" },
      { group: "Going", name: "go", label: "Go to the mark (same as Enter)", key: "l" },
      { group: "Going", name: "thisPage", label: "This page's marks only, top to bottom, with preview (again: back to all)", key: "." },
      { group: "Going", name: "preview", label: "Preview on/off: moving onto a mark goes there straight away", key: "p" },
      { group: "Going", name: "bookmark", label: "Bookmark the mark: the bookmark opens the page at it (or at its element)", key: "b" },
      { group: "Sorting", name: "sortPosition", label: "Sort by position (tabs in vimscope's order, then how far down)", key: "%" },
      { group: "Sorting", name: "sortAlpha", label: "Sort alphabetically (a A b B …)", key: "a" },
      { group: "Sorting", name: "sortAscii", label: "Sort in ASCII order (A B … Z a b … z)", key: "A" },
      { group: "Sorting", name: "sortTime", label: "Sort chronologically (oldest mark first)", key: "t" },
      { group: "Editing", name: "delete", label: "Delete prefix (dd, d{n}j, dk, dgg, dG)", key: "d" },
      { group: "Editing", name: "undo", label: "Undo the last delete", key: "u" },
      { group: "Editing", name: "filter", label: "Filter (by key, text, page)", key: "/" },
      { group: "Placement", name: "hide", label: "Hide / show the list (keys keep working)", key: "Space" },
      { group: "Placement", name: "dockLeft", label: "Dock left (again: half as wide)", key: "H" },
      { group: "Placement", name: "dockDown", label: "Dock to the bottom (again: half as tall)", key: "J" },
      { group: "Placement", name: "dockUp", label: "Dock to the top (again: half as tall)", key: "K" },
      { group: "Placement", name: "dockRight", label: "Dock right (again: half as wide)", key: "L" },
      { group: "Placement", name: "fullHeight", label: "Full height", key: "_" },
      { group: "Placement", name: "fullWidth", label: "Full width", key: "|" },
      { group: "Placement", name: "resetDock", label: "Back to the default size and place", key: "=" },
      { group: "Other", name: "keymapPanel", label: "Show and rebind these keys", key: "?" },
      { group: "Other", name: "quit", label: "Close (puts you back if the preview moved you; same as Escape)", key: "q" }
    ],
    // The page's video timestamps menu (video-stamps.js, g T on a page).
    stamps: [
      { group: "Moving", name: "moveDown", label: "Next timestamp (list) · down a lane, to the closest one (timeline) — the video jumps to its frame", key: "j" },
      { group: "Moving", name: "moveUp", label: "Previous timestamp (list) · up a lane, to the closest one (timeline)", key: "k" },
      { group: "Moving", name: "left", label: "Left along the lane you're on (timeline) · left in the colour pickers", key: "h" },
      { group: "Moving", name: "right", label: "Right along the lane you're on (timeline) · play / pause (list) · right in the colour pickers", key: "l" },
      { group: "Moving", name: "goPrefix", label: "Go-to prefix (gg = first, {n}gg = number n)", key: "g" },
      { group: "Moving", name: "jumpBottom", label: "Last timestamp ({n}G = number n)", key: "G" },
      { group: "Moving", name: "first", label: "First timestamp (0 works too)", key: "^" },
      { group: "Moving", name: "last", label: "Last timestamp", key: "$" },
      { group: "Moving", name: "pageDown", label: "Down half a list", key: "Ctrl+D" },
      { group: "Moving", name: "pageUp", label: "Up half a list", key: "Ctrl+U" },
      { group: "Playing", name: "play", label: "Play / pause (same as Enter) — the menu stays open; picks the colour in a picker", key: "Space" },
      { group: "Playing", name: "toggleView", label: "Switch between the list and the timeline", key: "Tab" },
      { group: "Moving", name: "timelineMoves", label: "Timeline: switch how h/l move — along the lane, by starts (s), or right by starts and left by ends (e)", key: "s" },
      { group: "Editing", name: "relabel", label: "Label the timestamp (or change its label)", key: "r" },
      { group: "Editing", name: "linkLabel", label: "Link the label to the timestamp's colour — every timestamp labelled the same gets it (again: unlink)", key: "m" },
      { group: "Editing", name: "delete", label: "Delete prefix (dd, d{n}j, dk, dh, dl, dgg, dG)", key: "d" },
      { group: "Editing", name: "undo", label: "Undo the last delete", key: "u" },
      { group: "Editing", name: "filter", label: "Filter (by label or time)", key: "/" },
      { group: "Colours", name: "nextColor", label: "Next of the 16 colours (in the grid picker: this spot's next layer)", key: "c" },
      { group: "Colours", name: "prevColor", label: "Previous of the 16 colours (in the grid picker: this spot's previous layer)", key: "C" },
      { group: "Colours", name: "colorGrid", label: "Colour picker: 16 spots in a grid, each with 8 layers of colour", key: "p" },
      { group: "Colours", name: "allLayerNext", label: "Grid picker: every spot to the next layer ({n} first: all to layer n)", key: "L" },
      { group: "Colours", name: "allLayerPrev", label: "Grid picker: every spot to the previous layer ({n} first: all to layer n)", key: "H" },
      { group: "Colours", name: "colorWheel", label: "Colour wheel: click a colour, or move to any pixel", key: "w" },
      { group: "Colours", name: "typeColor", label: "Type a colour (#hex or a name)", key: "#" },
      { group: "Colours", name: "brighter", label: "Colour wheel: brighter", key: "+" },
      { group: "Colours", name: "darker", label: "Colour wheel: darker", key: "-" },
      { group: "Other", name: "keymapPanel", label: "Show and rebind these keys", key: "?" },
      { group: "Other", name: "quit", label: "Close — the video goes back to where it was, unless you played it from here (same as Escape)", key: "q" }
    ]
  };

  function defaultKeymap(mode) {
    return Object.fromEntries(MODES[mode].map((a) => [a.name, a.key]));
  }

  // stored: the whole KEYMAP_KEY value; legacyAllWindowsKey: the old
  // options-page letter, if any.
  function resolveKeymap(mode, stored, legacyAllWindowsKey) {
    const keymap = { ...defaultKeymap(mode), ...((stored && stored[mode]) || {}) };
    const overridden = stored && stored[mode] && "toggleAllWindows" in stored[mode];
    if (mode === "tabs" && !overridden && legacyAllWindowsKey) {
      keymap.toggleAllWindows = `Ctrl+${legacyAllWindowsKey.toUpperCase()}`;
    }
    return keymap;
  }

  function resolveOrder(mode, stored) {
    const valid = new Set(MODES[mode].map((a) => a.name));
    return ((stored && stored.order && stored.order[mode]) || []).filter((name) => valid.has(name));
  }

  // → { keymap, order }
  async function loadKeymap(mode) {
    const result = await chrome.storage.local.get([KEYMAP_KEY, LEGACY_ALL_WINDOWS_KEY]);
    return {
      keymap: resolveKeymap(mode, result[KEYMAP_KEY], result[LEGACY_ALL_WINDOWS_KEY]),
      order: resolveOrder(mode, result[KEYMAP_KEY])
    };
  }

  // Action names lowest-precedence first: never-rebound actions in list
  // order, then the rebound ones oldest to newest — so walking it and
  // letting later entries overwrite earlier ones is "last bound wins".
  function precedence(mode, order) {
    const rebound = new Set(order);
    return [...MODES[mode].map((a) => a.name).filter((name) => !rebound.has(name)), ...order];
  }

  // Keys bound to more than one action → [{ token, names, winner }],
  // names in precedence order (winner last).
  function findConflicts(mode, keymap, order = []) {
    const byToken = new Map();
    for (const name of precedence(mode, order)) {
      const token = keymap[name];
      if (!token) continue;
      if (!byToken.has(token)) byToken.set(token, []);
      byToken.get(token).push(name);
    }
    return [...byToken]
      .filter(([, names]) => names.length > 1)
      .map(([token, names]) => ({ token, names, winner: names[names.length - 1] }));
  }

  // Same token format as page-nav-keymap.js — duplicated rather than
  // depending on that file, since picker.js also runs on pages
  // (popup.html, blank.html) that don't load it.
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

  // Keys that never go through the keymap: Escape and Enter (always
  // close/back out and open), count digits, and tabs mode's Shift-1..9
  // window jump. keybindings.js refuses to record these.
  function isReservedKey(event) {
    if (event.key === "Escape" || event.key === "Enter") return true;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (plain && !event.shiftKey && /^[1-9]$/.test(event.key)) return true;
    if (plain && event.shiftKey && /^Digit[0-9]$/.test(event.code || "")) return true;
    return false;
  }

  // Browser shortcuts that never reach a page's keydown listener at all.
  const BROWSER_RESERVED_TOKENS = new Set([
    "Ctrl+T",
    "Ctrl+W",
    "Ctrl+N",
    "Ctrl+Shift+T",
    "Ctrl+Shift+W",
    "Ctrl+Shift+N",
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => `Ctrl+${d}`)
  ]);

  // Why a keydown can't become a binding, or null if it can. Shared by
  // keybindings.html's editor and the picker's own ? panel.
  function bindingError(event) {
    if (isReservedKey(event)) return "Escape, Enter, 1–9 and Shift+1–9 always keep their own meaning — pick another key.";
    const token = tokenFromEvent(event);
    if (BROWSER_RESERVED_TOKENS.has(token)) return `The browser keeps ${token} for itself, so the picker would never see it.`;
    return null;
  }

  // Writes one mode's keymap (overrides only) and binding order, leaving
  // the other mode's alone. Also drops the old options-page Ctrl-o letter:
  // the keymap now says everything about toggleAllWindows, and left
  // behind, the letter would override a deliberate reset to Ctrl+O.
  async function saveModeKeymap(mode, keymap, order) {
    const result = await chrome.storage.local.get(KEYMAP_KEY);
    const stored = { ...(result[KEYMAP_KEY] || {}) };
    const defaults = defaultKeymap(mode);
    stored[mode] = {};
    for (const [name, binding] of Object.entries(keymap)) {
      if (binding !== defaults[name]) stored[mode][name] = binding;
    }
    stored.order = { ...(stored.order || {}), [mode]: order };
    await chrome.storage.local.set({ [KEYMAP_KEY]: stored });
    await chrome.storage.local.remove(LEGACY_ALL_WINDOWS_KEY);
  }

  function eventFromToken(token) {
    const parts = token.length > 1 ? token.split("+") : [token];
    // "Ctrl++" splits into [..., "", ""] — the key itself was "+".
    let key = parts.pop();
    if (key === "" && parts[parts.length - 1] === "") {
      parts.pop();
      key = "+";
    }
    const mods = new Set(parts);
    if (key === "Space") key = " ";
    else if (mods.size && key.length === 1) key = key.toLowerCase();
    return {
      key,
      ctrlKey: mods.has("Ctrl"),
      altKey: mods.has("Alt"),
      shiftKey: mods.has("Shift"),
      metaKey: mods.has("Meta")
    };
  }

  // Returns translate(event, { digitsAreCount }) → an event-like object
  // for handleKey() to dispatch on. Unbound keys come back with key ""
  // rather than being dropped, so they still cancel pending chords and
  // confirmations the way any unrecognized key always has.
  function createTranslator(mode, keymap, order = []) {
    const defaults = defaultKeymap(mode);
    const toDefault = new Map();
    for (const name of precedence(mode, order)) {
      if (keymap[name]) toDefault.set(keymap[name], defaults[name]);
    }

    return function translate(event, { digitsAreCount = false } = {}) {
      const forward = {
        repeat: event.repeat,
        preventDefault: () => event.preventDefault(),
        stopPropagation: () => event.stopPropagation()
      };
      const plainDigit = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && /^[0-9]$/.test(event.key);
      if (isReservedKey(event) || (digitsAreCount && plainDigit)) return event;

      const target = toDefault.get(tokenFromEvent(event));
      if (target === undefined) {
        return { ...forward, key: "", code: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
      }
      return { ...forward, code: "", ...eventFromToken(target) };
    };
  }

  globalThis.VimscopePickerKeymap = {
    KEYMAP_KEY,
    LEGACY_ALL_WINDOWS_KEY,
    MODES,
    defaultKeymap,
    resolveKeymap,
    resolveOrder,
    loadKeymap,
    findConflicts,
    tokenFromEvent,
    isReservedKey,
    bindingError,
    saveModeKeymap,
    createTranslator
  };
})();
