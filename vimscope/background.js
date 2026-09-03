const PICKER_WIDTH = 760;
const PICKER_HEIGHT = 480;

const UNDO_KEY = "vimscopeUndoStack";
const REDO_KEY = "vimscopeRedoStack";
const UNDO_CAP_KEY = "vimscopeUndoCap";
const DEFAULT_UNDO_CAP = 1000;

const RECENTLY_DELETED_KEY = "vimscopeRecentlyDeleted";
const RECENTLY_DELETED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// chrome.storage.session defaults to TRUSTED_CONTEXTS only (background/
// extension pages) — content scripts like picker.js can't read it at all
// until a privileged context explicitly widens that. Session data itself is
// wiped on browser restart, and this access-level grant goes with it, so
// this needs to run unconditionally on every service worker startup, not
// just once in an onInstalled listener.
chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" });

// Per-window log of real tab activations (chrome.tabs.onActivated), oldest
// first, backing tabs-mode's o/O history navigation (picker.js) — a
// vim-jumplist-style "go back/forward through the tabs you've actually been
// on," not a jumplist built from cursor movements inside the picker itself.
// Lives in chrome.storage.session rather than .local: this is throwaway,
// browsing-session-scoped state (survives a Manifest V3 service worker
// restart, but deliberately not a browser restart or cross-device sync) —
// nobody wants "recently active tabs from three days ago" resurrecting.
// Content scripts (picker.js) can read chrome.storage.session directly, so
// there's no need for a message-passing round-trip on the read side — only
// the WRITE side needs to live here, since chrome.tabs.onActivated itself
// isn't available outside a background/extension-page context.
const TAB_HISTORY_KEY = "vimscopeTabHistory";
const TAB_HISTORY_LIMIT_KEY = "vimscopeTabHistoryLimit";
const DEFAULT_TAB_HISTORY_LIMIT = 100;

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  const [sessionResult, localResult] = await Promise.all([
    chrome.storage.session.get(TAB_HISTORY_KEY),
    chrome.storage.local.get(TAB_HISTORY_LIMIT_KEY)
  ]);
  const limit =
    Number.isFinite(localResult[TAB_HISTORY_LIMIT_KEY]) && localResult[TAB_HISTORY_LIMIT_KEY] > 0
      ? localResult[TAB_HISTORY_LIMIT_KEY]
      : DEFAULT_TAB_HISTORY_LIMIT;
  const history = sessionResult[TAB_HISTORY_KEY] || {};
  const winKey = String(activeInfo.windowId);
  const list = history[winKey] || [];
  // Skip a duplicate consecutive entry — onActivated can occasionally
  // re-fire for the same tab with nothing in between, which isn't a real
  // "visited somewhere else and came back" revisit.
  if (list.length && list[list.length - 1].tabId === activeInfo.tabId) return;
  list.push({ tabId: activeInfo.tabId, timestamp: Date.now() });
  if (list.length > limit) list.splice(0, list.length - limit);
  history[winKey] = list;
  await chrome.storage.session.set({ [TAB_HISTORY_KEY]: history });
});

// Cleans up a closed window's history entry — without this, a long browsing
// session that opens/closes many windows over time would leave this object
// growing forever in storage. Also drops it from popupWindowIds (declared
// further below, alongside the rest of the external-change undo bridging)
// if it was one of those — otherwise that set would grow forever too, the
// exact same leak, just for a different piece of state.
chrome.windows.onRemoved.addListener(async (windowId) => {
  popupWindowIds.delete(windowId);
  const result = await chrome.storage.session.get(TAB_HISTORY_KEY);
  const history = result[TAB_HISTORY_KEY] || {};
  const winKey = String(windowId);
  if (!(winKey in history)) return;
  delete history[winKey];
  await chrome.storage.session.set({ [TAB_HISTORY_KEY]: history });
});

// Live zoom-correction relay (picker.js's setUpFontSizing()): content
// scripts can't call chrome.tabs.* directly, so the initial zoom factor is
// fetched via a "vimscope:get_zoom" message (handled below in
// handleMessage()) and further changes — the user zooming the page while the
// picker is already open — are pushed here instead of polled, since
// chrome.tabs.onZoomChange is itself only available in a privileged context.
// Fails silently (.catch) when nothing's listening in that tab, which is the
// common case (the overlay isn't even injected there, or a picker isn't
// currently open) — not an error, just nothing to relay to right now.
chrome.tabs.onZoomChange.addListener((zoomChangeInfo) => {
  chrome.tabs
    .sendMessage(zoomChangeInfo.tabId, {
      type: "vimscope:zoom_changed",
      zoomFactor: zoomChangeInfo.newZoomFactor
    })
    .catch(() => {});
});

// Live tab-list refresh relay (picker.js's setUpLiveTabsRefresh(), tabs mode
// only) — requested outright: a tabs-mode picker left open in a background
// tab, or just sitting there while another tab opens/closes/updates
// elsewhere, previously only ever showed a stale snapshot from whenever it
// last fetched, until some unrelated internal action (a paste, an undo)
// happened to trigger its own refresh(). Broadcasts to every open tab
// (chrome.tabs.query({}), not just the one that changed) rather than
// tracking which tab(s) currently have a picker open, since background.js
// doesn't otherwise need that state — content scripts with nothing open
// just ignore the message. Debounced here (not just on the content-script
// side) since a single page load alone can fire onUpdated many times in a
// row (status, favIconUrl, title, audible... each a separate event) and
// opening several tabs at once fires onCreated repeatedly — no reason to
// broadcast once per event when they'll all land within one short window.
let tabsChangedBroadcastTimer = null;
const TABS_CHANGED_BROADCAST_DEBOUNCE_MS = 250;
function scheduleTabsChangedBroadcast() {
  clearTimeout(tabsChangedBroadcastTimer);
  tabsChangedBroadcastTimer = setTimeout(async () => {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.tabs.sendMessage(tab.id, { type: "vimscope:tabs_changed" }).catch(() => {});
    }
  }, TABS_CHANGED_BROADCAST_DEBOUNCE_MS);
}
chrome.tabs.onCreated.addListener(scheduleTabsChangedBroadcast);
chrome.tabs.onRemoved.addListener(scheduleTabsChangedBroadcast);
chrome.tabs.onUpdated.addListener(scheduleTabsChangedBroadcast);
chrome.tabs.onMoved.addListener(scheduleTabsChangedBroadcast);
chrome.tabs.onAttached.addListener(scheduleTabsChangedBroadcast);
chrome.tabs.onDetached.addListener(scheduleTabsChangedBroadcast);
chrome.tabs.onActivated.addListener(scheduleTabsChangedBroadcast);

