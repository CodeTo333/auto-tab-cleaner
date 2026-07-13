# Vimscope — Vim-Motion Tab & Bookmark Manager for Brave

A Manifest V3 browser extension that gives you an lf/ranger/Telescope-style
modal picker for managing open tabs and bookmarks entirely with vim motions.

> This document is the living spec. Resolved decisions are folded into the
> relevant sections directly (marked *(resolved YYYY-MM-DD)*); §13/§14 track
> the decision log and anything still open.

## 1. High-Level Architecture

| Layer | Tech | Responsibility |
|---|---|---|
| Service worker (`background.js`) | MV3 background, non-persistent | Owns `chrome.commands` listener, injects/toggles the overlay (or falls back to a popup window), all `chrome.tabs`/`chrome.bookmarks` CRUD, the undo/redo action log, settings storage |
| UI surface, primary (`overlay.js`) | Vanilla JS, injected via `chrome.scripting.executeScript` into a Shadow DOM `<div>` on the active tab | Renders the list as a floating card over the current page (Telescope/rofi feel), owns the modal key-handling state machine, sends messages to the service worker to actually mutate tabs/bookmarks |
| UI surface, fallback (`popup.html`/`popup.js`) | Same rendering/state-machine logic as the overlay, hosted in a real `chrome.windows.create({type:"popup"})` window instead of a content-script `<div>` | Used only when the overlay can't be injected (see below) |
| Options page (`options.html`) | Standard extension options page | Settings: memory-saving vs cached mode, default bookmark start folder, colors/theme if you want it |
| Messaging | `chrome.runtime.sendMessage` / `onMessage` | UI ↔ service worker calls for every action (list tabs, close tab, move bookmark, etc.) |

### Overlay-first, popup-window fallback *(resolved 2026-07-12, reverses the original popup-first design)*

The primary UI is a Shadow DOM `<div>` injected directly into the current page — this is what gives the "floats/hovers over the page you're on" feel (matches Telescope/lf/ranger), instead of a separate OS window. Mechanics:

- `background.js` calls `chrome.scripting.executeScript({ target: { tabId }, files: ["overlay.js"] })` on the active tab when a hotkey fires, then `chrome.tabs.sendMessage(tabId, { type: "vimscope:toggle", mode })`.
- No `content_scripts` manifest entry — the script is injected on demand under `activeTab`, which a `chrome.commands` keyboard shortcut qualifies as a user gesture for, same as a toolbar-icon click. No broad `<all_urls>` host permission needed.
- `overlay.js` is idempotent: on repeat invocation in the same tab it's a no-op re-injection (guarded by `window.__vimscopeOverlay`); the actual open/close/toggle happens via the follow-up message. This also means pressing the hotkey twice in the same tab toggles the picker closed rather than reopening it.
- The overlay host is `position: fixed; z-index: 2147483647` with an `attachShadow({mode:"open"})` shadow root so page CSS can't bleed in and the picker's CSS can't bleed onto the page.

**Trusted Types compatibility** *(fixed 2026-07-12)*: observed on LeetCode problem pages and ChatGPT chats — the overlay would silently fail to appear on the first attempt after loading the page, falling back to a popup window, but would work as an overlay again a bit later. Root cause: pages that enforce a `require-trusted-types-for 'script'` CSP block *any* script's `.innerHTML =` assignment on that document's DOM, including a content script's — even writes into its own Shadow DOM, since the shadow root is still structurally part of that page's document. `overlay.js`'s `build()` used `shadow.innerHTML = ...` to lay out its static structure, and `picker.js`'s renderer used `.innerHTML =` on every render; on such pages this threw partway through `build()`, before it ever reached `chrome.runtime.onMessage.addListener(...)` — leaving nothing registered to receive the follow-up toggle message, which failed and triggered the popup fallback. Fixed two ways: (1) `picker.js` now creates its own named Trusted Types policy (`vimscope-picker`, exposed as `VimscopePicker.setHTML`) and routes every `.innerHTML` write through it — an extension is free to create its own policy even under a strict CSP, and this is a no-op everywhere Trusted Types isn't enforced; `overlay.js` reuses the same helper. (2) `background.js`'s toggle call now retries once after a short delay if the initial `sendMessage` fails, as a cheap backstop against this same class of race regardless of cause.
**Fallback to popup window** *(resolved 2026-07-12)*: `chrome.scripting.executeScript` throws on pages content scripts can never reach — `chrome://` pages, the Web Store, other extension pages, and similar restricted contexts. This is a hard Chrome policy limit, not something an overlay can work around. On that specific failure, `background.js` catches the error and falls back to the original `chrome.windows.create({type: "popup"})` flow, so the picker still works everywhere — just without the floating-over-the-page feel on that handful of restricted page types. Confirmed: silent automatic fallback, not a no-op — Vimscope should never simply fail to open.

## 2. Manifest & Permissions

```json
{
  "manifest_version": 3,
  "name": "Vimscope",
  "background": { "service_worker": "background.js" },
  "permissions": ["tabs", "bookmarks", "storage", "favicon", "sessions", "history", "clipboardWrite", "scripting", "activeTab"],
  "commands": {
    "open-tab-scope": {
      "suggested_key": { "default": "Ctrl+Shift+K" },
      "description": "Open tab picker"
    },
    "open-bookmark-scope": {
      "suggested_key": { "default": "Ctrl+Shift+B" },
      "description": "Open bookmark picker"
    },
    "open-tab-scope-search": {
      "suggested_key": { "default": "Ctrl+Shift+F" },
      "description": "Open tab picker straight into fuzzy search"
    }
  },
  "options_page": "options.html",
  "action": { "default_title": "Vimscope" }
}
```

Notes:

