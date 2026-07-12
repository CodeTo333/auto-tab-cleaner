# Vimscope

Vim-motion tab & bookmark picker for Brave (Manifest V3). See [DESIGN.md](./DESIGN.md) for the full spec.

## Status

Step 1 of the build order (skeleton) is done: hotkeys open a floating popup window.

## Load unpacked in Brave

1. `brave://extensions`
2. Enable Developer mode
3. "Load unpacked" → select this directory
4. `Ctrl+Shift+K` opens the tab picker, `Ctrl+Shift+B` opens the bookmark picker (rebindable at `brave://extensions/shortcuts`)