// ---------------------------------------------------------------------
// External tab-change -> undo/redo bridging (requested outright, same day
// as the live-refresh feature above): a tab closed, created, or moved/
// reassigned to a different window from OUTSIDE the picker (the real tab
// strip, another extension, a keyboard shortcut) is recorded onto the
// exact same undo stack the picker's own dd/D/paste/etc. already use, via
// the exact same entry types (materialize_tab / remove_tab_by_id /
// move_tab — see recordAction()/applyEntry() below) — so `u` inside the
// picker reverses it exactly as if it had happened there. Deliberately
// scoped to *structural* changes only, matching those same existing entry
// types — a tab merely navigating (its url/title/favicon changing in
// place) has no clean "undo" meaning the way a structural change does
// (reversing it would just mean re-navigating to whatever URL it had
// before, not a real back button), so that's not recorded here, only
// picked up by the plain live-refresh above.
//
// Every one of the picker's OWN internal mutations (the message handlers
// further below, and applyEntry()'s own undo/redo application) already
// calls chrome.tabs.remove/create/move directly and records its own undo
// entry explicitly. Without suppression, this section's listeners would
// ALSO see those same chrome.tabs.* events fire and record a second,
// redundant entry for the exact same change — or, applied to undo/redo
// itself, misinterpret an undo/redo application as a brand-new external
// change and corrupt the stacks entirely. markExpectedTab()/
// markExpectedCreate() (called at every one of those existing call sites,
// immediately before the chrome.tabs.*/chrome.windows.* call it guards)
// mark a tab id — or, for creates, just increment a counter, since a new
// tab's id isn't known until the call resolves — as "ours"; the listeners
// below consume that marker instead of recording anything. Marking
// happens synchronously, before the await that triggers the real browser
// action, so it's guaranteed to be in place before the corresponding
// event can possibly fire — no race with event-dispatch ordering. A short
// timeout also clears each marker regardless of whether it's ever
// consumed, so one can never permanently wedge future real external
// detection if its expected event somehow doesn't fire (e.g. the tab was
// already gone).
const expectedTabIds = new Set();
let expectedCreateCount = 0;
const EXPECTED_MARKER_TIMEOUT_MS = 5000;

function markExpectedTab(tabId) {
  expectedTabIds.add(tabId);
  setTimeout(() => expectedTabIds.delete(tabId), EXPECTED_MARKER_TIMEOUT_MS);
}
function consumeExpectedTab(tabId) {
  if (!expectedTabIds.has(tabId)) return false;
  expectedTabIds.delete(tabId);
  return true;
}
function markExpectedCreate(count = 1) {
  expectedCreateCount += count;
  setTimeout(() => {
    expectedCreateCount = Math.max(0, expectedCreateCount - count);
  }, EXPECTED_MARKER_TIMEOUT_MS);
}
function consumeExpectedCreate() {
  if (expectedCreateCount <= 0) return false;
  expectedCreateCount--;
  return true;
}

// The picker's own popup-window fallback (openPopupWindow(), below) is a
// real chrome.windows.create()/tab too — its one tab (hosting popup.html)
// isn't a browsing tab a user would ever want undo semantics for, so its
// creation/removal is excluded from external tracking entirely rather
// than routed through the expected-marker dance above. Its removal in
// particular (window.close() called directly from popup.js itself) never
// goes through background.js at all, so there'd be nothing to mark
// expected in time for anyway — this is the only real defense for that
// case. Populated in openPopupWindow(); cleaned up in the existing
// chrome.windows.onRemoved listener above.
const popupWindowIds = new Set();

// Live cache of every open (real, non-popup-infra) tab's own url/index/
// pinned/windowId. chrome.tabs.onRemoved's removeInfo carries neither the
// tab's own last-known state nor a copy of the tab object, so recreating
// an externally-closed tab (materialize_tab, same as an internal dd/x)
// needs *something* captured beforehand — this is that something.
// Populated at service-worker startup, kept in sync by onCreated/
// onUpdated/onMoved/onAttached/onDetached below, consulted (then deleted)
// in onRemoved.
const tabSnapshotCache = new Map(); // tabId -> {url, index, pinned, windowId}

function snapshotTab(tab) {
  if (!tab || tab.id == null) return;
  tabSnapshotCache.set(tab.id, { url: tab.url, index: tab.index, pinned: tab.pinned, windowId: tab.windowId });
}

chrome.tabs.query({}).then((tabs) => tabs.forEach(snapshotTab));

chrome.tabs.onCreated.addListener((tab) => {
  snapshotTab(tab);
  if (popupWindowIds.has(tab.windowId)) return;
  if (consumeExpectedCreate()) return;
  recordAction({
    type: "remove_tab_by_id",
    tabId: tab.id,
    tab: { url: tab.url, index: tab.index, pinned: tab.pinned, windowId: tab.windowId }
  });
});

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  const snapshot = tabSnapshotCache.get(tabId);
  tabSnapshotCache.delete(tabId);
  // Defensive only — a detach should always be followed by a matching
  // attach, never a removal, but this stops a stray entry from leaking
  // forever in the (believed-impossible) case it somehow isn't.
  pendingDetaches.delete(tabId);
  // No snapshot means either a popup-infra tab (never snapshotted — see
  // onCreated above) or a startup-timing edge case (removed before the
  // initial chrome.tabs.query({}) above resolved) — either way, nothing
  // to restore, so nothing to record.
  if (!snapshot) return;
  if (popupWindowIds.has(snapshot.windowId)) return;
  if (consumeExpectedTab(tabId)) return;
  // A whole window closing takes every one of its tabs down individually
  // too (each fires this same listener) — a real externally-closed window
  // ends up as N separate materialize_tab entries (one `u` per tab)
  // rather than window_close's own single-entry-for-the-whole-window
  // treatment. That's fine: window_close's one-undo-for-N-tabs design
  // exists to match `dd` on a header row being one deliberate action from
  // the picker's perspective — an externally-closed window was never
  // that to begin with, so there's no equivalent single action to fold
  // it into.
  recordAction({ type: "materialize_tab", tab: snapshot });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  snapshotTab(tab);
});

