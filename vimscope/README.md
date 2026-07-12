# Vimscope

Vim-motion tab & bookmark picker for Brave (Manifest V3). See [DESIGN.md](./DESIGN.md) for the full spec.

## Status

Steps 1–4 of the build order are done: hotkeys inject a Shadow DOM overlay that floats over the current page (falls back to a popup window on pages content scripts can't reach — `chrome://`, Web Store, other extension pages). Tabs mode lists the launch window's tabs, numbered (optional relative numbers, off by default) with a subtle dot marking whichever row is your actual current tab: `j`/`k` (optionally count-prefixed, e.g. `5j`), `gg`/`G`/`<N>g`/`<N>G`, `-` (jump to current tab), `Ctrl-d`/`Ctrl-u` to navigate, `Enter`/`l` to activate a tab and close the picker (or keep it open on the destination — see the options page; this locks to whichever display style, overlay or popup, you started with). `dd`/`x` close a tab — on a non-active row it's a cut (deletes on exit if never pasted); on your current tab it marks it pending until you either pick a replacement or `p`/`P` it to reposition instead. `yy`/`p`/`P` yank/paste (duplicate, after/before the cursor) or cut/move a tab, `u`/`Ctrl-r` undo/redo (capped at 1000 entries by default, configurable), `q`/`Esc` close. `/` opens a live fuzzy filter (narrows the list as you type, `Enter` commits, `Escape` reverts); `?` opens a vim-regex search that instead highlights matches without narrowing the list, like real vim `/pattern`. `n`/`N` skip between matches with wraparound (for either search kind), `Ctrl-a` selects all current matches (full bulk `dd`/`yy` on that selection is step 5). Bookmarks mode is still a placeholder.

Options page (`options.html`) currently has: keep-picker-open-after-activate, relative row numbers (+ color), cursor start position, undo/redo cap.

## Load unpacked in Brave

1. `brave://extensions`
2. Enable Developer mode
3. "Load unpacked" → select this directory
4. `Ctrl+Shift+K` opens the tab picker, `Ctrl+Shift+B` opens the bookmark picker, `Ctrl+Shift+F` opens the tab picker straight into fuzzy search (rebindable at `brave://extensions/shortcuts`) — pressing the same one again while it's open toggles it closed
5. After editing `manifest.json`, `background.js`, or `overlay.js`, click the reload icon for Vimscope on `brave://extensions` and refresh the page you're testing on (a page loaded before the overlay code changed is still running the old injected script)
