# Vimscope

Vim-motion tab & bookmark picker for Brave (Manifest V3). See [DESIGN.md](./DESIGN.md) for the full spec.

## Status

Steps 1–3 of the build order are done: hotkeys inject a Shadow DOM overlay that floats over the current page (falls back to a popup window on pages content scripts can't reach — `chrome://`, Web Store, other extension pages). Tabs mode lists the launch window's tabs, numbered: `j`/`k` (optionally count-prefixed, e.g. `5j`), `gg`/`G`/`g<N>`, `Ctrl-d`/`Ctrl-u` to navigate, `Enter`/`l` to activate a tab and close the picker (or keep it open on the destination — see the options page). `dd`/`x` close a tab (with the active-tab-of-launch-window exception — closing your own current tab marks it pending until you either pick a replacement or `p`/`P` it to reposition instead), `yy`/`p`/`P` yank/paste (duplicate, after/before the cursor) or cut/move a tab, `u`/`Ctrl-r` undo/redo, `q`/`Esc` close. Bookmarks mode is still a placeholder.

## Load unpacked in Brave

1. `brave://extensions`
2. Enable Developer mode
3. "Load unpacked" → select this directory
4. `Ctrl+Shift+K` opens the tab picker, `Ctrl+Shift+B` opens the bookmark picker (rebindable at `brave://extensions/shortcuts`) — pressing the same one again while it's open toggles it closed
5. After editing `manifest.json`, `background.js`, or `overlay.js`, click the reload icon for Vimscope on `brave://extensions` and refresh the page you're testing on (a page loaded before the overlay code changed is still running the old injected script)