chrome.tabs.onMoved.addListener((tabId, moveInfo) => {
  if (popupWindowIds.has(moveInfo.windowId)) return;
  if (consumeExpectedTab(tabId)) return;
  recordAction({
    type: "move_tab",
    tabId,
    fromIndex: moveInfo.fromIndex,
    fromWindowId: moveInfo.windowId,
    toIndex: moveInfo.toIndex,
    toWindowId: moveInfo.windowId
  });
});

// Cross-window moves fire onDetached then onAttached as a pair for the
// same tab (not onMoved, which is same-window reordering only) — held
// here just long enough to correlate the pair into one move_tab entry
// (fromWindowId/fromIndex from the detach, toWindowId/toIndex from the
// matching attach), mirroring vimscope:move_tab's own cross-window case.
const pendingDetaches = new Map(); // tabId -> {oldWindowId, oldPosition}

chrome.tabs.onDetached.addListener((tabId, detachInfo) => {
  pendingDetaches.set(tabId, detachInfo);
});

chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
  const detachInfo = pendingDetaches.get(tabId);
  pendingDetaches.delete(tabId);
  if (popupWindowIds.has(attachInfo.newWindowId)) return;
  if (consumeExpectedTab(tabId)) return;
  if (!detachInfo) return; // shouldn't happen — onDetached always precedes onAttached for the same move
  recordAction({
    type: "move_tab",
    tabId,
    fromIndex: detachInfo.oldPosition,
    fromWindowId: detachInfo.oldWindowId,
    toIndex: attachInfo.newPosition,
    toWindowId: attachInfo.newWindowId
  });
});

// §8's "cached" bulk-open strategy: a bookmark opened this way lands on
// lazy.html (a passive placeholder — see there) instead of loading the real
// page at all. This listener is what actually makes clicking into one work:
// the moment a lazy tab becomes the active tab (however that happens — a
// click, cycling with Ctrl+Tab, whatever), redirect it to the real URL
// carried in its own "target" query param. A separate listener from the
// tab-history one above — both fire independently for the same event, no
// interaction between them.
const LAZY_TAB_URL_PREFIX = chrome.runtime.getURL("lazy.html");

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  let tab;
  try {
    tab = await chrome.tabs.get(activeInfo.tabId);
  } catch (err) {
    return; // tab already gone by the time this fired — nothing to redirect
  }
  if (!tab.url || !tab.url.startsWith(LAZY_TAB_URL_PREFIX)) return;
  const target = new URL(tab.url).searchParams.get("target");
  if (target) chrome.tabs.update(activeInfo.tabId, { url: target });
});

// Shared by §8's "memory-saving" and "full-load-discard" strategies: waits
// for a tab to reach a given chrome.tabs.onUpdated status before discarding
// it, with a timeout fallback for tabs that never reach it. Deliberately
// not awaited by the vimscope:create_tab handler that calls this — the
// picker should close promptly once tabs are created, not block on every
// one of them reaching that status first; the discard happens later, in
// the background, independent of the picker's own lifecycle.
//
// Discarding right at chrome.tabs.create() time (the very first version of
// "memory-saving" did this) doesn't actually work: a brand-new tab's
// navigation to its target URL hasn't committed yet at that instant, so
// there's nothing real for Chrome to preserve — discarding it that early
// leaves the tab permanently stuck on about:blank, even after later
// clicking into it, since the discard captured "nothing was ever loaded"
// rather than "this real page was loaded, then unloaded." Waiting for
// status "loading" (navigation has committed, the real page has *started*
// loading) is the earliest point where a discard reliably has something
// real to restore later — still cancels the page load early, just not
// before it's begun. "full-load-discard" wants the load to fully finish
// first instead (so titles/favicons are the live ones), hence status
// "complete" there.
const MEMORY_SAVING_DISCARD_TIMEOUT_MS = 3000;
const FULL_LOAD_DISCARD_TIMEOUT_MS = 8000;

function scheduleDiscardOnStatus(tabId, waitForStatus, timeoutMs) {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    chrome.tabs.onUpdated.removeListener(listener);
    clearTimeout(timer);
    chrome.tabs.discard(tabId).catch(() => {});
  };
  const listener = (updatedTabId, changeInfo) => {
    if (updatedTabId === tabId && changeInfo.status === waitForStatus) finish();
  };
  chrome.tabs.onUpdated.addListener(listener);
  const timer = setTimeout(finish, timeoutMs);
}

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-tab-scope") {
    openPicker("tabs");
  } else if (command === "open-bookmark-scope") {
    openPicker("bookmarks");
  } else if (command === "open-tab-scope-search") {
    openPicker("tabs", { startInSearch: true });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse);
  return true;
});

