# Vimscope — Vim-Motion Tab & Bookmark Manager for Brave

A Manifest V3 browser extension that gives you an lf/ranger/Telescope-style
modal picker for managing open tabs and bookmarks entirely with vim motions.

> This document is the living spec. Resolved decisions are folded into the
> relevant sections directly (marked *(resolved YYYY-MM-DD)*); §13/§14 track
> the decision log and anything still open.

## 1. High-Level Architecture

| Layer | Tech | Responsibility |
|---|---|---|
| Service worker (`background.js`) | MV3 background, non-persistent | Owns `chrome.commands` listener, all `chrome.tabs`/`chrome.bookmarks` CRUD, the undo/redo action log, settings storage |
| UI surface (`popup.html`/`popup.js`) | Vanilla JS or a tiny framework (Preact recommended — small bundle, no build-step lock-in) rendered in a floating popup window | Renders the list, owns the modal key-handling state machine, sends messages to the service worker to actually mutate tabs/bookmarks |
| Options page (`options.html`) | Standard extension options page | Settings: memory-saving vs cached mode, default bookmark start folder, colors/theme if you want it |
| Messaging | `chrome.runtime.sendMessage` / `onMessage` | UI ↔ service worker calls for every action (list tabs, close tab, move bookmark, etc.) |

### Why a popup window, not a content-script overlay

A `chrome.windows.create({type: "popup", width, height})` window:

- Works on any page, including `chrome://`, the Web Store, PDFs, and other extension pages — a content script can't inject into those, so an overlay approach would silently break there.
- Behaves like a real floating window (Telescope/rofi feel) rather than being clipped by the toolbar-popup size limits.
- Is trivially closable (`window.close()`) on Esc or on action-complete.

Trade-off: it's a separate window, not literally drawn on top of your current tab's content. If you later want the "floats over the page" feel badly enough, a content-script `<div>` overlay (Shadow DOM to avoid CSS bleed) can be added as a v2 alternate UI — same message-passing backend, different front-end shell. Not worth building both up front.

## 2. Manifest & Permissions

