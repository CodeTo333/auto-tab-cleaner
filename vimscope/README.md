# Vimscope

Vim-motion tab & bookmark picker for Brave (Manifest V3). See [DESIGN.md](./DESIGN.md) for the full spec.

## Status

Step 1 of the build order (skeleton) is done: hotkeys inject a Shadow DOM overlay that floats over the current page. On pages content scripts can't reach (`chrome://`, Web Store, other extension pages), it falls back to a popup window automatically.

## Load unpacked in Brave

1. `brave://extensions`
2. Enable Developer mode
3. "Load unpacked" → select this directory
4. `Ctrl+Shift+K` opens the tab picker, `Ctrl+Shift+B` opens the bookmark picker (rebindable at `brave://extensions/shortcuts`) — pressing the same one again while it's open toggles it closed
5. After editing `manifest.json`, `background.js`, or `overlay.js`, click the reload icon for Vimscope on `brave://extensions` and refresh the page you're testing on (a page loaded before the overlay code changed is still running the old injected script)