async function handleMessage(message, sender) {
  switch (message?.type) {
    // Experimental (branch: vimscope-content-script-experiment): fired by
    // global-hotkeys.js's persistent bare "/" and "o" listener. Resolves
    // the tab/window straight from the message sender — this is the exact
    // tab the keypress happened in.
    //
    // Deliberately does NOT go through toggleOverlay()/executeScript here.
    // chrome.scripting.executeScript requires a genuine activeTab-qualifying
    // user gesture (a toolbar-icon click or a chrome.commands keyboard
    // shortcut) — a keydown observed inside an already-running content
    // script and relayed via sendMessage does not count as one, even though
    // it's clearly a real keypress from the user's perspective. Calling
    // executeScript anyway throws ("Cannot access contents of url ...
    // Extension manifest must request permission to access this host"),
    // aborting before the actual toggle message ever gets sent — which is
    // exactly why bare "/"/"o" silently did nothing until a real hotkey was
    // used first (that path's executeScript call *does* carry a qualifying
    // gesture, so it succeeds and injects the overlay for the first time;
    // after that it's already sitting in the page and keeps responding).
    // Since this message is itself proof the content script is present and
    // running, there's nothing to inject — just message it directly.
    case "vimscope:global_open": {
      if (!sender.tab) return { ok: false };
      try {
        await chrome.tabs.sendMessage(sender.tab.id, {
          type: "vimscope:toggle",
          mode: message.mode,
          windowId: sender.tab.windowId,
          startInSearch: message.startInSearch
        });
      } catch (err) {
        // Content script should always be reachable here; nothing further to do if not.
      }
      return { ok: true };
    }
    case "vimscope:get_tabs": {
      // All-windows view (§4, step 13): one round-trip for every window's
      // tabs at once, grouped client-side (picker.js builds the header
      // rows) — windowIds preserves chrome.windows.getAll()'s own order,
      // which picker.js reorders to put the launch window first before
      // assigning 1-9 header numbers. windowTypes: ["normal"] excludes
      // popup/panel/devtools/app windows — without it, this would also
      // enumerate the picker's own popup-window fallback (openPopupWindow()
      // creates a type: "popup" window) as if it were a real browsing
      // window whenever the picker itself happens to be running as one.
      if (message.allWindows) {
        const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
        const windowIds = windows.map((w) => w.id);
        const tabsByWindow = {};
        for (const win of windows) {
          tabsByWindow[win.id] = (win.tabs || []).sort((a, b) => a.index - b.index).map(serializeTab);
        }
        return { allWindows: true, windowIds, tabsByWindow };
      }
      const tabs = await chrome.tabs.query({ windowId: message.windowId });
      return { tabs: tabs.sort((a, b) => a.index - b.index).map(serializeTab) };
    }

    case "vimscope:activate_tab": {
      await chrome.tabs.update(message.tabId, { active: true });
      await chrome.windows.update(message.windowId, { focused: true });
      if (message.reopen) await reopenPicker(message.mode, message.displayType);
      return { ok: true };
    }

    // Closes one or more tabs as a SINGLE undo entry, regardless of count —
    // used for x, dd-finalize, D (range close), and cutting-a-selection's
    // unpasted-on-exit cleanup. A batch of N closes should take one `u`
    // press to fully restore, not N, mirroring the window_close precedent
    // (§7 of DESIGN.md: "recreates the window with all its tabs in one
    // step"). This replaces the old singular vimscope:close_tab entirely —
    // an array of one tab id is exactly as cheap and keeps every close
    // going through one code path instead of two nearly-identical ones.
    case "vimscope:close_tabs": {
      const tabIds = message.tabIds || [];
      if (!tabIds.length) return { ok: true };
      const tabsInfo = [];
      for (const id of tabIds) {
        const tab = await chrome.tabs.get(id);
        tabsInfo.push({ url: tab.url, index: tab.index, pinned: tab.pinned, windowId: tab.windowId });
      }
      tabIds.forEach(markExpectedTab);
      await chrome.tabs.remove(tabIds);
      await recordAction({ type: "materialize_tabs", tabs: tabsInfo });
      return { ok: true };
    }

    // Activates the replacement tab (or creates a stand-in if there was no
    // replacement to pick) and closes the pending tab in one round-trip.
    // This MUST be atomic on the background side: doing it as two separate
    // messages sent from the content script risks the second message never
    // firing, because the first (activate_tab) can background the very tab
    // that's about to send it.
    case "vimscope:finalize_pending_close": {
      let forceReopen = false;
      if (message.replacementTabId != null) {
        await chrome.tabs.update(message.replacementTabId, { active: true });
        await chrome.windows.update(message.windowId, { focused: true });
      } else {
        // Empty-list fallback (§4/§12): nothing left to Enter/l onto as a
        // replacement, so land on an extension-owned blank.html tab rather
        // than Chrome's own New Tab Page (content scripts can't run on
        // chrome://newtab/, and it doesn't feel "part of" the extension).
        // blank.html carries mode/windowId/displayType in its URL and
        // bootstraps its own picker on load (blank.js) — it can't rely on
        // the usual content-script injection reopenPicker() below uses for
        // a real webpage, since Chrome disallows injecting into any
        // chrome-extension:// page, including the extension's own.
        const blankUrl = chrome.runtime.getURL(
          `blank.html?mode=${encodeURIComponent(message.mode)}&windowId=${message.windowId ?? ""}&displayType=${encodeURIComponent(message.displayType || "overlay")}`
        );
        markExpectedCreate();
        await chrome.tabs.create({ windowId: message.windowId, active: true, url: blankUrl });
        await chrome.windows.update(message.windowId, { focused: true });
        // Always attempted below regardless of message.reopen (the "keep
        // open after activate" setting) — this isn't that setting's
        // discretionary case, it's "there's nothing here." For "overlay"
        // displayType, blank.js above already opened the picker itself
        // (in insert mode, per startInInsert below), so reopenPicker()'s
        // own injection attempt here just fails silently (harmless — see
        // its comment). For "popup" displayType, this is what actually
        // opens the picker, since blank.js deliberately skips
        // self-toggling in that case.
        forceReopen = true;
      }
      const closingTab = await chrome.tabs.get(message.closeTabId);
      markExpectedTab(message.closeTabId);
      await chrome.tabs.remove(message.closeTabId);
      await recordAction({
        type: "materialize_tab",
        tab: {
          url: closingTab.url,
          index: closingTab.index,
          pinned: closingTab.pinned,
          windowId: closingTab.windowId
        }
      });
      // startInInsert only for the empty-list-fallback path (forceReopen):
      // landing on a fresh blank tab, the user almost always wants to type
      // a URL immediately rather than stare at a single-row list first, so
      // this drops them straight into "i" instead of NORMAL mode. Not set
      // for the ordinary "picked a replacement tab" branch above — that's
      // just a normal activation, no reason to force insert mode there.
      if (message.reopen || forceReopen) await reopenPicker(message.mode, message.displayType, forceReopen);
      return { ok: true };
    }

    case "vimscope:create_tab": {
      // index omitted (rather than defaulted) when the caller doesn't care
      // where it lands — bookmarks-mode opens don't need precise placement
      // the way tabs-mode yank-paste does. active defaults false (existing
      // yank-paste callers never set it, so they keep their prior
      // behavior); bookmarks-mode passes active:true for a single opened
      // bookmark, matching what clicking one normally does.
      //
      // message.mode (§8's bulk-open strategies — "normal" | "memory-
      // saving" | "full-load-discard" | "cached") is optional and defaults
      // to "normal" so every existing caller (a single opened bookmark,
      // tabs-mode yank-paste) that never sets it keeps behaving exactly as
      // before — real, fully-loaded tab, no discard trick at all.
      const mode = message.mode || "normal";
      const createOptions = { windowId: message.windowId, active: !!message.active };
      if (message.index != null) createOptions.index = message.index;
      if (mode === "cached" && message.url) {
        // Points at the passive lazy.html placeholder instead of the real
        // URL — see there, and the onActivated listener above, for how the
        // real page actually loads the first time this tab is clicked.
        const params = new URLSearchParams({ target: message.url, title: message.title || "" });
        createOptions.url = LAZY_TAB_URL_PREFIX + "?" + params.toString();
      } else if (message.url) {
        createOptions.url = message.url;
      }
      markExpectedCreate();
      const newTab = await chrome.tabs.create(createOptions);
      if (mode === "memory-saving") {
        // Waits for the tab's navigation to actually commit (status
        // "loading") before discarding, rather than discarding at creation
        // time — see scheduleDiscardOnStatus()'s comment for why that
        // earlier approach left tabs permanently stuck on about:blank.
        // Short timeout since "loading" should fire almost immediately in
        // the overwhelming majority of cases; not awaited by this handler,
        // same reasoning as full-load-discard below.
        scheduleDiscardOnStatus(newTab.id, "loading", MEMORY_SAVING_DISCARD_TIMEOUT_MS);
      } else if (mode === "full-load-discard") {
        scheduleDiscardOnStatus(newTab.id, "complete", FULL_LOAD_DISCARD_TIMEOUT_MS);
      }
      await recordAction({
        type: "remove_tab_by_id",
        tabId: newTab.id,
        tab: { url: newTab.url, index: newTab.index, pinned: newTab.pinned, windowId: newTab.windowId }
      });
      return { ok: true, tab: serializeTab(newTab) };
    }

    // Tabs-mode Insert-family's `i` (§4 "Insert-family") — replaces an
    // existing tab's destination in place, rather than creating a new one
    // (every other insert-family key — I/a/A/0/$ — is just vimscope:create_tab
    // with a different index, no new message needed for those). Recorded
    // as one symmetric update_tab_url entry (direction picks previousUrl vs
    // newUrl), same pattern move_tab already uses, rather than two separate
    // create/remove entries — there's no tab being created or destroyed
    // here, just one navigated.
    case "vimscope:update_tab_url": {
      const tab = await chrome.tabs.get(message.tabId);
      const previousUrl = tab.url;
      await chrome.tabs.update(message.tabId, { url: message.url });
      await recordAction({ type: "update_tab_url", tabId: message.tabId, previousUrl, newUrl: message.url });
      return { ok: true };
    }

    // Backs the insert-family suggestion preview (Ctrl-p, §4 step 11).
    // startTime: 0 makes an empty text query search the entire history
    // (chrome.history.search's default lookback window is much shorter),
    // returned in Chrome's own recency order — picker.js re-ranks with its
    // own fuzzyScore once a query is actually typed, but leaves an empty
    // query's recency order alone as the useful "recently visited" default.
    case "vimscope:search_history": {
      const items = await chrome.history.search({
        text: message.text || "",
        maxResults: message.maxResults || 20,
        startTime: 0
      });
      return { items: items.map((item) => ({ title: item.title || "", url: item.url })) };
    }

    case "vimscope:get_bookmarks": {
      const tree = await chrome.bookmarks.getTree();
      return { tree };
    }

    // Initial read for picker.js's setUpFontSizing() — see the
    // chrome.tabs.onZoomChange listener above for the live-update half of
    // this. Falls back to 1 (no correction) if the sender somehow isn't a
    // real tab — computeFontSizeValue() already treats a non-finite/non-
    // positive zoomFactor as 1 too, so this is just defense in depth.
    case "vimscope:get_zoom": {
      if (!sender.tab) return { zoomFactor: 1 };
      try {
        const zoomFactor = await chrome.tabs.getZoom(sender.tab.id);
        return { zoomFactor };
      } catch (err) {
        return { zoomFactor: 1 };
      }
    }

    // Commits a batch of staged bookmark-mode edits (dd/yy/p/P, see
    // createBookmarksPicker's computeSaveOps()) to the real chrome.bookmarks
    // tree. Ops arrive pre-ordered by the caller: deletes, then creates
    // (parent folders before their children — a create's parentId may
    // reference an earlier create's tempId in this same batch, resolved via
    // resolvedIds below), then moves. Each op is applied independently and
    // failures are collected rather than aborting the batch — a delete
    // targeting a node that's already gone (e.g. its parent folder was also
    // deleted in this same batch) is expected and harmless, not a reason to
    // leave the rest of the batch unapplied.
    case "vimscope:apply_bookmark_ops": {
      const resolvedIds = new Map();
      const resolveParent = (parentId) =>
        typeof parentId === "string" && parentId.startsWith("pending:") ? resolvedIds.get(parentId) : parentId;
      const errors = [];
      // tempId -> real id for every successful create, so the caller can
      // patch its in-memory (still-pending) node objects in place rather
      // than needing to re-fetch the whole tree — that's what lets
      // bookmarks-mode's undo/redo keep working across a save at all,
      // since the live tree's node objects never get replaced.
      const createdIds = {};
      const deletedEntries = [];
      for (const op of message.ops || []) {
        try {
          if (op.kind === "delete") {
            const snapshot = await captureDeletionSnapshot(op.id);
            await chrome.bookmarks.removeTree(op.id);
            // Only counts as "deleted" for the recently-deleted list once
            // removeTree above has actually succeeded — capturing the
            // snapshot first (data has to be read before it's gone) but
            // logging it before confirming the delete itself worked would
            // show a false "recently deleted" entry for something that's
            // still really there if removeTree happened to fail.
            if (snapshot) deletedEntries.push(snapshot);
          } else if (op.kind === "create") {
            const created = await chrome.bookmarks.create({
              parentId: resolveParent(op.parentId),
              index: op.index,
              title: op.title,
              url: op.url
            });
            resolvedIds.set(op.tempId, created.id);
            createdIds[op.tempId] = created.id;
          } else if (op.kind === "move") {
            await chrome.bookmarks.move(op.id, { parentId: resolveParent(op.parentId), index: op.index });
          }
        } catch (err) {
          errors.push({ op, error: String(err?.message || err) });
        }
      }
      if (deletedEntries.length) await recordRecentlyDeleted(deletedEntries);
      return { ok: true, errors, createdIds };
    }

    // Moves an existing tab to just before/after a target tab. Recomputed
    // server-side from fresh indices (never trusts a client-supplied raw
    // index) because chrome.tabs.move's index parameter is resolved AFTER
    // the tab is removed from its old slot, so the same raw target index
    // means something different depending on which side of the target the
    // moving tab started on. Getting this wrong is exactly what caused the
    // old "p pastes based on which direction you came from" bug.
    // Cross-window moves (§4, step 13's all-windows view — pasting a cut
    // tab onto a row in a different window than it's currently in) need an
    // explicit windowId passed to chrome.tabs.move, which otherwise only
    // ever reorders a tab within whatever window it's already in even if
    // given an out-of-range index. toWindowId is derived from the real
    // target tab's own current window whenever there is one (the common
    // case); message.windowId is only consulted as a fallback for the
    // "paste directly onto a window header, no real target tab to anchor
    // to" case (picker.js's handlePaste) — see there.
    case "vimscope:move_tab": {
      const movingTab = await chrome.tabs.get(message.tabId);
      const fromIndex = movingTab.index;
      const fromWindowId = movingTab.windowId;
      let toIndex;
      let toWindowId = message.windowId ?? fromWindowId;
      if (message.targetTabId == null) {
        toIndex = -1;
      } else if (message.targetTabId === message.tabId) {
        return { ok: true };
      } else {
        const targetTab = await chrome.tabs.get(message.targetTabId);
        toWindowId = targetTab.windowId;
        const sameWindow = toWindowId === fromWindowId;
        const adjustedTargetIndex = sameWindow && fromIndex < targetTab.index ? targetTab.index - 1 : targetTab.index;
        toIndex = message.placement === "before" ? adjustedTargetIndex : adjustedTargetIndex + 1;
      }
      markExpectedTab(message.tabId);
      await chrome.tabs.move(message.tabId, { index: toIndex, windowId: toWindowId });
      const movedTab = await chrome.tabs.get(message.tabId);
      await recordAction({
        type: "move_tab",
        tabId: message.tabId,
        fromIndex,
        fromWindowId,
        toIndex: movedTab.index,
        toWindowId: movedTab.windowId
      });
      return { ok: true };
    }

    // Closes a whole window at once (§4, step 13 — `dd` on a window-header
    // row in all-windows view). Captures each tab's url/pinned state
    // (sorted into their original tab-strip order) before closing so `u`
    // can recreate the window in one step — see the window_close/
    // remove_window_by_id applyEntry cases below for how.
    case "vimscope:close_window": {
      const win = await chrome.windows.get(message.windowId, { populate: true });
      const tabs = (win.tabs || [])
        .sort((a, b) => a.index - b.index)
        .map((t) => ({ url: t.url, pinned: t.pinned }));
      (win.tabs || []).forEach((t) => markExpectedTab(t.id));
      await chrome.windows.remove(message.windowId);
      await recordAction({ type: "window_close", tabs });
      return { ok: true };
    }

    case "vimscope:undo":
      return { ok: await performUndo() };

    case "vimscope:redo":
      return { ok: await performRedo() };

    default:
      return undefined;
  }
}