```json
{
  "manifest_version": 3,
  "name": "Vimscope",
  "background": { "service_worker": "background.js" },
  "permissions": ["tabs", "bookmarks", "storage", "favicon", "sessions", "history", "clipboardWrite"],
  "commands": {
    "open-tab-scope": {
      "suggested_key": { "default": "Ctrl+Shift+K" },
      "description": "Open tab picker"
    },
    "open-bookmark-scope": {
      "suggested_key": { "default": "Ctrl+Shift+B" },
      "description": "Open bookmark picker"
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
- Only 2 commands need defaults (well under Brave/Chrome's 4-suggested-shortcut cap), user can rebind either at `brave://extensions/shortcuts`.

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
| `j` / `k` | move down / up one row |
| `Ctrl-d` / `Ctrl-u` | move down / up 10 rows |
| `gg` | jump to top |
| `G` | jump to bottom |
| `/` | enter search-mode; filters against title AND url |
| `n` / `N` | next / previous search match |
| `Space` | toggle bulk-select on current row (visual highlight; selection persists while filtering) |
| `dd` | context-sensitive — see "Tabs mode" and "Bookmarks mode" sections below; in tabs-mode, behavior further depends on row type (tab row: cut-to-move by default, real close only on the launch window's active tab; window-header row in all-windows view: closes the whole window) |
| `x` | tabs-mode: on a tab row, close (or bulk selection) — shares the active-tab-of-launch-window exception with `dd`; immediate on every other row. No-op on a window-header row — `x` never closes a whole window. bookmarks-mode: delete (staged) |
| `yy` or `y` | yank (copy) current row (or selection) |
| `p` | paste — duplicates the yanked item(s) by default; if there's a pending `dd`-cut instead, drops the cut item(s) at the cursor position (move) |
| `u` | undo last action |
| `Ctrl-r` | redo (recommended addition — vim convention, not explicitly requested but you'll want it) |
| `Esc` | clear search filter / clear bulk selection / close picker (context-dependent, first Esc clears state, second Esc closes) |

### Tabs mode — window scoping *(resolved)*

Default: the picker lists only the tabs of the currently focused window (the launch window) — not every tab across every window. This is window-scoped by default, with an opt-in toggle for the broader view.

**All-windows toggle:** a keybindable action — **`Ctrl-o`** *(resolved 2026-07-12, changed from the originally proposed `Ctrl-w` to avoid muscle-memory collision with the OS/browser "close window" convention; rebindable in the options page, stored as a setting rather than a `chrome.commands` entry since it only needs to work while the picker itself has focus)* — switches the list to show tabs from every open window, grouped under a header row per window. The toggle state persists as a setting (`chrome.storage.local`) so it's remembered next time the picker opens, in addition to being flippable live within a session.

**Window numbering:** in all-windows view, each window's header is labeled with a number 1–9, assigned in window order (the launch window is 1; the rest follow in whatever order `chrome.windows.getAll()` returns them in). Deliberately capped at 9 and never using 0 — more than 9 windows isn't a realistic case to optimize for, and 0 stays reserved for "insert new tab at the very start" (§ Insert-family below), so there's no collision.

**Number-key jump:** while in all-windows view and NORMAL state, pressing 1–9 moves the cursor directly to that window's header row in the list — a fast jump-to-section, not an activate action.

**`dd` on a window header — close the whole window:** when the cursor is resting on a window's header row (not an individual tab row), `dd` closes that entire window (`chrome.windows.remove(windowId)`), all its tabs at once. This is a separate action from `dd` on a tab row (§ above) — headers and tab rows are different row types with different `dd` behavior.

**`x` does nothing on a window header:** `x` is scoped to individual tab rows only; pressing it while the cursor is on a header row is a no-op. Only `dd` can close a whole window.

**Undo for whole-window close:** log this as its own `window_close` action-log entry (§7) capturing every tab's url/index/pinned state at close time, so `u` can restore the entire window in one step (`chrome.windows.create({ url: [...] })` recreates it with all tabs at their original order).

### Tabs mode — mode-specific

| Key | Action |
|---|---|
| `Enter` or `l` | jump to & activate that tab (closes picker) — or, if there is a pending-close tab waiting on a replacement pick and the list is otherwise empty, see the "empty-list fallback" below |
| `x` | close current row (or bulk selection) — shares the active-tab-of-launch-window exception with `dd` (see below); on any non-active-tab row, closes immediately with no cut buffer |
| `dd` | context-sensitive close vs. cut-to-move — see below |
| — | No confirmation step (except the active-tab exception below) — every action applies immediately |

**Active-tab-of-launch-window exception** (shared by both `dd` and `x`): the picker tracks which `windowId` it was launched from and which tab is that window's real, currently-active tab (live via `chrome.tabs.query`, independent of whether the picker window itself currently has OS focus). Whenever either `dd` or `x` targets that specific tab, it does not close immediately — it's marked pending-close, and the user must then Enter/`l` a different row to pick the replacement active tab before the original actually closes. This exception applies only to that one tab in that one window; every other row in every other window closes immediately and normally with either key, no exception.

- On a row that is **not** the launch window's active tab: `dd` performs a cut (see §5 — stores the tab reference in the paste buffer, doesn't close it, `p` elsewhere moves it via `chrome.tabs.move`), while `x` performs an immediate hard close (`chrome.tabs.remove`, no buffer).
- On the row that **is** the launch window's active tab: both `dd` and `x` trigger the same pending-close-until-replacement flow.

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

**Deleted-bookmark safety net:** in addition to the staged-diff's own in-session undo, keep a 7-day rolling backup of committed bookmark deletions (i.e. things removed via a `:w` that actually hit the real tree) — a simple `chrome.storage.local` list of `{ title, url, parentPath, deletedAt }` entries, pruned of anything older than 7 days on each save. Surface this as a small "Recently Deleted" view in the options page (list + a "restore" button that re-creates the bookmark via `chrome.bookmarks.create`) rather than building it into the modal keybinding surface — it's a safety net, not a workflow you should need often.

## 5. Yank / Paste Semantics

- **Tabs mode:** `yy` copies the tab's URL to an internal clipboard object **and** writes it to the real OS clipboard *(resolved 2026-07-12 — `navigator.clipboard.writeText`, so a yanked tab URL can be pasted into Slack/etc, not just within Vimscope)*; `p` (with nothing pending from a `dd`-cut) opens a new tab with the yanked URL, inserted after the current cursor position (`chrome.tabs.create({url, index})`) — i.e. duplicate. Reordering/moving an existing tab is handled by `dd` + `p` directly, per the context-sensitive `dd` behavior in §4 (Tabs mode) — no separate cut key needed.
- **Bookmarks mode:** `yy` copies the bookmark node(s) (by id, deep-copied metadata) — internal only, no OS clipboard mirroring for bookmarks; `p` pastes a copy of that node into the currently open folder at the cursor position — duplicate. `dd` (delete, staged) + `p` similarly doubles as cut/move within the staged diff.
- The paste buffer holds either a yank-copy or a pending `dd`-cut at a time, not both — a fresh `yy` or `dd` replaces whatever was previously in the buffer.

## 6. Search / Filter

- Filter runs against `title + " " + url` per row.
- Use a lightweight fuzzy-subsequence scorer (fzf-style: contiguous match ranked highest, gaps penalized) — a ~40-line function, no dependency needed.
- After a search, add a convenience: bulk-select-all-matches (`Ctrl-a` while in an active filter) so "delete all matching" or "copy all matching URLs" is a `/searchterm` → `Ctrl-a` → `dd` (or `y`) flow, rather than requiring manually Spacing through every match.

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

## 10. Data Flow Summary

```
User presses hotkey
  → chrome.commands.onCommand fires in service worker
  → service worker opens popup window (chrome.windows.create)
  → popup.js requests initial state (chrome.runtime.sendMessage({type: "get_tabs"}) or "get_bookmarks"))
  → service worker queries chrome.tabs.query({ windowId: launchWindowId }) by default, or chrome.tabs.query({}) grouped by window when all-windows toggle is on / chrome.bookmarks.getTree()
  → popup renders list, focuses first row, enters NORMAL state
  → every keypress → state machine → dispatch action → sendMessage to service worker if it mutates real state
  → service worker applies (tabs: immediately + logs to undo stack) or (bookmarks: staged diff until :w)
  → popup re-renders from updated state
```

## 11. Brave-Specific Notes

- Brave is Chromium-based and implements the same `chrome.*` extension APIs as Chrome — everything above works unmodified. No Brave-specific API is needed.
- Brave Shields (ad/tracker blocking) does not block your extension's own content scripts or service worker — Shields operates on page-loaded third-party resources, not on installed extensions' own code.
- Brave supports `chrome.sidePanel` if you ever want a docked alternative UI, but it's docked (not floating), so it doesn't match the Telescope feel as well as the popup-window approach — future option, not recommended for v1.
- Test on Brave specifically before shipping, since Brave sometimes lags a Chrome release or two on brand-new APIs — nothing used here is bleeding-edge, but worth a real Brave install for the final check rather than assuming Chrome parity.

## 12. Suggested Build Order

1. **Skeleton**: manifest, service worker, `chrome.commands` → opens a blank popup window. Confirm the hotkey → window flow works before anything else. ✅ done
2. Tabs mode, read-only: list all tabs with favicons, `j`/`k`/`gg`/`G`/`Ctrl-d`/`Ctrl-u` navigation, Enter/`l` to activate+close picker. No mutation yet.
3. Tabs mode, mutation: `dd`/`x` close, `yy`/`p` yank/paste, undo log + `u`.
4. Search: `/`, fuzzy filter, `n`/`N`, bulk-select-all-matches.
5. Bulk select: `Space`, group `dd`/`y`.
6. Bookmarks mode, read-only: tree navigation, `h`/`l`, folder preview pane, `gg`/`G` within a folder level.
7. Bookmarks mode, staged edits + `:w`/`:wq`/`:q`: this is the hard part — build and test the diff/patch layer in isolation before wiring it to keys.
8. Options page: memory-saving vs cached toggle, default bookmark start folder.
9. Discard-mode bulk-open for bookmark folders, with the create→wait→discard pipeline.
10. Insert-family: `i`/`I`/`a`/`A`/`0`/`$` and the INSERT text field, URL-vs-search parsing.
11. fzf-style suggestion preview: `chrome.history.search` + bookmark fuzzy-match, `Ctrl-p` toggle, `Ctrl-j`/`Ctrl-k` navigation.
12. Extension-owned `blank.html` and wiring it into the empty-list fallback + picker auto-reopen.
13. Window scoping: current-window-only default, all-windows toggle with numbered headers, 1-9 jump, `dd`-closes-window/`x`-no-op on headers, `window_close` undo entry.
14. Polish: redo (`Ctrl-r`), Esc-to-close, edge cases (empty tab list, deeply nested bookmark folders, very long titles, tabs with no favicon).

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

## 14. Still Open

Nothing currently open — all §14 items from the original spec were resolved on 2026-07-12 (see §13).