- `"favicon"` permission + `chrome-extension://<id>/_favicon/?pageUrl=<url>&size=32` is the correct MV3 way to resolve a favicon for a bookmark URL that isn't currently an open tab. For open tabs just use `tab.favIconUrl` directly.
- `"history"` permission backs the fzf-style suggestion preview in INSERT mode (§4, Tabs mode) — `chrome.history.search({ text, maxResults })`.
- `"sessions"` is optional but useful — `chrome.sessions.getRecentlyClosed()` can back up your own undo log for tab closes (belt-and-suspenders; don't rely on it as your only undo mechanism, build your own log — see §7).
- `"clipboardWrite"` *(resolved 2026-07-12)* — `yy` on a tab also mirrors the URL to the real OS clipboard (`navigator.clipboard.writeText`), not just the internal yank buffer. See §5.
- `"scripting"` + `"activeTab"` *(resolved 2026-07-12)* — back the overlay-first UI: `chrome.scripting.executeScript` injects `overlay.js` into the active tab under the temporary `activeTab` grant a keyboard command qualifies for. No `<all_urls>` host permission needed. See §1.
- **`open-tab-scope-search` / `Ctrl+Shift+F`** *(added 2026-07-12, key corrected same day)*: opens the tab picker already in `/` fuzzy-search mode (typing immediately filters, no need to press `/` first once the picker's open). Originally speced as `Ctrl+/`, which Chrome rejected outright at load time ("Invalid value for 'commands[...].default': Ctrl+/") — `chrome.commands` only accepts a specific fixed key set for the non-modifier part of a shortcut (A–Z, 0–9, `Comma`, `Period`, `Home`, `End`, `PageUp`, `PageDown`, `Space`, `Insert`, `Delete`, arrow keys, `F1`–`F12`, media keys, and `Esc` under narrow conditions) — punctuation like `/` isn't in that list at all, unlike normal in-picker key bindings (handled by our own `keydown` listener, not `chrome.commands`) which face no such restriction. Switched to `Ctrl+Shift+F` (mnemonic: Find), matching the existing `Ctrl+Shift+K`/`Ctrl+Shift+B` pattern; rebindable as always at `brave://extensions/shortcuts`.
- Considered and rejected separately: a bare, unmodified `/` working globally on every page. Beyond the key-set restriction above, a persistent always-on content script listening for bare `/` across every site would collide constantly with sites that already use `/` as their own native search-focus shortcut (GitHub, Slack, Gmail, YouTube, etc.), and would need a much broader `<all_urls>` permission grant up front instead of today's on-demand `activeTab` injection. Revisit the all-pages-content-script approach later as a deliberate, separate branch if a bare `/` is ever truly wanted — noted as a possible future direction, not committed to.
- 3 commands now have defaults (still under Brave/Chrome's 4-suggested-shortcut cap), user can rebind any of them at `brave://extensions/shortcuts`.

## 3. Core Interaction Engine — Modal State Machine

Both modes share one input engine with these states:

- **NORMAL** — single keys trigger motions/actions immediately
- **SEARCH** (`/`) — captures raw text input until Enter/Esc; on submit, computes a fuzzy-matched result set and returns to NORMAL with `n`/`N` cycling matches
- **INSERT** (`i`/`I`/`a`/`A`/`0`/`$`, tabs-mode) — captures raw text (a URL or search query) until Enter/Esc; a togglable sub-panel shows fuzzy-matched history/bookmark suggestions; see §4 (Tabs mode) for full semantics
- **PENDING** — for two-key sequences like `dd` and `gg`: after the first key of a known prefix, wait up to ~600ms for the second key; timeout or a non-matching key cancels back to NORMAL
- **COMMAND** (`:`) — bookmarks-mode only, captures `:w`, `:wq`, `:q` (and `:q!` to discard changes)

Implement this as a small explicit state machine (not a pile of ifs) — e.g. a `handleKey(key, state) -> newState` reducer. This will save you a lot of pain once you're juggling search-mode text capture vs single-key normal-mode bindings vs the `dd`/`gg` pending-prefix logic.

## 4. Shared Keybindings (both modes)

| Key | Action |
|---|---|
| `j` / `k` | move down / up one row — or, prefixed with a count (e.g. `5j`), that many rows. Counts clamp to list bounds (`20j` with only 7 rows lands on row 7; `12k` with the cursor anywhere lands on row 1) rather than erroring or wrapping |
| `Ctrl-d` / `Ctrl-u` | move down / up 10 rows |
| `gg` | jump to top |
| `<N>g` or `<N>G` | jump directly to row `N` (1-indexed, matching the row-number column) — e.g. `7g` or `7G` both jump to row 7 *(changed 2026-07-12 — see §13; originally speced as `g<N>`, digits typed after `g`, which needed a disambiguation pause before `j`/`k` would respond. Reversed to match vim's own count-before-motion convention: the count is typed first, then `g`/`G` consumes it immediately, no pause needed)*. With no count, `g` starts the `gg`-jump-to-top chord as before and `G` jumps to bottom, unchanged. Distinct from `<N>j`/`<N>k`, which move relative to the cursor rather than jumping to an absolute row |
| `-` | jump the cursor directly to whichever row is the browser's actual currently-focused tab *(added 2026-07-12)* |
| `/` | enter search-mode; fuzzy-filters (narrows the list) against title AND url, fzf-style |
| `?` | enter search-mode; vim-regex pattern search against title AND url — does **not** narrow the list, just marks/jumps between matches like real vim `/pattern` *(added 2026-07-12 — see §13)* |
| `n` / `N` | next / previous search match |
| `Space` | toggle bulk-select on current row (visual highlight; selection persists while filtering) *(implemented 2026-07-12 — see §9)*, then advance the cursor to the next row *(added 2026-07-12)* — selecting a contiguous run is the common case, so `Space Space Space...` walks down toggling as it goes, matching the usual reason to reach for this key in the first place; a no-op past the last row rather than wrapping or erroring |
| `dd` | context-sensitive — see "Tabs mode" and "Bookmarks mode" sections below; in tabs-mode, behavior further depends on row type (tab row: cut-to-move by default, real close only on the launch window's active tab; window-header row in all-windows view: closes the whole window) |
| `x` | tabs-mode: on a tab row, close (or bulk selection) — shares the active-tab-of-launch-window exception with `dd`; immediate on every other row. No-op on a window-header row — `x` never closes a whole window. bookmarks-mode: delete (staged) |
| `yy` or `y` | yank (copy) current row (or selection). Flashes the row briefly (yellow background, fading out) as visual confirmation the yank registered |
| `p` | paste directly **after** the cursor row — duplicates the yanked item(s) by default; if there's a pending `dd`/`x`-cut instead, moves the cut item(s) there |
| `P` | same as `p` but pastes directly **before** the cursor row *(added 2026-07-12 — see §13)* |
| `u` | undo last action |
| `Ctrl-r` | redo (recommended addition — vim convention, not explicitly requested but you'll want it) |
| `q` | close the picker — same first-press-clears-state/second-press-closes semantics as `Esc` *(added 2026-07-12)* |
| `Esc` | clear search filter / clear bulk selection / close picker (context-dependent, first Esc clears state, second Esc closes) |

**Row numbers, absolute and relative** *(added 2026-07-12, corrected same day)*: every row always shows its absolute position, 1-indexed. An options-page setting, **off by default**, additionally shows each row's distance from the cursor *alongside* the absolute number — positioned to its **left**, in a user-configurable color (options-page `<input type="color">`, default pink `#f38ba8`) — rather than replacing it, unlike vim's own `relativenumber`, which swaps the single number column's meaning depending on whether it's the cursor's line or not. Both numbers stay visible together here so `5j`-style counts and `7g`-style absolute jumps are both readable at a glance without needing to toggle anything. Implementation: the color is a `chrome.storage.local` setting (`vimscopeRelativeNumberColor`) applied as a CSS custom property (`--vimscope-relative-number-color`) set on the picker's container element — custom properties inherit through the Shadow DOM boundary, so one `container.style.setProperty(...)` call in `picker.js` themes both the overlay and the popup-window fallback without either needing its own copy of the logic.

**Current-tab indicator** *(added 2026-07-12)*: whichever row corresponds to the browser's actual currently-focused tab gets a small, subtle marker (a colored dot) distinct from the cursor highlight — the cursor (where your `j`/`k` navigation currently is) and "the tab you're actually on right now" are two different things and can be on different rows simultaneously, so both need their own independent visual treatment.

**Known limitation — global shortcut collisions** *(noted 2026-07-12)*: any key combo another extension has registered as a `chrome.commands` shortcut (e.g. Ctrl-D remapped by Dark Reader) is intercepted by Chrome at the browser level before it's ever delivered to the page as a DOM `keydown` — Vimscope's `preventDefault`/`stopPropagation` never even get a chance to run for that combo, and there is no extension API to see or override another extension's registered shortcut. This isn't fixable from inside Vimscope. If a user hits this, the fix is on their end: rebind or clear the colliding shortcut at `brave://extensions/shortcuts`. Not a reason to avoid vim-conventional keys like `Ctrl-d`/`Ctrl-u` by default — just a real constraint worth knowing about.

**Tabs-mode favicons missing entirely on privileged pages** *(fixed 2026-07-12)*: `chrome://` and `chrome-extension://` tabs showed a blank grey placeholder instead of any icon, even though Chrome's own tab strip clearly has one for these pages — `tab.favIconUrl` simply comes back empty for them via the extensions API. Fixed by falling back to the `_favicon` endpoint (`chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + tab.url + "&size=16"`) whenever `favIconUrl` is missing — this queries Chrome's internal favicon database directly by page URL rather than relying on the tab object, which works for any URL scheme, not just http(s), and is exactly what bookmarks mode has used unconditionally for every row since step 6. Hoisted `faviconUrlFor()` out of `createBookmarksPicker` to module scope so both pickers share one implementation. The now-unused `.favicon-placeholder` grey-box CSS (both `overlay.js` and `popup.html`) was removed as dead code — every row now always resolves to some `<img>` source.

**Tabs-mode cursor movement — favicon flicker on failed favicons** *(fixed 2026-07-12)*: `moveCursor`/`jumpTop`/`jumpBottom`/`jumpToRowNumber`/`jumpToActiveTab`/`cycleMatch` (n/N) all called a full `renderList()` on every move, rebuilding every row's markup including its favicon `<img>`. Successful favicons are browser-cached, so this was invisible; rows whose favicon URL had failed to load were not — recreating that `<img>` element re-issued (and typically re-failed) the image request on every single keystroke, which read as a visible redraw specifically on broken favicons. Applied the same fix already used for bookmarks-mode's large-folder lag: none of a row's markup besides the `.active` class and the relative-number text actually depends on `cursor` (favicon/title/url/cut/pending/flash/selected/match state all depend on other, separately-updated state), so all six functions above now go through a lightweight `updateCursor(prevCursor)` that touches only those two things directly, leaving every row's favicon `<img>` untouched by cursor movement. `jumpToNearestMatch()` (used right after committing a `?` regex search) is the one exception — it still does a full `renderList()`, since it runs exactly when `matchIds`/`matchRanges` have just changed and every row's `.match` highlighting genuinely needs reapplying, not just the cursor. `toggleSelected()` (`Space`) also still does a full `renderList()` for the same reason — it changes `.selected` state and the status bar's selection count, not just cursor position — with the cursor advance folded into that same render rather than a separate update.

### Remappable in-picker keymap *(planned, not yet built — requested 2026-07-12)*

Distinct from `keybindings.html`'s existing global bare-key remapping (which only covers the three page-wide triggers — open tabs/search/bookmarks — on the content-script experiment branch). This is about making the vim-style keys *inside* the picker itself user-configurable: `j`/`k`/`gg`/`G`/`dd`/`yy`/`D`/`p`/`P`/`x`/`u`/`Ctrl-r`/etc., all ~30 of them across both modes.

**Performance**: negligible. A `keymap[event.key] → actionName` lookup, then dispatch on `actionName`, costs nothing meaningful next to the DOM work already happening per keystroke (see the render-vs-updateCursor split above, which is where the actual cost lives). Remapping is not a reason to avoid this.

**The real cost is architectural, not runtime.** Both `handleKey` implementations (tabs-mode and bookmarks-mode, in `picker.js`) are currently a `switch (event.key)` over literal characters, interleaved with a few small state machines — the `pendingOperator`/`pendingOperatorCount`/`pendingOperatorG` chain that composes `d`/`y` with `d`/`y`/`g`/`j`/`k` for `dd`/`dgg`/`d5j`/etc., and the `pendingG` chord timer for `gg`. Doing this well means:

- **Separating actions from keys.** Every `case "j":` becomes an action name (`moveDown`) resolved through a user's keymap, not a literal character check. Mechanical but touches both `handleKey` functions end to end.
- **Deciding what a "binding" is.** Is `dd` one atomic binding (its own action name), or does the operator+motion grammar become generic — an *operator* key (`d`) composing with any *motion* key (`j`/`k`/`gg`/`5j`), the way vim itself treats `d` + any motion, including ones Vimscope doesn't hardcode today? The generic version is more powerful and more "actually vim," but is a different, larger piece of engineering than paper over the existing hardcoded `dd`/`d{n}j`/`d{n}k`/`dgg` cases with a lookup table.
- **Collision handling.** Two actions bound to the same key needs a defined behavior (reject at save time vs. last-wins), and remapping has to coexist with search-mode's own near-total claim on the alphabet (typing a filter query) without letting a remapped normal-mode key leak into text entry.
- **Two separate keymaps** (tabs mode, bookmarks mode) or one shared one — bookmarks mode doesn't have `dd`/`yy`/bulk-select yet (staged editing is §4's Bookmarks-mode section / step 7), so a shared keymap has to tolerate "this action doesn't apply in this mode" gracefully.

**Recommendation**: scope this as its own build step, after step 7 (bookmarks staged editing) rather than folded into it — remapping bookmarks-mode actions that don't exist yet is premature. Worth designing the action-list and the keymap data model (a `chrome.storage.local`-backed `{ actionName: key }` map per mode, plus a settings-page editor, likely modeled after `keybindings.html`'s existing single-key-input pattern) before writing dispatch code, the same way step 7's staged-diff layer is called out for its own isolated design-and-test pass in §12.

### Tabs mode — window scoping *(resolved)*

Default: the picker lists only the tabs of the currently focused window (the launch window) — not every tab across every window. This is window-scoped by default, with an opt-in toggle for the broader view.

**All-windows toggle:** a keybindable action — **`Ctrl-o`** *(resolved 2026-07-12, changed from the originally proposed `Ctrl-w` to avoid muscle-memory collision with the OS/browser "close window" convention; rebindable in the options page, stored as a setting rather than a `chrome.commands` entry since it only needs to work while the picker itself has focus)* — switches the list to show tabs from every open window, grouped under a header row per window. The toggle state persists as a setting (`chrome.storage.local`) so it's remembered next time the picker opens, in addition to being flippable live within a session.

**Window numbering:** in all-windows view, each window's header is labeled with a number 1–9, assigned in window order (the launch window is 1; the rest follow in whatever order `chrome.windows.getAll()` returns them in). Deliberately capped at 9 and never using 0 — more than 9 windows isn't a realistic case to optimize for, and 0 stays reserved for "insert new tab at the very start" (§ Insert-family below), so there's no collision.

**Window jump:** while in all-windows view and NORMAL state, **`Ctrl-<N>`** or **`Shift-<N>`** (1–9) moves the cursor directly to that window's header row in the list — a fast jump-to-section, not an activate action. *(Changed 2026-07-12 from the originally proposed bare `1`–`9` — bare digits are now used as a count prefix for `j`/`k` and `<N>g`/`<N>G` row-jump in tabs mode (§ shared keybindings), so window-jump needs a modifier to stay unambiguous. Exact choice of `Ctrl` vs `Shift` still open — pick whichever tests better once this step is actually built.)*

**`dd` on a window header — close the whole window:** when the cursor is resting on a window's header row (not an individual tab row), `dd` closes that entire window (`chrome.windows.remove(windowId)`), all its tabs at once. This is a separate action from `dd` on a tab row (§ above) — headers and tab rows are different row types with different `dd` behavior.

**`x` does nothing on a window header:** `x` is scoped to individual tab rows only; pressing it while the cursor is on a header row is a no-op. Only `dd` can close a whole window.

**Undo for whole-window close:** log this as its own `window_close` action-log entry (§7) capturing every tab's url/index/pinned state at close time, so `u` can restore the entire window in one step (`chrome.windows.create({ url: [...] })` recreates it with all tabs at their original order).

**Drilling into a window from its header (`Enter`) and back out (`h`)** *(resolved 2026-07-12)*: while in all-windows view, pressing `Enter` on a window's header row switches the picker out of all-windows view and into single-window view scoped to *that* window — i.e. the list collapses to just that window's tabs, headers disappear, same flat rendering as the default single-window view. This reuses the ranger/lf `l`-descends-into/`h`-goes-back-up metaphor that bookmarks mode already uses for folders (§4, Bookmarks mode), applied here to window scope instead of folder depth:

- `Enter` on a header row → drill in: display scope becomes that window's tabs, all-windows view turns off, cursor resets to the top of the (now single-window) list.
- `h`, while in **any** single-window tabs view (whether it's the original default launch-window view or a view you drilled into from a header) → back out: all-windows view turns back on, headers reappear, and the cursor jumps back to the header row of the window you were just viewing.
- This is state-equivalent to the `Ctrl-o` toggle, not a separate mechanism: internally the picker tracks one `allWindowsView` boolean and one `displayedWindowId` (which window's tabs are shown when `allWindowsView` is off, defaulting to the launch window). `Enter` on a header sets `displayedWindowId` to that window and turns `allWindowsView` off; `h` and `Ctrl-o` both just flip `allWindowsView` back on without touching `displayedWindowId`, so toggling back single-window afterward (via another header `Enter`, or `Ctrl-o` again) returns you to whichever window you were last looking at. Only the `allWindowsView` boolean is the persisted setting (as in the `Ctrl-o` entry above) — `displayedWindowId` is session-only and always starts back at the launch window on a fresh picker open.
- `h` is otherwise unused in tabs mode (unlike bookmarks mode, tabs have no folder concept for `h` to mean "go up" in the usual sense), so this binding doesn't collide with anything else in tabs mode. It's scoped to tabs mode only — bookmarks mode's `h` (go up one folder level) is unaffected.

### Tabs mode — mode-specific

| Key | Action |
|---|---|
| `Enter` or `l` | on a tab row: jump to & activate that tab (closes picker) — or, if there is a pending-close tab waiting on a replacement pick and the list is otherwise empty, see the "empty-list fallback" below. On a window-header row (all-windows view only): drill into that window's single-window view instead of activating anything — see "Drilling into a window" above |
| `h` | while in single-window view (default launch-window view, or a view drilled into from a header) — switches to all-windows view, cursor lands on the header of the window just viewed. Same effect as `Ctrl-o` toggled on. See "Drilling into a window" above |
| `x` | close current row (or bulk selection) — shares the active-tab-of-launch-window exception with `dd` (see below); on any non-active-tab row, closes immediately with no cut buffer |
| `dd` | context-sensitive close vs. cut-to-move — see below |
| `D` | close every row from the cursor to the **end of the currently visible list**, inclusive of the cursor's own row — see "Range close (`D`)" below *(added 2026-07-12 — see §9)* |
| — | No confirmation step (except the active-tab exception below) — every action applies immediately |

**Range close (`D`)** *(specced and implemented 2026-07-12)*: mirrors vim's own `D` (delete-to-end-of-line) applied to rows instead of characters — closes the cursor's row and everything below it in the currently visible list (respecting an active filter, i.e. operates on `visibleTabs[cursor..end]`, same scope as every other mutation in this doc).
- **Interacts with the active-tab-of-launch-window exception exactly like a bulk `dd`/`x` would**: every non-active tab in the range closes immediately; if the range happens to include the launch window's active tab, that one specific tab still goes through the normal pending-close-until-replacement flow (§4 above) rather than closing outright — `D` doesn't bypass that safety, it just closes everything else in the range immediately and leaves that one tab pending, same as it would if you'd `dd`'d it individually. It's also placed in the cut buffer, so `p`/`P` can resolve it as a move instead.
- **Logs as a single undo entry**, not one entry per closed tab — mirrors the `window_close` precedent (§7: "recreates the window with all its tabs... in one step") rather than requiring N separate `u` presses to restore N tabs. Implementation: `vimscope:close_tabs` / `materialize_tabs`+`remove_tabs_by_id` — see §9 for the full mechanism (shared with bulk `x`/selection close).
- **No confirmation prompt**, consistent with every other tabs-mode mutation being immediate — even though this can close many tabs in one keystroke. The single-undo-entry design above is what makes "immediate, no confirm" acceptable here: one `u` press fully reverses it regardless of how many tabs were in range.

**Active-tab-of-launch-window exception** (shared by both `dd` and `x`): the picker tracks which `windowId` it was launched from and which tab is that window's real, currently-active tab (live via `chrome.tabs.query`, independent of whether the picker window itself currently has OS focus). Whenever either `dd` or `x` targets that specific tab, it does not close immediately — it's marked pending-close, and the user must then Enter/`l` a different row to pick the replacement active tab before the original actually closes. This exception applies only to that one tab in that one window; every other row in every other window closes immediately and normally with either key, no exception.

- On a row that is **not** the launch window's active tab: `dd` performs a cut (see §5 — stores the tab reference in the paste buffer, doesn't close it, `p` elsewhere moves it via `chrome.tabs.move`), while `x` performs an immediate hard close (`chrome.tabs.remove`, no buffer).
- On the row that **is** the launch window's active tab: both `dd` and `x` trigger the same pending-close-until-replacement flow — **and** now also populate the cut buffer, so `p`/`P` can reposition that tab immediately instead of forcing the close-and-replace flow (§5).

**Settings: "keep picker open after activating a tab"** *(added 2026-07-12, display-type-locking behavior fixed same day)*: a new options-page checkbox, default **off** (current/original behavior — `Enter`/`l` activates the target and closes the picker so you can start interacting with the page right away). Turned on, `Enter`/`l` instead re-opens the picker on the tab you just switched to, so you can keep navigating with vim motions across multiple activations until you explicitly `Esc`/`q` out. Implemented as a `chrome.storage.local` boolean (`vimscopeKeepOpenAfterActivate`), read once per picker session.

- **Display type is locked across a chain of reopens.** The picker's display type — floating Shadow DOM overlay vs. a separate popup window (§1) — is decided per-tab based on whether content-script injection succeeds there. Naively re-running the normal open-picker logic on each reopen let the display type flip mid-session (overlay on one tab, popup on the next, back to overlay after that) as you activated your way through a mix of normal and restricted pages — jarring, and not what "keep it open" should feel like. Fixed: the reopen path (`background.js`'s `reopenPicker`, distinct from the hotkey's own `openPicker`) is told which display type the *current* picker instance is using (`overlay.js`/`popup.js` pass `displayType: "overlay"`/`"popup"` into `createPicker`, threaded through the activate/finalize messages) and only tries that one — no cross-type fallback. If the new tab can't support the locked-in type (e.g. you were in overlay mode and the destination is a restricted page), it just doesn't reopen at all, rather than silently popping a window instead. The user has to hit the hotkey again on that tab if they still want Vimscope there, which then behaves like any fresh open (normal overlay-with-popup-fallback).
- Minimal `options.html`/`options.js` shipped now specifically to make this setting reachable — the rest of the options page (bookmark start folder, bulk-open strategy, recently-deleted) is still step 8.

**Settings: "start cursor on the active tab"** *(added 2026-07-12)*: a `chrome.storage.local` boolean (`vimscopeCursorStartOnActiveTab`), default **on** — opening the picker places the cursor on whichever row is the browser's actual current tab (see "Current-tab indicator," § shared keybindings) rather than always on row 1. Turn it off to always start at the top of the list instead. Read once at picker-open time; only affects the *initial* cursor position, not any of the mid-session jump keys (`gg`/`G`/`<N>g`/`-`, all still work normally regardless of this setting).

**Empty-list fallback:** if the pending-close tab described above is the only tab left in the launch window (everything else in that window was already closed in this session), there's nothing to Enter/`l` onto as a replacement. In that case, Enter/`l` instead creates a new tab pointed at an extension-owned blank page — not Chrome's default New Tab Page — then finalizes the close of the original pending tab. See "Extension-owned blank page" below for why and how. This fallback is scoped to the launch window only, since it's the only window with pending-close/exception tracking in the first place; closing every tab in any other window behaves like normal Chrome (the window just closes once its last tab does), which is the behavior you want when you have other windows open.

**Extension-owned blank page:** `chrome://newtab/` is a Chrome-internal page that content scripts can't run on, and it doesn't feel "part of" the extension. So any time the extension itself creates a genuinely blank tab — currently, only the empty-list fallback above — it should point at a bundled `blank.html` (extension page, plain black background) instead of leaving `url` unset: `chrome.tabs.create({ windowId, active: true, url: chrome.runtime.getURL("blank.html") })`. Immediately after that tab is created, also reopen the tabs-mode picker window automatically, so the user lands on the black page with the picker already open rather than having to hit the hotkey again. This behavior is scoped specifically to extension-created blank tabs; it does not touch or override Chrome's real New Tab Page for normal Ctrl+T usage, which is a different, much bigger ask (`chrome_url_overrides.newtab`) that wasn't requested and isn't in scope.

### Insert-family — typing a new URL directly

| Key | Action |
|---|---|
| `i` | INSERT mode: type a URL/search query; Enter replaces the currently-hovered/focused tab's destination in place (`chrome.tabs.update(tabId, { url })`) |
| `I` | INSERT mode: type; Enter opens a new tab inserted immediately before the hovered row (`chrome.tabs.create({ url, index: hoveredIndex })`) |
| `a` | INSERT mode: type; Enter opens a new tab inserted immediately after the hovered row (`index: hoveredIndex + 1`) |
| `A` | INSERT mode: type; Enter opens a new tab appended at the very end of the tab strip |
| `0` | INSERT mode: type; Enter opens a new tab inserted at the very start of the tab strip (`index: 0`) |
| `$` | INSERT mode: type; Enter opens a new tab inserted at the very end — functionally identical to `A`; both are included since it mirrors vim's own `0`/`$` (line start/end) convention alongside the `a`/`A` (append) convention, and supporting both costs nothing |

All six enter the shared INSERT state (§3): a text field appears, Esc cancels back to NORMAL without opening/changing anything, Enter submits.

**Input parsing:** if the typed text parses as a domain/URL — matches a hostname pattern (`word.word...`, optionally with a path, optionally with an explicit `http://`/`https://` scheme) and contains no spaces — navigate directly to it (prepending `https://` if no scheme was given), e.g. `youtube.com` → `https://youtube.com`. Otherwise — most notably, anything containing a space, like `how to walk a dog` — treat it as a Google search and navigate to `https://www.google.com/search?q=` + the URL-encoded text.

**fzf-style suggestion preview:**

- `Ctrl-p` toggles a suggestions panel beneath the INSERT text field, fuzzy-matched against browser history (`chrome.history.search`) and bookmarks as you type. Chosen over a plain letter since letters are actively being typed into the field. *(kept as proposed, 2026-07-12)*
- `Ctrl-j` / `Ctrl-k` move the highlight down/up through the suggestion list — plain `j`/`k` aren't usable here since they're just characters being typed.
- Enter opens the highlighted suggestion if the panel is open and something is highlighted; otherwise it submits the literally-typed text per the parsing rule above.
- Suggestions are also directly clickable with the mouse, since this is a real DOM in a real window, not a canvas/overlay trick.

### Bookmarks mode — mode-specific

| Key | Action |
|---|---|
| `l` | if folder: descend into it; if bookmark: open it |
| `h` | go up one folder level (back toward root) |
| `Enter` | if folder: open all bookmarks inside (respecting memory-saving/cached setting); if bookmark: open it |
| (auto) | while hovering a folder, show a preview pane (right-hand column) listing its contents one level down — ranger-style |
| `:w` | save changes (commit pending moves/deletes to the real bookmark tree) |
| `:wq` | save and close |
| `:q` | close without prompting if no pending changes; warn if there are unsaved changes |
| `:q!` | discard pending changes and close |

Bookmarks-mode uses a staged diff — edits (moves, deletes, pastes) accumulate in a local shadow tree and are only applied to the real `chrome.bookmarks` tree on `:w`/`:wq`. `:q` with a non-empty diff should warn before discarding; `:q!` discards without asking. This is the single biggest complexity driver in the project — build and unit-test the diff/patch layer in isolation (§12, step 7) before wiring it to keys.

**Starting folder** *(resolved 2026-07-12)*: fixed options-page setting, not a per-invocation choice. Default is the bookmarks root; changeable on the options page. No context-menu "open in folder X" entry point.

**Implementation, step 6 (read-only tree browsing)** *(2026-07-12)*:
- Built as a genuinely separate implementation (`createBookmarksPicker`, alongside the tabs-mode `createPicker`) rather than shoehorned into the tabs-mode state machine — the data model (descend/ascend a tree) and the actions that make sense on it (none of `dd`/`x`/`yy`/undo/search apply yet) are different enough that sharing one `handleKey` would mostly have been mode-checks. `createPicker` just branches to it immediately when `mode === "bookmarks"`.
- **Whole tree fetched once**, via a new `vimscope:get_bookmarks` message wrapping `chrome.bookmarks.getTree()`, rather than fetching per folder as you navigate — a bookmarks tree is small enough (even a heavy user's is at most a few thousand nodes) that one round-trip up front is simpler and more responsive than a request on every `h`/`l`. All tree-walking (descend/ascend/preview) happens client-side against that one snapshot.
- **Navigation**: `folderStack` (root → ... → current folder) tracks the descent path; `l` on a folder pushes it and resets the cursor to the top, `h` pops and restores the cursor onto whichever folder you just came *from* (ranger's own "remember where you were" convention) rather than always resetting to row 1.
- **Preview pane**: shows the cursor row's folder contents one level down, live as the cursor moves — exactly the spec's "(auto)" row. A bookmark under the cursor shows its URL instead; an empty folder says so.
- **Favicons**: bookmark rows resolve icons via `chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + encodeURIComponent(url) + "&size=16"`, per §2's note — this works for bookmarked URLs whether or not they're currently open in a tab, unlike `tab.favIconUrl` (tabs-mode's approach), which only exists for actually-open tabs.
- **Opening bookmarks reuses `vimscope:create_tab`**, extended with an optional `active` flag (existing tabs-mode callers never set it, so they're unaffected) — a single opened bookmark activates its new tab (matching a normal click); `Enter` on a folder recursively collects every bookmark under it and opens them all inactive, using the **"normal" open strategy only** (§8's default — real, fully-loaded tabs, no discard trick). The other three load strategies (memory-saving/full-load-discard/cached) are step 9.
- Not yet built: staged editing (`:w`/`:wq`/`:q`/`:q!`, step 7), the configurable default-start-folder option (step 8's options page), and the deleted-bookmark safety net (also step 8).

**Navigation parity + large-folder performance** *(resolved 2026-07-12, experiment branch)*: brought bookmarks-mode navigation up to full parity with tabs mode — count-prefixed `j`/`k` (e.g. `5j`), `<N>g`/`<N>G` absolute jump, `Ctrl-d`/`Ctrl-u`, and absolute/relative row numbers (reusing tabs mode's `RELATIVE_NUMBERS_KEY`/`RELATIVE_NUMBER_COLOR_KEY` settings and CSS classes verbatim). Also fixed a real lag bug reported on a 747-item folder: `render()` was rebuilding the entire row list — including every favicon `<img>`, hundreds of them — on every single cursor keystroke, which is O(n) work for what's conceptually a 1-row change. Split into a full `render()` (folder navigation, initial load — the children set actually changed) and a lightweight `updateCursor(prevCursor)` (toggles the `.active` class on just the two affected row elements, re-renders only the preview pane and status line) used by all cursor-movement functions. `updateCursor` falls back to a full `render()` when relative numbers are on, since that mode changes every row's displayed number on every move, not just which row is active. *(Superseded the next day — see below; the relative-numbers fallback was removed once the real remaining bottleneck was found.)*

**747-item folder still sluggish after the render/updateCursor split** *(fixed 2026-07-13, experiment branch)*: two distinct remaining issues, reported together but with different causes.
- **Opening the folder was slow regardless of cursor movement.** Root cause: building 747 rows means requesting/decoding 747 favicon `<img>`s essentially at once — the DOM node creation itself is cheap, the image loads aren't. Initially fixed by adding `loading="lazy"` to every favicon `<img>` — *(superseded the next day, see below; native lazy loading turned out to be unreliable in this specific context)*.
- **Rapid `k`/`j` presses visibly "dropped" intermediate highlights in the large folder, but never in small ones**, even though the same number of rows are ever visible on screen either way. Root cause: `updateCursor()` and `updateRelativeNumbers()` (the latter already reworked once, same day, to update text in place instead of falling back to a full `render()`) still did a fresh `querySelector`/`querySelectorAll` over the *entire* rendered list on every single keystroke to find the rows to touch — that DOM-search cost scales with total folder size, not with what's on screen, so it was sub-millisecond in a 20-item folder and expensive enough in a 747-item one to make the synchronous keydown handler occasionally run long enough for the browser to coalesce/skip a paint. Fixed by caching every row element (and, when relative numbers are on, each row's number `<span>`) in a plain array (`rowEls`/`relativeSpanEls`) once per full `render()`/`renderList()` — `listEl.children` at that point *is* exactly the ordered row elements, no query needed even to build the cache. Cursor movement now does array-index lookups (`rowEls[cursor]`), never a DOM search, so cost is now independent of folder size. Applied identically to tabs mode's `renderList()`/`updateCursor()`, which had the same latent issue (invisible there so far only because tab counts are typically small).

**`loading="lazy"` replaced with a self-managed favicon loader** *(fixed 2026-07-13, experiment branch)*: `loading="lazy"` turned out to be the wrong tool here — in tabs mode specifically, it caused a real regression (most favicons stuck permanently on the browser's broken-image glyph, and general input responsiveness noticeably worse than bookmarks mode, presumably from whatever background work the browser was doing trying and failing to resolve loading state for images inside a `position: fixed` content-script Shadow DOM overlay). Removed entirely from tabs mode — eager `<img src>` again, same as before this branch's favicon work; tab counts are small enough that this was never the actual bottleneck there.

Bookmarks mode's main list (where the bottleneck is real) replaced it with a self-managed loader instead of just reverting:
- `iconHtmlLazy()` (main list rows only — the preview pane keeps the original eager `iconHtml()`, since it's already capped at `previewMaxItems`) ships each row with a blank 1×1 transparent-GIF placeholder `src` and the real favicon URL parked in `data-favicon-src`.
- `setupFavicons()`, called once per full `render()`: immediately (eagerly, synchronously) loads the real icon for the first and last `FAVICON_PRELOAD_EDGE` (30) rows — top, because that's on screen at open; bottom, specifically because `G`-to-the-end is a common way to enter a large folder, and without this its icons would otherwise only start loading *after* the jump, trickling in visibly. Every other row is handed to a single reused `IntersectionObserver` (`root: listEl`, `rootMargin: "150% 0px"`) that loads a row's icon once it's within about one and a half viewports of viewing distance.
- **Idle background fill**: once the folder has sat untouched for `FAVICON_IDLE_DELAY_MS` (900ms) — reset on every keypress via `scheduleIdleFill()` at the top of `handleKey` — `runIdleFillBatch()` starts loading whatever's still unloaded, `FAVICON_IDLE_BATCH` (40) rows at a time with a short `setTimeout` between batches, until the whole folder is warm. A resumed keypress cancels the pending batch immediately, so this never competes with active navigation, only fills in genuinely idle time. This is what makes "sit in the folder for a bit, then everything is instant" happen automatically rather than only as a side effect of having already scrolled everywhere.

**Two more root causes found after the favicon-loader fix, both applying to both modes** *(fixed 2026-07-13, experiment branch)*:
- **Relative-number updates still scaled with total list size**, just like the favicon rebuild had — `updateRelativeNumbers()` wrote to every row's number span on every cursor move, not just the visible ones, so it stayed cheap-but-nonzero per row and added up across hundreds of rows even though a relative number is only ever useful while its row is on screen. Fixed by computing the current scroll viewport (`listEl.scrollTop`/`clientHeight` divided by a row's `offsetHeight`) and only updating spans within that range plus a small buffer (15 rows) for scroll smoothness — cost is now bounded by viewport size, not list size, matching `renderPreview()`'s and the favicon loader's existing "only pay for what's visible" approach. Must run after `scrollActiveIntoView()`/`scrollIntoView()` so the viewport math reflects the post-scroll position, not the pre-move one — the two calls were reordered accordingly in both modes.
- **Tabs-mode cursor highlighting was visibly slower to update than bookmarks mode's**, independent of favicon or relative-number costs. Root cause: `.row { transition: background-color 0.25s ease; }` — added long before `updateCursor()` existed, when *every* row-state change (including `.active`) went through a full `renderList()`/`render()` rebuild — was still present on `.row` in both `overlay.js` and `popup.html`. A CSS transition only ever animates a property change on a *persisting* DOM node; since every row state except `.active` is still applied via full HTML rebuild (destroying and recreating the node, so nothing animates regardless of this rule), and `.active` is the one state that's been toggled live via `classList` since the render/updateCursor split, this rule had become — unnoticed until now — a 0.25s fade specifically and only on the cursor highlight itself, in *both* pickers. It had already been scoped away for bookmarks mode's `.bm-list .row` specifically (see the "cursor highlight feeling delayed" entry above) without realizing the same fix belonged on tabs mode's `.list .row` too, and without realizing the rule was dead weight everywhere else. Removed the transition entirely (and the now-unnecessary bookmarks-only override with it) — nothing else ever relied on it.

**Entering/leaving a large folder (`l`/`h`) still slightly delayed vs. an equivalently-drawn 20-item folder** *(fixed 2026-07-13, experiment branch)*: even after the previous round of fixes, `l`-into and `h`-back-out-of the 747-item folder had a small but noticeable lag that smaller folders never showed, despite the same number of rows ever being on screen either way — the user's own diagnosis, confirmed correct: `render()` was still doing real per-row work for rows nowhere near the viewport *before* the browser got a chance to paint what was already fully ready to show. Two remaining O(n) passes, both happening synchronously inside `render()`:
- `relativeSpanEls` was eagerly populated with a `querySelector` per row for the *entire* folder, even though `updateRelativeNumbers()` (previous fix) only ever reads the visible-viewport subset of it. Changed to a lazily-populated cache: `render()` now just allocates `new Array(rowEls.length)` (cheap — no DOM work at all), and a new `getRelativeSpan(i)` helper resolves-and-caches a row's span on first actual request. Since only viewport rows ever get requested, the folder-wide `querySelector` pass is gone entirely, not just deferred.
- `setupFavicons()` handed every non-edge row to the `IntersectionObserver` synchronously — another `querySelector` per row, this time for hundreds of rows that aren't near the viewport at all. Split into two phases: the cheap, `FAVICON_PRELOAD_EDGE`-bounded edge-loading pass (unchanged, still synchronous — those rows genuinely need to start loading immediately) and the folder-size-scaling "observe everything else" pass, which is now deferred via a double `requestAnimationFrame` (fires after the browser's next paint) rather than blocking `render()`'s return. Re-checks `rowEls !== generation` (a snapshot of the array reference taken at schedule time) before touching anything, in case the folder changed again before the deferred pass got a chance to run.

Both fixes are the same underlying principle applied twice: work that only matters for on-screen rows should either be lazily bounded to what's actually requested, or explicitly deferred past the next paint — not done eagerly for the whole list just because the list happens to all exist in the DOM already. The remaining `setHTML()`/HTML-string-build cost in `render()` is unavoidable without true list virtualization (rendering only near-viewport rows as real DOM at all, not just deferring their secondary setup) — not pursued here as disproportionate to the residual lag once the two passes above were fixed.

**Deleted-bookmark safety net:** in addition to the staged-diff's own in-session undo, keep a 7-day rolling backup of committed bookmark deletions (i.e. things removed via a `:w` that actually hit the real tree) — a simple `chrome.storage.local` list of `{ title, url, parentPath, deletedAt }` entries, pruned of anything older than 7 days on each save. Surface this as a small "Recently Deleted" view in the options page (list + a "restore" button that re-creates the bookmark via `chrome.bookmarks.create`) rather than building it into the modal keybinding surface — it's a safety net, not a workflow you should need often.

## 5. Yank / Paste Semantics

- **Tabs mode:** `yy` copies the tab's URL to an internal clipboard object **and** writes it to the real OS clipboard *(resolved 2026-07-12 — `navigator.clipboard.writeText`, so a yanked tab URL can be pasted into Slack/etc, not just within Vimscope)*; `p` (with nothing pending from a `dd`-cut) opens a new tab with the yanked URL, inserted directly **after** the cursor row — `P` inserts directly **before** it instead *(added 2026-07-12)*. Reordering/moving an existing tab is handled by `dd` + `p`/`P` directly, per the context-sensitive `dd` behavior in §4 (Tabs mode) — no separate cut key needed.
- **Pasting a moved (cut) tab — index math** *(fixed 2026-07-12)*: `p`/`P` must land the moved tab immediately after/before the cursor row regardless of which direction the moved tab is coming from. `chrome.tabs.move`'s `index` parameter is resolved *after* the tab is removed from its old slot, so passing the cursor row's raw pre-move index landed in different places depending on whether the source tab was before or after the cursor — that was the original bug ("p pastes based on the direction you're coming from"). Fixed by computing the move target server-side in `background.js`, from freshly-queried indices of both the moving tab and the cursor's tab, adjusting for the pre-move/post-move index shift explicitly, rather than trusting a client-computed raw index.
- **Pasting the active/focused tab's cut** *(added 2026-07-12)*: `dd`/`x` on the launch window's active tab (§4, active-tab-of-launch-window exception) now *also* populates the cut buffer, not just the pending-close marker. This lets you `p`/`P` it to reposition it elsewhere in the tab strip immediately — repositioning the currently-focused tab doesn't navigate away from it or otherwise disrupt anything, so there's no reason to force it through the pending-close-and-replace ceremony. Pasting it this way resolves/cancels the pending-close (you've chosen "move" over "close"); picking a *different* row via `Enter`/`l` still finalizes the close as before. Only one resolution wins — whichever happens first.
- **Bookmarks mode:** `yy` copies the bookmark node(s) (by id, deep-copied metadata) — internal only, no OS clipboard mirroring for bookmarks; `p`/`P` pastes a copy of that node into the currently open folder before/after the cursor position — duplicate. `dd` (delete, staged) + `p`/`P` similarly doubles as cut/move within the staged diff.
- The paste buffer holds either a yank-copy or a pending `dd`-cut at a time, not both — a fresh `yy` or `dd` replaces whatever was previously in the buffer. Pasting does **not** clear the buffer afterward (matches vim's own register behavior) — repeated `p` re-pastes the same yank as another duplicate, or re-moves the same cut tab to wherever the cursor currently is.
- **`dd`/`x` on a non-active tab is delete-on-exit-if-unpasted** *(confirmed/tightened 2026-07-12)*: cutting a non-active-tab row doesn't close it immediately, but it isn't a no-op either — if the picker closes (via `Enter`/`l` navigating elsewhere, or `Esc`/`q`) while that cut tab was *never* pasted anywhere via `p`/`P`, it gets closed at that point, exactly as if you'd pressed `x` on it. Pasting it at least once (even just to reposition it) marks it resolved and exempts it from this — the tab was relocated, not abandoned, so exiting afterward doesn't also close it. This does **not** change the active-tab-of-launch-window exception's own behavior at all (still: pending-close until a replacement is picked, cancel by re-picking the same row, or `p`/`P` to resolve as a move instead) — that flow explicitly clears its own buffer entry before this rule would ever see it, so the two mechanisms never collide.

## 6. Search / Filter

- Filter runs against `title + " " + url` per row.
- Use a lightweight fuzzy-subsequence scorer (fzf-style: contiguous match ranked highest, gaps penalized) — a ~40-line function, no dependency needed.
- After a search, add a convenience: bulk-select-all-matches (`Ctrl-a` while in an active filter) so "delete all matching" or "copy all matching URLs" is a `/searchterm` → `Ctrl-a` → `dd` (or `y`) flow, rather than requiring manually Spacing through every match.

**Implementation, step 4** *(2026-07-12)*:
- `/` opens a small search bar (a real `<input>`, not hand-rolled key capture, so text editing — backspace, cursor movement, etc. — is free) and filters **live** as you type, fzf-style — the list actually narrows to matches (not just highlights them), re-sorted by score, cursor jumping to the top (best) match on every keystroke. This is a deliberate reading of "fzf-style" over the alternative (vim's own `/`, which never removes non-matching lines) — matches the Telescope/fzf framing used throughout this doc better than vim's literal behavior would.
- `Enter` commits the currently-typed query as the active filter and returns focus to the picker; `Escape` (while typing) discards the in-progress edit and reverts to whatever filter was active *before* this `/` press — not necessarily empty, since re-opening `/` on an already-filtered list pre-fills the input with the current query for refinement.
- The fuzzy scorer (`fuzzyScore` in `picker.js`) is a ~20-line case-insensitive subsequence matcher: query characters must appear in the haystack in order; contiguous runs accumulate an increasing per-character bonus (rewarding tight matches over scattered ones), any gap resets the run counter. Returns no-match (filtered out) if the query isn't a subsequence at all.
- `n`/`N` cycle the cursor through the currently visible rows (all of which are matches, when a filter is active) — with **wraparound** (last → first, first → last), unlike `j`/`k`'s clamp-at-the-ends behavior. This is what gives `n`/`N` a genuinely distinct job from `j`/`k` even though, once the list is already narrowed to matches, moving "to the next match" and "moving down one row" are the same operation — the wraparound is the differentiator, and doubles as vim's own search-repeat convention.
- `Ctrl-a` selects every currently-visible row into a `Set<id>` (only does anything when a filter is actively committed, per spec) — full bulk-`dd`/`yy` wiring and the manual `Space` toggle are step 5, but the selection mechanism, its `Set<id>` persisting across filter changes/clears, and its own `.selected` row indicator (a purple left-edge accent, distinct from the cursor highlight, current-tab dot, pending-close outline, and cut styling — all of which can coexist on the same row) are built now since `Ctrl-a` needs somewhere to put its results.
- `Esc`/`q`'s "first press clears state, second press closes" now checks, in order: an unresolved pending-close (existing, tabs-mode-only) first, then filter+selection together (cleared in the same press, per the shared-keybindings table listing them together rather than requiring separate presses for each), then actually closes.

**`?` — vim-regex search, added as the fuzzy `/`'s complement** *(2026-07-12)*: `/` and `?` share the same search-bar UI and state machine, but differ in what "search" means, deliberately:
- `/` (fuzzy, fzf-style, as above) **narrows** the list to matches, re-sorted by score.
- `?` (regex, vim-style) does **not** narrow anything — the full list stays exactly as-is, matches are just marked (a `matchIds: Set<tabId>`, computed via a plain JS `RegExp(pattern, "i")` against `title + " " + url`, re-tested on every keystroke) and highlighted (matching rows' title/url render in green). This is a direct mirror of real vim's `/pattern` search, which never deletes non-matching lines either — it's the deliberate opposite of `/`'s narrowing, which is what makes them an actual complementary pair rather than two ways of doing the same thing.
- Committing a regex search (`Enter`) jumps the cursor to the nearest match starting from (and including) wherever the cursor currently sits, mirroring vim's own `/pattern<Enter>` — it does not always jump back to row 1.
- An invalid/incomplete regex (e.g. an unclosed bracket while still typing) is caught and treated as zero matches, with an "invalid regex" status message, rather than throwing.
- `n`/`N` and `Ctrl-a` both had to become **match-set-aware** rather than assuming "everything visible is a match" (true only for `/`, never for `?`): `n`/`N` now skip over non-matching rows (essential for `?`, where most rows usually aren't matches) instead of just wraparound-cycling every visible row; `Ctrl-a` selects `matchIds` specifically rather than all of `visibleTabs` (which, in regex mode, would otherwise select the *entire unfiltered list*, not just the matches — an actual correctness bug this generalization fixes before it ever shipped narrowly-fzf-only).
- Not a full vim-regex-dialect implementation (no `\v`/`\<`/`\>`/magic-mode handling) — "vim regex style" is interpreted here as "type a real regex pattern, get real regex semantics," using standard JS `RegExp`, not a literal reimplementation of vim's own regex engine. That would be a large, separate undertaking not justified for this tool.
- **Live highlight feedback, and per-character highlighting** *(fixed/added 2026-07-12)*: two related issues found in testing. First, a real bug — the `.match` row-highlight class only checked `committedKind` (the *committed* filter's kind), which doesn't update until `Enter` is pressed, so live typing was never highlighted the first time you opened `?` in a picker session (it only appeared to work once a regex search had already been committed once before, since `committedKind` was left over as `"regex"` from that earlier commit). Fixed by checking whichever kind is *currently active* — `searchKind` (the one being typed) while the search bar is open, `committedKind` otherwise. Second, added: matched rows now highlight the specific matched substring(s) within the title and URL (a distinct color, wrapping every non-overlapping match via a fresh global `RegExp(pattern, "gi")` per field) *in addition to* — not instead of — the existing whole-field green color, so you get both "this row matches" and "here's exactly what matched" at a glance. Computed alongside `matchIds` in `applySearch` as a new `matchRanges: Map<tabId, {title: [[start,end],...], url: [[start,end],...]}>`, consumed only by the renderer.

## 7. Undo System

Chrome/Brave gives no native multi-level undo, so build a custom action log in the service worker:

```
ActionLogEntry = {
  type: "tab_close" | "tab_create" | "tab_move" | "window_close" | "bookmark_move" | "bookmark_delete" | "bookmark_create",
  timestamp,
  inverse: { ...enough state to reverse this exact action... }
}
```

- Tab close → inverse = re-create the tab at its original index, pinned, windowId, and URL. (`chrome.sessions.getRecentlyClosed` can supplement/validate this — it also restores scroll position/history in some cases — but don't depend on it being available/accurate as your only mechanism, since it's a global browser log, not scoped to actions you triggered.)
- Window close (`dd` on a window-header row) → inverse = `chrome.windows.create({ url: [...] })` recreating the window with all its tabs at their original order in one step. See §4 (Tabs mode — window scoping).
- Bookmark ops (staged-diff mode, see §4) → since edits aren't committed until `:w`, "undo" while in bookmarks-mode is just popping your local diff stack — no browser API calls needed until save. Much simpler than undoing already-committed bookmark mutations.
- Keep the log in `chrome.storage.session` (cleared on browser restart, which is the right lifetime for this) — MV3 workers get killed after ~30s idle; in-memory state does not survive that, so use `chrome.storage.session`, not a plain JS variable, for anything you need to undo later.

**Implementation notes, step 3** *(2026-07-12)*:
- The engine actually shipped uses two symmetric entry types — `materialize_tab` (create a tab from stored `{url,index,pinned,windowId}`) and `remove_tab_by_id` (close a specific tab, keeping its metadata around) — plus `move_tab` (carries both `fromIndex`/`toIndex`, picks which one to target based on undo-vs-redo direction). Applying either of the first two types returns the *other* type as the companion entry for the opposite stack, so undo/redo oscillate indefinitely without separate forward/inverse code paths per action kind. `window_close`, `bookmark_*` aren't implemented yet (steps 6–7, 13).
- **Fixed a real bug** where finalizing a pending-close (§4, active-tab-of-launch-window exception) as two separate messages sent from the content script — first "activate the replacement tab," then "close the pending tab" — could silently drop the second message. Activating the replacement tab backgrounds the tab that's *sending* both messages (it's the one hosting the overlay/content-script), and there's no guarantee that tab survives long enough after losing focus to fire the second `sendMessage`. Fixed by consolidating both steps into one atomic `vimscope:finalize_pending_close` background-side operation triggered by a single message, so the close always happens regardless of what becomes of the original tab's content-script context afterward.
- **Fixed a "recreated tab shows a blank row" issue**: a tab recreated by `u` (undo) doesn't have its title/favicon populated the instant it's created — Chrome fills those in as the page loads. The picker now does a follow-up `refresh()` ~400ms after undo/redo completes, so the row fills in on its own instead of requiring a second manual undo press to "see" it.
- **Storage growth over long sessions** *(question raised 2026-07-12; analysis below, decision superseded same day — see next bullet)*: the undo stack was originally left unpruned. Two distinct concerns: *quota* — `chrome.storage.session` has a 10MB quota, each entry is ~300–500 bytes of JSON, so exhaustion would need 20,000+ un-pruned actions in one continuous session, unlikely but not impossible for an extremely long-running heavy-churn session; *per-action latency* — more realistic, since every mutating action reads/rewrites the *entire* stack array, so serialization cost grows with stack size, though still negligible at the scale a personal session would actually reach. Original verdict was "not worth guarding against yet, revisit if it ever actually causes a slowdown."
- **Undo/redo cap: 1000 entries, user-configurable** *(added 2026-07-12, supersedes the "no cap" verdict above)*: both stacks are now capped, oldest-entries-dropped-first, via a `chrome.storage.local` setting (`vimscopeUndoCap`, default 1000) exposed on the options page as a plain number input — the user can raise or lower it. Trimming is a cheap array `splice` (O(entries over the cap), which is normally just 1 once you're at steady-state), so hitting the cap doesn't introduce a latency cliff. 1000 is comfortably past what anyone would realistically want to undo back through, while keeping worst-case storage/serialization cost bounded and predictable regardless of session length.

## 8. Bulk Bookmark-Folder Open — Load Strategy (settings-page choice)

There is no public API to create a tab that opens directly into a discarded/unloaded state for an arbitrary URL — `chrome.tabs.discard()` requires the tab to already exist. Expose four selectable strategies on the options page (`openMode: "normal" | "memory-saving" | "full-load-discard" | "cached"`), default `normal`:

### normal (default)

Just open every bookmark in the folder as a real, fully-loaded tab — `chrome.tabs.create({url, active: false})` for each, batched, no discard trick at all. Safest, most predictable. Fine for small folders; can bog things down for large ones, which is exactly what the other three modes exist to solve.

### memory-saving

Real tabs, loaded once then immediately unloaded — cheapest real option that still results in genuine, independently-refreshable tabs.

- `chrome.tabs.create({url, active: false})` for each bookmark — batch these, don't await serially.
- Call `chrome.tabs.discard(tabId)` immediately after creation rather than waiting for `status === "complete"` — cancels the in-flight load early instead of paying full page-load cost just to throw it away. The tab will show the bookmark's stored title/favicon until actually clicked and reloaded — an acceptable trade for the memory savings.
- Known caveats: `discard()` throws/no-ops on the active tab, pinned tabs, and tabs playing audio — bulk-opened tabs shouldn't be pinned, and the currently-active tab is excluded from the discard pass by definition.

### full-load-discard

Real tabs, fully loaded (so titles/favicons are the live ones, not the bookmark's stored ones), then discarded. Most expensive of the three real strategies — you pay full load cost for every tab before throwing the memory away. Not recommended for large folders; included for completeness/choice.

- `chrome.tabs.create({url, active: false})` for each.
- Listen for `chrome.tabs.onUpdated` with `status === "complete"` (with a max timeout fallback, e.g. 8s, for pages that never fire complete).
- Once complete, `chrome.tabs.discard(tabId)`.

### cached (recommended for large folders)

Lazy placeholder tabs — genuinely zero load cost for anything you don't click.

- For each bookmark, create a tab pointed at a small local extension page: `chrome.tabs.create({ url: chrome.runtime.getURL("lazy.html") + "?target=" + encodeURIComponent(realUrl) + "&title=" + encodeURIComponent(title) + "&icon=" + encodeURIComponent(faviconUrl), active: false })`.
- `lazy.html` renders the bookmark's real title/favicon (via `document.title` and a `<link rel="icon">`, so the tab strip shows the right title/icon) but does no network fetch of the real page — it just sits there.
- Listen for `chrome.tabs.onActivated`; when a lazy tab becomes active, redirect it (`chrome.tabs.update(tabId, { url: realUrl })`) to actually load the real page for the first time.
- Avoids all of `discard()`'s caveats entirely (no pinned/audible/active exclusions to worry about) since nothing was ever loaded to begin with.

## 9. Bulk Select

- `Space` toggles a `Set<id>` of selected rows, independent of cursor position.
- Selection survives filtering (so `/foo` → select 3 → clear filter with Esc → selection is still there) — this is what makes "search, then bulk-delete-all-matches" actually useful as a workflow.
- Any destructive/bulk action (`dd`, `y`) checks `selection.size > 0` first and operates on the full set; otherwise operates on the single row under the cursor.

**Implementation, step 5** *(2026-07-12, content-script-experiment branch)*:
- The single/bulk distinction turned out not to need separate code paths at all: `getActionTargets()` returns the current selection (if non-empty) or just the cursor row, and `dd`/`x`/`yy` were rewritten once, against that, rather than as separate single-row and bulk variants. This only worked cleanly because the yank/cut `buffer` itself was generalized at the same time — from a single `{tabId, url, title}` to `{items: [{tabId, url, title}, ...]}` — so a "buffer of one" and a "buffer of many" are the same shape everywhere they're read (rendering the `.cut` class/marker, `p`/`P`, `finalizeAndClose`'s delete-unpasted-cut-on-exit).
- **Active-tab-of-launch-window exception, bulk-aware**: if the selection (or `D`'s range) includes the launch window's own active tab, only *that* tab is pulled out into the pending-close-until-replacement flow (§4) — every other targeted tab in the same gesture closes immediately as usual. The active tab still lands in the cut buffer too (as a single-item entry), so `p`/`P` can resolve it as a move instead of forcing the close-and-replace ceremony, exactly like a solo `dd`/`x` on it already could.
- **Bulk close is one undo entry for the whole batch**, not one per tab. New paired background.js message/undo-entry types, `vimscope:close_tabs` / `materialize_tabs` + `remove_tabs_by_id`, mirror the existing singular `materialize_tab`/`remove_tab_by_id` pattern (apply → return the companion type for the opposite stack) but operate on an array. The old singular `vimscope:close_tab` message was retired entirely in favor of this — an array of one tab id costs nothing extra and collapses two nearly-identical code paths into one. (`materialize_tab`/`remove_tab_by_id` themselves are untouched and still back `vimscope:create_tab`'s own single-tab undo.)
- **Bulk paste lands as one contiguous, order-preserving block**: pasting a multi-item yank or cut buffer issues sequential (not parallel — each depends on where the previous one actually landed) `create_tab`/`move_tab` calls, each anchored to the previously-placed tab after the first. Order follows on-screen (`visibleTabs`) order at the time of `dd`/`x`/`yy`, not the order rows were `Space`-selected in.
- Bulk paste does **not** get a single compound undo entry — each `create_tab`/`move_tab` call still logs its own entry, same as a solo paste always has. Only the *close* side got the compound-entry treatment (matching `window_close`'s existing precedent); undoing a bulk paste one tab at a time, most-recent-first, is standard/expected granular-undo behavior and wasn't worth the extra complexity to collapse.
- **Selection visibility, and a color setting** *(fixed/added 2026-07-12)*: the original `.selected` styling (a plain 3px left-edge stripe) was too subtle to notice at a glance. Widened to 4px and paired with a translucent background wash in the same color (`color-mix(in srgb, <color> 28%, transparent)`), so a selected row is unambiguous even scanning quickly. The color itself is now a `chrome.storage.local` setting (`vimscopeSelectionColor`, default purple `#cba6f7`, matching the original), applied the same way as the relative-number color — a CSS custom property (`--vimscope-selection-color`) set once on the picker's container, inherited through the Shadow DOM boundary so the overlay and popup-window fallback both pick it up from one place.

**`D` — range close** *(implemented 2026-07-12, alongside the above — see §4, Tabs mode — mode-specific, for the original spec)*: shares the exact same targets-to-`vimscope:close_tabs` pipeline as bulk `x`, just sourced from `visibleTabs.slice(cursor)` instead of the selection.

**`d`/`y` operator+motion — `dgg`, `d{n}j`, `d{n}k`, `ygg`, `y{n}j`, `y{n}k`** *(added 2026-07-12)*: extends `dd`/`yy` with vim's own operator+motion grammar, applied to rows instead of characters/lines — `dgg` cuts (not closes — see below) from the cursor up to and including row 1; `d{n}j`/`d{n}k` cut `n` rows down/up *inclusive of the cursor's own row* (`n` defaults to 1 with no explicit count, so bare `dj` cuts 2 rows, matching vim's own `dj`); `y` gets the identical set for yanking.
- **Cut semantics, not `D`'s hard-close semantics** — this was a deliberate choice, not an oversight: `d` is the base of both `dd` and these new combos, and `dd` is already a *cut* (buffer-based, resolves via paste-or-exit) rather than an immediate close. Extending `d` with motions stays consistent with that — it would be surprising for `dd`/`dj`/`dgg` to have three different close-vs-cut behaviors depending on which motion happened to follow. `D` (capital) remains the dedicated immediate-hard-close-with-single-undo-entry tool; these lowercase combos are cut-into-buffer, same active-tab-of-launch-window exception handling as bulk `dd` (§9).
- **Implementation**: one shared operator+motion pending state (`pendingOperator`/`pendingOperatorCount`/`pendingOperatorG`) replaces the old `dd`-only two-key wait, feeding into shared `cutRange(startIdx, endIdx)`/`yankRange(startIdx, endIdx)` helpers built on the same `cutTargets`/`yankTargets` (and, for `D`/bulk `x`, `closeTargets`) primitives §9 already introduced — a range is just another way of producing a target list, same as the selection or the cursor row.
- **Bare `y` had to become a (briefly) pending operator too**, which is a real, deliberate behavior change: `y` previously fired instantly (yanking the cursor row with no delay at all). Supporting `ygg`/`y{n}j`/`y{n}k` requires `y` to wait and see whether a motion follows, exactly like `d` already did. To preserve the original "just yank the cursor row" feel as closely as possible, a bare unfollowed `y` still resolves to that outcome — either instantly, the moment any other real key is pressed next (the chord resolves on that keystroke, same cost as before in normal fast usage), or after a `CHORD_TIMEOUT_MS` (600ms) pause with nothing else typed. The only user-visible cost is that specific pause case; `d` has no equivalent fallback (a bare, unfollowed `d` still does nothing, matching its original behavior) since it was never a standalone action to begin with.
- Digits accumulate *after* the operator (`d5j`, not `5dj`) — matches the `<N>g`/`<N>G` convention already established for plain motions (§13), not vim's own count-before-operator ordering. `5dj`-style leading counts aren't supported; out of scope for what was asked.

## 10. Data Flow Summary

```
User presses hotkey
  → chrome.commands.onCommand fires in service worker
  → service worker resolves the active tab, tries chrome.scripting.executeScript(files: ["overlay.js"]) on it
      → success: sendMessage({type: "vimscope:toggle", mode}) to that tab
          → overlay.js (already idempotent-injected) shows/toggles its Shadow DOM card, requests initial state
              (chrome.runtime.sendMessage({type: "get_tabs"}) or "get_bookmarks"))
      → failure (chrome://, Web Store, other extension page, etc.): falls back to
        chrome.windows.create({type: "popup", url: popup.html?mode=...}) instead
  → service worker queries chrome.tabs.query({ windowId: launchWindowId }) by default, or chrome.tabs.query({}) grouped by window when all-windows toggle is on / chrome.bookmarks.getTree()
  → UI (overlay or popup fallback — same rendering/state-machine logic) renders list, focuses first row, enters NORMAL state
  → every keypress → state machine → dispatch action → sendMessage to service worker if it mutates real state
  → service worker applies (tabs: immediately + logs to undo stack) or (bookmarks: staged diff until :w)
  → UI re-renders from updated state
```

## 11. Brave-Specific Notes

- Brave is Chromium-based and implements the same `chrome.*` extension APIs as Chrome — everything above works unmodified. No Brave-specific API is needed.
- Brave Shields (ad/tracker blocking) does not block your extension's own content scripts or service worker — Shields operates on page-loaded third-party resources, not on installed extensions' own code.
- Brave supports `chrome.sidePanel` if you ever want a docked alternative UI, but it's docked (not floating), so it doesn't match the Telescope feel as well as the overlay approach — future option, not needed now that §1's overlay covers the floating case.
- Test on Brave specifically before shipping, since Brave sometimes lags a Chrome release or two on brand-new APIs — `chrome.scripting`/`activeTab` are long-stable, but worth a real Brave install for the final check rather than assuming Chrome parity.

## 12. Suggested Build Order

1. **Skeleton**: manifest, service worker, `chrome.commands` → injects a Shadow DOM overlay into the active tab (popup window as fallback on restricted pages). Confirm the hotkey → overlay flow works before anything else. ✅ done
2. Tabs mode, read-only: list all tabs with favicons, `j`/`k`/`gg`/`G`/`Ctrl-d`/`Ctrl-u` navigation, Enter/`l` to activate+close picker. No mutation yet. ✅ done (`picker.js` shared by both `overlay.js` and `popup.js`)
3. Tabs mode, mutation: `dd`/`x` close, `yy`/`p` yank/paste, undo log + `u`. ✅ done — including `Ctrl-r` redo, though see the two implementation notes below.
4. Search: `/`, fuzzy filter, `n`/`N`, bulk-select-all-matches. ✅ done (see §6 implementation notes)
5. Bulk select: `Space`, group `dd`/`y`. ✅ done (content-script-experiment branch) — see §9
6. Bookmarks mode, read-only: tree navigation, `h`/`l`, folder preview pane, `gg`/`G` within a folder level. ✅ done — see §4, Bookmarks mode
7. Bookmarks mode, staged edits + `:w`/`:wq`/`:q`: this is the hard part — build and test the diff/patch layer in isolation before wiring it to keys.
8. Options page: memory-saving vs cached toggle, default bookmark start folder.
9. Discard-mode bulk-open for bookmark folders, with the create→wait→discard pipeline.
10. Insert-family: `i`/`I`/`a`/`A`/`0`/`$` and the INSERT text field, URL-vs-search parsing.
11. fzf-style suggestion preview: `chrome.history.search` + bookmark fuzzy-match, `Ctrl-p` toggle, `Ctrl-j`/`Ctrl-k` navigation.
12. Extension-owned `blank.html` and wiring it into the empty-list fallback + picker auto-reopen.
13. Window scoping: current-window-only default, all-windows toggle with numbered headers, 1-9 jump, `dd`-closes-window/`x`-no-op on headers, `window_close` undo entry.
14. Polish: redo (`Ctrl-r`), Esc-to-close, edge cases (empty tab list, deeply nested bookmark folders, very long titles, tabs with no favicon).
15. Remappable in-picker keymap (`j`/`k`/`dd`/`yy`/`D`/etc., both modes) — after step 7, since it needs bookmarks-mode actions that don't exist until staged editing lands. See §4's "Remappable in-picker keymap" note for the design questions to resolve first.

## 13. Resolved Decisions Log

- Bookmarks mode: staged diff, `:w`/`:wq`/`:q`/`:q!`. Confirmed §4.
- Yank/paste: duplicate semantics, tab yanks also mirror to OS clipboard. Confirmed §5.
- `dd`/`x`/`p` in tabs mode: both `dd` and `x` share the active-tab-of-launch-window exception; on non-active rows `dd` = cut-to-move, `x` = immediate hard close. Confirmed §4 (tabs mode), §5.
- Active-tab-of-launch-window exception, scoped per-window, triggered by either `dd` or `x`. Confirmed §4 (tabs mode).
- Empty-list fallback: if the launch window's active tab is the last one left, Enter/`l` creates a fresh new tab before finalizing its close, instead of letting the window close. Other windows close normally when their last tab does. Confirmed §4 (tabs mode).
- 7-day recently-deleted-bookmarks backup, `chrome.storage.local`, surfaced in options page. Confirmed §4.
- Bulk bookmark-folder open: four selectable strategies (`normal` default, `memory-saving`, `full-load-discard`, `cached`), `cached` recommended for large folders. Confirmed §8.
- Insert-family (`i`/`I`/`a`/`A`/`0`/`$`) for typing a new URL directly into the tab strip at various positions, plus an fzf-style history/bookmark suggestion preview (`Ctrl-p` toggle). Confirmed §4 (tabs mode).
- Extension-owned `blank.html` (black background) for extension-created blank tabs, replacing Chrome's real New Tab Page only for tabs the extension itself creates (currently: the empty-list fallback), with the picker auto-reopening on it. Chrome's real New Tab Page (Ctrl+T) is untouched — no `chrome_url_overrides.newtab`.
- Window scoping: default is current-window-only; all-windows toggle groups tabs under numbered (1–9, no 0) window headers; number keys jump the cursor to a header; `dd` on a header closes the whole window; `x` is a no-op on headers. Confirmed §4 (tabs mode).
- Insert-mode input parsing: no-space + domain-shaped text → navigate directly; anything else (notably anything containing a space) → Google search (`google.com/search?q=...`). Confirmed §4 (tabs mode).
- **2026-07-12**: Bookmarks-mode starting folder is a fixed options-page setting (default root), not a per-invocation context-menu choice.
- **2026-07-12**: `yy` on a tab mirrors the URL to the real OS clipboard (`clipboardWrite` permission added), in addition to the internal yank buffer.
- **2026-07-12**: All-windows toggle key changed from the originally proposed `Ctrl-w` to **`Ctrl-o`**, to avoid colliding with the OS/browser "close window" muscle memory. `Ctrl-p` (suggestion preview) kept as originally proposed.
- **2026-07-12**: Reversed the original popup-first architecture (§1) — primary UI is now a content-script Shadow DOM overlay injected via `chrome.scripting` + `activeTab`, giving the "floats/hovers over the current page" Telescope feel instead of a separate OS window. The popup window is kept only as an automatic fallback for pages where content-script injection is impossible (`chrome://`, Web Store, other extension pages) — confirmed it should fail over silently there rather than doing nothing.
- **2026-07-12**: Added window-header drill-down: `Enter` on a window header (all-windows view) switches to single-window view scoped to that window; `h` in any single-window tabs view switches back to all-windows view, cursor landing on that window's header. Reuses the bookmarks-mode `h`/`l` folder-navigation metaphor for window scope. Confirmed §4 (tabs mode — window scoping); implementation lands in build-order step 13 alongside the rest of window scoping, not step 2.
- **2026-07-12**: Step 3 (tab mutation) implementation notes:
  - **Active-tab-of-launch-window detection** currently just checks `tab.active === true` on the fetched tab object, which is correct *only* because step 3's single-window view only ever displays the launch window's own tabs — Chrome's own `active` flag can't be ambiguous when there's just one window in play. Once step 13 (window scoping) adds all-windows/drilled-into views that can show a *different* window's tabs, this check must be tightened to also require `windowId === launchWindowId`, since a non-launch window's own active tab would otherwise incorrectly trip the exception.
  - **Empty-list fallback** is implemented with an interim stand-in: it opens the browser's default New Tab Page (no `url` passed to `chrome.tabs.create`) and does *not* auto-reopen the picker afterward — it just finalizes the close and closes the picker normally. The full design (extension-owned `blank.html`, auto-reopen) is still step 12; this interim behavior is a placeholder, not a redesign.
  - **Undo/redo engine**: two entry types (`materialize_tab` / `remove_tab_by_id`) cover both tab-close and tab-create actions by construction — applying either type performs its mutation and returns the *other* type as the companion entry for the opposite stack, so undo and redo can oscillate indefinitely without separate forward/inverse code paths. A third type (`move_tab`) carries both `fromIndex`/`toIndex` and picks which one to target based on undo-vs-redo direction. `window_close` (§7) isn't implemented yet — that's step 13.
  - **Yank/cut buffer persistence on paste**: per vim's own register semantics, `p` does *not* clear the buffer afterward — repeated `p` re-pastes the same yank (new duplicate each time) or re-moves the same cut tab to wherever the cursor currently is. Only a fresh `yy`/`dd` replaces the buffer, matching §5 exactly.
- **2026-07-12**: Follow-up round of fixes/features after initial hands-on testing of step 3. See §4/§5/§7/shared-keybindings for full detail on each; summary:
  - Fixed the paste-direction bug, the dd+Enter-not-actually-closing bug, and the undo-shows-a-blank-row-until-a-second-undo bug (root causes and fixes documented inline at each relevant section).
  - `dd`/`x` on a non-active tab now deletes it on picker exit if it was never pasted anywhere (§5) — previously a plain cut with no follow-up paste just silently left the tab open forever, which wasn't the intended feel of "cutting" it.
  - Counted absolute jump changed from `g<N>` to `<N>g`/`<N>G` (§ shared keybindings) to match vim's own count-before-motion convention and remove the disambiguation pause the original design needed.
  - Added: `-` (jump to active tab), row numbers (absolute + optional relative, off by default), a subtle current-tab dot indicator, a cursor-start-position setting (default: start on the active tab), an undo/redo cap (default 1000, user-configurable), and display-type locking for the keep-picker-open-after-activate setting so it never jarringly flips between overlay and popup window mid-session.
- **2026-07-12**: Specced, then implemented same day, `D` (range close — see §4, Tabs mode — mode-specific) — closes the cursor's row through the end of the visible list, one undo entry for the whole batch, same active-tab-exception handling as a bulk `dd`/`x`. Landed alongside step 5's bulk-selection wiring as planned, sharing the same `vimscope:close_tabs` mechanism (see §9).
- **2026-07-12**: Fixed `Ctrl+/` (the `open-tab-scope-search` hotkey, added earlier the same day) — Chrome rejected it at manifest-load time; `chrome.commands` shortcuts only accept a fixed key set that excludes punctuation like `/`. Changed to `Ctrl+Shift+F`. See §2 for the full allowed-key-set note.

## 14. Still Open

- **Remappable in-picker keymap** *(requested 2026-07-12)*: making `j`/`k`/`dd`/`yy`/`D`/etc. user-configurable, not just the three global bare-key triggers `keybindings.html` already covers. See §4's "Remappable in-picker keymap" subsection for the design questions (action/key separation, generic operator+motion composition vs. hardcoded pairs, collision handling, per-mode keymaps) that need resolving before implementation starts. Scoped as build-order step 15, after bookmarks staged editing (step 7).