function serializeTab(tab) {
  return {
    id: tab.id,
    windowId: tab.windowId,
    index: tab.index,
    title: tab.title,
    url: tab.url,
    favIconUrl: tab.favIconUrl,
    active: tab.active,
    pinned: tab.pinned,
    // Whether the tab is producing sound right now (Chrome's own tab strip
    // speaker icon) — a live signal, not something mutated by any action of
    // ours, so it's only ever as fresh as whichever vimscope:get_tabs call
    // last fetched it (picker open, or a refresh() after a mutation), same
    // as every other field here.
    audible: !!tab.audible
  };
}

// Strips real bookmark ids/parentId out of a chrome.bookmarks.getSubTree()
// result, recursively — what's left (title, url, children) is exactly
// enough to recreate the node faithfully via chrome.bookmarks.create()
// later, without accidentally referencing an id that may no longer (or
// may never again) exist.
function stripBookmarkIds(node) {
  const clean = { title: node.title };
  if (node.url) clean.url = node.url;
  if (node.children) clean.children = node.children.map(stripBookmarkIds);
  return clean;
}

// Captures a restorable snapshot of a bookmark/folder right before it's
// deleted, appending it to deletedEntries (the caller writes the batch to
// storage once, after the whole ops loop finishes). Best-effort: if the
// node's already gone by the time we look (e.g. an earlier op in the same
// batch already removed it transitively via its parent folder), there's
// nothing to snapshot and this silently does nothing — the delete call
// right after this one will likewise just no-op.
// Reads a node's current data before it's deleted — has to happen before
// the delete, obviously, but is kept separate from actually recording it
// (see the "delete" case above) so a snapshot only gets logged once the
// deletion itself is confirmed to have succeeded.
async function captureDeletionSnapshot(id) {
  try {
    const [node] = await chrome.bookmarks.getSubTree(id);
    let parentTitle = "";
    if (node.parentId) {
      try {
        const [parentNode] = await chrome.bookmarks.get(node.parentId);
        parentTitle = parentNode?.title || "";
      } catch (err) {
        // parent already gone too — leave parentTitle blank, the options
        // page's restore falls back to a sensible default location anyway.
      }
    }
    return {
      title: node.title,
      url: node.url,
      parentId: node.parentId || null,
      parentTitle,
      deletedAt: Date.now(),
      tree: stripBookmarkIds(node)
    };
  } catch (err) {
    // Node already gone — nothing to capture.
    return null;
  }
}

async function recordRecentlyDeleted(entries) {
  const result = await chrome.storage.local.get(RECENTLY_DELETED_KEY);
  const cutoff = Date.now() - RECENTLY_DELETED_RETENTION_MS;
  const existing = (result[RECENTLY_DELETED_KEY] || []).filter((e) => e.deletedAt >= cutoff);
  await chrome.storage.local.set({ [RECENTLY_DELETED_KEY]: [...existing, ...entries] });
}

async function getStack(key) {
  const result = await chrome.storage.session.get(key);
  return result[key] || [];
}

async function setStack(key, stack) {
  await chrome.storage.session.set({ [key]: stack });
}

async function getUndoCap() {
  const result = await chrome.storage.local.get(UNDO_CAP_KEY);
  const cap = result[UNDO_CAP_KEY];
  return Number.isFinite(cap) && cap > 0 ? cap : DEFAULT_UNDO_CAP;
}

function trimStack(stack, cap) {
  if (stack.length > cap) stack.splice(0, stack.length - cap);
  return stack;
}

async function recordAction(entry) {
  const cap = await getUndoCap();
  const undoStack = await getStack(UNDO_KEY);
  undoStack.push(entry);
  trimStack(undoStack, cap);
  await setStack(UNDO_KEY, undoStack);
  await setStack(REDO_KEY, []);
}

// Each entry type's apply function performs the mutation and returns the
// companion entry to push onto the *other* stack, so undo/redo can keep
// oscillating indefinitely without needing separate forward/inverse code paths.
async function applyEntry(entry, direction) {
  switch (entry.type) {
    case "materialize_tab": {
      markExpectedCreate();
      const newTab = await chrome.tabs.create({
        windowId: entry.tab.windowId,
        index: entry.tab.index,
        url: entry.tab.url,
        pinned: entry.tab.pinned,
        active: false
      });
      return { type: "remove_tab_by_id", tabId: newTab.id, tab: entry.tab };
    }

    case "remove_tab_by_id": {
      markExpectedTab(entry.tabId);
      await chrome.tabs.remove(entry.tabId);
      return { type: "materialize_tab", tab: entry.tab };
    }

    // Batch counterparts of the two above, for vimscope:close_tabs (§ bulk
    // select / D range-close) — same companion-swap pattern, just N tabs at
    // once instead of one, so undo/redo still oscillate cleanly.
    case "materialize_tabs": {
      markExpectedCreate(entry.tabs.length);
      const newTabs = [];
      for (const t of entry.tabs) {
        const newTab = await chrome.tabs.create({
          windowId: t.windowId,
          index: t.index,
          url: t.url,
          pinned: t.pinned,
          active: false
        });
        newTabs.push(newTab);
      }
      return { type: "remove_tabs_by_id", tabIds: newTabs.map((t) => t.id), tabs: entry.tabs };
    }

    case "remove_tabs_by_id": {
      entry.tabIds.forEach(markExpectedTab);
      await chrome.tabs.remove(entry.tabIds);
      return { type: "materialize_tabs", tabs: entry.tabs };
    }

    case "move_tab": {
      const targetIndex = direction === "undo" ? entry.fromIndex : entry.toIndex;
      // fromWindowId/toWindowId are undefined on entries recorded before
      // cross-window moves existed (§4, step 13) — falls back to whatever
      // window the tab's already in, same as chrome.tabs.move's own
      // behavior when windowId is omitted, so old entries in an in-flight
      // undo stack keep working exactly as before.
      const targetWindowId = direction === "undo" ? entry.fromWindowId : entry.toWindowId;
      const moveOptions = { index: targetIndex };
      if (targetWindowId != null) moveOptions.windowId = targetWindowId;
      markExpectedTab(entry.tabId);
      await chrome.tabs.move(entry.tabId, moveOptions);
      return entry;
    }

    // Whole-window close (§4, step 13 — `dd` on a window-header row).
    // Mirrors materialize_tab/remove_tab_by_id's companion-swap pattern
    // exactly, just at window granularity: undoing a close recreates the
    // window (chrome.windows.create's url array preserves tab order for
    // free; pinned state is restored as a separate pass afterward, since
    // windows.create has no per-tab pinned option) and hands back
    // remove_window_by_id — carrying the NEW window's id, since closing and
    // recreating a window can never reuse its original id — as the
    // companion for the redo stack. Redoing (remove_window_by_id) closes it
    // again and hands window_close back for the undo stack, so this
    // oscillates indefinitely like every other entry type here.
    case "window_close": {
      markExpectedCreate(entry.tabs.length);
      const win = await chrome.windows.create({ url: entry.tabs.map((t) => t.url) });
      const createdTabs = (await chrome.tabs.query({ windowId: win.id })).sort((a, b) => a.index - b.index);
      for (let i = 0; i < createdTabs.length; i++) {
        if (entry.tabs[i]?.pinned) await chrome.tabs.update(createdTabs[i].id, { pinned: true });
      }
      return { type: "remove_window_by_id", windowId: win.id };
    }

    case "remove_window_by_id": {
      const win = await chrome.windows.get(entry.windowId, { populate: true });
      (win.tabs || []).forEach((t) => markExpectedTab(t.id));
      await chrome.windows.remove(entry.windowId);
      return { type: "window_close", tabs: entry.tabs };
    }

    // Insert-family's `i` — symmetric like move_tab just above: undo
    // navigates back to the pre-edit URL, redo forward to the typed one,
    // same entry pushed back onto the opposite stack either way.
    case "update_tab_url": {
      const targetUrl = direction === "undo" ? entry.previousUrl : entry.newUrl;
      await chrome.tabs.update(entry.tabId, { url: targetUrl });
      return entry;
    }

    default:
      return null;
  }
}

async function performUndo() {
  const undoStack = await getStack(UNDO_KEY);
  const entry = undoStack.pop();
  if (!entry) return false;
  await setStack(UNDO_KEY, undoStack);

  const companion = await applyEntry(entry, "undo");
  if (companion) {
    const cap = await getUndoCap();
    const redoStack = await getStack(REDO_KEY);
    redoStack.push(companion);
    trimStack(redoStack, cap);
    await setStack(REDO_KEY, redoStack);
  }
  return true;
}

async function performRedo() {
  const redoStack = await getStack(REDO_KEY);
  const entry = redoStack.pop();
  if (!entry) return false;
  await setStack(REDO_KEY, redoStack);

  const companion = await applyEntry(entry, "redo");
  if (companion) {
    const cap = await getUndoCap();
    const undoStack = await getStack(UNDO_KEY);
    undoStack.push(companion);
    trimStack(undoStack, cap);
    await setStack(UNDO_KEY, undoStack);
  }
  return true;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Injects (idempotently) and toggles the overlay. On some heavy client-
// rendered sites (observed on LeetCode problem pages and ChatGPT chats),
// the injected script can throw partway through its own setup — most
// likely a page-level Trusted Types CSP blocking an innerHTML write inside
// the content script — before it ever reaches its onMessage listener
// registration. That leaves this sendMessage with nothing to talk to on
// the first attempt, even though executeScript itself succeeded. A single
// short retry covers that without resorting to a popup fallback for what
// isn't actually a "can't inject here at all" situation. (picker.js now
// also routes its own innerHTML writes through a Trusted Types policy,
// which should prevent the underlying throw in the first place — this
// retry is a cheap backstop regardless.)
async function toggleOverlay(tabId, mode, windowId, startInSearch, startInInsert) {
  // Includes global-hotkeys.js here too (experimental branch) as a backstop:
  // the static content_scripts injection only runs on a real page load, so a
  // tab left open since before the extension was reloaded, or a site that
  // navigates via its own in-app routing (e.g. YouTube) without a real
  // load in between, would otherwise never get the persistent bare-/-and-o
  // listener until its next real navigation. Using any of the real hotkeys
  // here ensures it becomes active on that tab from that point forward too.
  // global-hotkeys.js is idempotency-guarded, so re-injecting it where it's
  // already running is a harmless no-op.
  await chrome.scripting.executeScript({ target: { tabId }, files: ["picker.js", "overlay.js", "global-hotkeys.js"] });
  const message = { type: "vimscope:toggle", mode, windowId, startInSearch, startInInsert };
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    await delay(150);
    await chrome.tabs.sendMessage(tabId, message);
  }
}

async function openPicker(mode, opts = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const windowId = tab?.windowId;

  if (tab?.id) {
    try {
      await toggleOverlay(tab.id, mode, windowId, opts.startInSearch, opts.startInInsert);
      return;
    } catch (err) {
      // Restricted page (chrome://, Web Store, other extension pages, PDF viewer, etc.)
      // — content scripts can't be injected there. Fall back to a popup window below.
    }
  }

  await openPopupWindow(mode, windowId, opts.startInSearch, opts.startInInsert);
}

// Used for the "keep picker open after activating a tab" setting, and
// unconditionally by the empty-list fallback's forced reopen onto its new
// blank.html tab (see vimscope:finalize_pending_close above). Unlike
// openPicker() (used for the actual hotkey), this NEVER crosses from one
// display type to the other: if the picker was an overlay and the new tab
// can't support one, it just doesn't reopen at all, rather than silently
// popping a window instead. Flipping between a floating overlay and a
// separate OS window while chaining through tabs is jarring — the user has
// to hit the hotkey again on that tab if they still want it. For the
// blank.html case specifically: Chrome disallows content-script injection
// into any chrome-extension:// page, so the "overlay" branch below always
// fails there and is caught/skipped — harmless, since blank.js already
// bootstrapped the overlay itself directly on that page. The "popup"
// branch doesn't depend on injection at all, so it's this call that
// actually (re)opens the picker in that case.
async function reopenPicker(mode, displayType, startInInsert) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const windowId = tab.windowId;

  if (displayType === "popup") {
    await openPopupWindow(mode, windowId, false, startInInsert);
    return;
  }

  try {
    await toggleOverlay(tab.id, mode, windowId, false, startInInsert);
  } catch (err) {
    // Can't inject an overlay here — skip reopening rather than falling back to a popup.
  }
}

async function openPopupWindow(mode, windowId, startInSearch, startInInsert) {
  const search = (startInSearch ? "&startInSearch=1" : "") + (startInInsert ? "&startInInsert=1" : "");
  // markExpectedCreate() + popupWindowIds (both declared alongside the rest
  // of the external-change undo bridging, above) — this window's one tab
  // (hosting popup.html) isn't a real browsing tab, so its own creation
  // shouldn't get recorded as an external "tab opened" undo entry.
  markExpectedCreate();
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL(`popup.html?mode=${mode}&windowId=${windowId ?? ""}${search}`),
    type: "popup",
    width: PICKER_WIDTH,
    height: PICKER_HEIGHT
  });
  popupWindowIds.add(win.id);
}
