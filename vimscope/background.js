// custom-commands.js — the custom-command step catalog and parser, shared
// with the content scripts (see runCustomCommand() below).
importScripts("custom-commands.js");
importScripts("media-menu.js");
// video-stamps.js — the video timestamp bookmarks' URL and title format.
importScripts("video-stamps.js");
// Page sections: the bookmark format (see that file).
importScripts("page-sections.js");
// The settings, as data — for the : line's set step.
importScripts("settings-catalog.js");
// github-sync.js — the GitHub backup of settings and bookmarks (its
// schedules run here); the two keymap files are what it writes bindings from.
importScripts("picker-keymap.js");
importScripts("page-nav-keymap.js");
importScripts("github-sync.js");
// configs.js: whole sets of settings to switch between (Options → Configs).
importScripts("configs.js");
importScripts("supporter.js");

const PICKER_WIDTH = 760;
const PICKER_HEIGHT = 480;

const UNDO_KEY = "vimscopeUndoStack";
const REDO_KEY = "vimscopeRedoStack";
const UNDO_CAP_KEY = "vimscopeUndoCap";
const DEFAULT_UNDO_CAP = 1000;

const RECENTLY_DELETED_KEY = "vimscopeRecentlyDeleted";
const SHARED_MARKS_KEY = "vimscopeSharedMarks"; // page-nav-keymap.js's SHARED_MARKS_KEY
// How long they're kept: options page, "vimscopeRecentlyDeletedDays"
// (default 7) — the bookmark backup's period is meant to match it.
async function recentlyDeletedRetentionMs() {
  const GS = globalThis.VimscopeGithubSync;
  const key = GS ? GS.RETENTION_DAYS_KEY : "vimscopeRecentlyDeletedDays";
  const r = await chrome.storage.local.get(key);
  const days = Number.isInteger(r[key]) && r[key] >= 1 && r[key] <= 365 ? r[key] : 7;
  return days * 24 * 60 * 60 * 1000;
}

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

// Where the page's Ctrl+O / Ctrl+I (stepTabHistory()) have got to in each
// window's log: window → index. None: at its end, on the newest.
const TAB_HISTORY_POS_KEY = "vimscopeTabHistoryPos";
// One change to the log at a time: two quick activations each read it
// before the other had written, and one was lost.
let tabHistoryChain = Promise.resolve();
function inTabHistory(fn) {
  const run = tabHistoryChain.then(fn);
  tabHistoryChain = run.catch(() => {});
  return run;
}
// The tab stepTabHistory() is switching to: going back or forward isn't a
// new place in the log.
let tabHistoryTarget = null;

async function loadTabHistory(windowId) {
  const r = await chrome.storage.session.get([TAB_HISTORY_KEY, TAB_HISTORY_POS_KEY]);
  const history = r[TAB_HISTORY_KEY] || {};
  const positions = r[TAB_HISTORY_POS_KEY] || {};
  const list = history[String(windowId)] || [];
  const at = positions[String(windowId)];
  return { history, positions, list, pos: Number.isInteger(at) && at >= 0 && at < list.length ? at : list.length - 1 };
}

chrome.tabs.onActivated.addListener((activeInfo) => {
  if (tabHistoryTarget === activeInfo.tabId) return;
  return inTabHistory(async () => {
    const localResult = await chrome.storage.local.get(TAB_HISTORY_LIMIT_KEY);
    const limit =
      Number.isFinite(localResult[TAB_HISTORY_LIMIT_KEY]) && localResult[TAB_HISTORY_LIMIT_KEY] > 0
        ? localResult[TAB_HISTORY_LIMIT_KEY]
        : DEFAULT_TAB_HISTORY_LIMIT;
    const winKey = String(activeInfo.windowId);
    const { history, positions, list, pos } = await loadTabHistory(activeInfo.windowId);
    // Gone back with Ctrl+O, then off somewhere else: the tab it was from is
    // logged first, so going back from here returns to it (as vim's jumplist).
    const from = list[pos];
    if (from && pos < list.length - 1 && from.tabId !== activeInfo.tabId && list[list.length - 1].tabId !== from.tabId) {
      list.push({ tabId: from.tabId, timestamp: Date.now() });
    }
    // Skip a duplicate consecutive entry — onActivated can occasionally
    // re-fire for the same tab with nothing in between, which isn't a real
    // "visited somewhere else and came back" revisit.
    if (!list.length || list[list.length - 1].tabId !== activeInfo.tabId) list.push({ tabId: activeInfo.tabId, timestamp: Date.now() });
    if (list.length > limit) list.splice(0, list.length - limit);
    history[winKey] = list;
    delete positions[winKey];
    await chrome.storage.session.set({ [TAB_HISTORY_KEY]: history, [TAB_HISTORY_POS_KEY]: positions });
  });
});

// The tab a window is on when there's no log for it yet (the browser or
// vimscope just started) was never switched to: it starts the log.
inTabHistory(async () => {
  const r = await chrome.storage.session.get(TAB_HISTORY_KEY);
  const history = r[TAB_HISTORY_KEY] || {};
  let added = false;
  for (const tab of await chrome.tabs.query({ active: true })) {
    if (history[String(tab.windowId)]?.length) continue;
    history[String(tab.windowId)] = [{ tabId: tab.id, timestamp: Date.now() }];
    added = true;
  }
  if (added) await chrome.storage.session.set({ [TAB_HISTORY_KEY]: history });
}).catch(() => {});

// Ctrl+O / Ctrl+I on a page: back (-1) or forward (1) through the window's
// log, what tabs mode's o / O walk. Tabs closed or moved to another window
// since are passed over. → false at the end of it.
function stepTabHistory(tab, dir, count) {
  return inTabHistory(async () => {
    const { positions, list, pos } = await loadTabHistory(tab.windowId);
    const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
    const open = new Set((await chrome.tabs.query({ windowId: tab.windowId })).map((t) => t.id));
    let here = active ? active.id : tab.id;
    let found = null;
    let i = pos;
    for (let left = Math.max(1, count); left; left--) {
      do i += dir;
      while (i >= 0 && i < list.length && (!open.has(list[i].tabId) || list[i].tabId === here));
      if (i < 0 || i >= list.length) break;
      found = i;
      here = list[i].tabId;
    }
    if (found === null || here === (active && active.id)) return false;
    positions[String(tab.windowId)] = found;
    await chrome.storage.session.set({ [TAB_HISTORY_POS_KEY]: positions });
    tabHistoryTarget = here;
    try {
      await chrome.tabs.update(here, { active: true });
    } finally {
      // onActivated is delivered by now, or within a moment of it.
      const mine = here;
      setTimeout(() => tabHistoryTarget === mine && (tabHistoryTarget = null), 150);
    }
    return true;
  });
}

// Cleans up a closed window's history entry — without this, a long browsing
// session that opens/closes many windows over time would leave this object
// growing forever in storage.
chrome.windows.onRemoved.addListener(async (windowId) => {
  await setWindowName(windowId, "");
  await inTabHistory(async () => {
    const { history, positions } = await loadTabHistory(windowId);
    const winKey = String(windowId);
    if (!(winKey in history)) return;
    delete history[winKey];
    delete positions[winKey];
    await chrome.storage.session.set({ [TAB_HISTORY_KEY]: history, [TAB_HISTORY_POS_KEY]: positions });
  });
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
// Which addresses Vimscope opens for a page's scripts (they ask on your
// behalf: page-nav.js, page-elements.js, site-modes.js, vomnibar.js).
// Websites can't open data:, file:, chrome: or blob: pages themselves
// (data: pages are a phishing trick, with no real site in the address
// bar); Vimscope opening one for them would get round that.
// - A link on the page (F, element hints, site modes' "open in a
//   background tab"): http and https only.
// - What you typed, pasted (p — a page can put text on your clipboard
//   when you copy from it), edited (ge) or picked in the vomnibar: any
//   address but data:, blob:, filesystem: and javascript: (which Chrome
//   refuses anyway). chrome:// and file:// you can still type yourself.
function urlProtocol(url) {
  try {
    return new URL(String(url)).protocol;
  } catch (err) {
    return "";
  }
}
function pageLinkOk(url) {
  return ["http:", "https:"].includes(urlProtocol(url));
}
function typedUrlOk(url) {
  const p = urlProtocol(url);
  return !!p && !["data:", "blob:", "filesystem:", "javascript:", "vbscript:"].includes(p);
}

// A removed setting (2026-12-10: an opt-in to draw the picker into
// websites, which let them read it): any value left from trying it, gone.
chrome.storage.local.remove("vimscopePickerInPage").catch(() => {});

chrome.tabs.onZoomChange.addListener((zoomChangeInfo) => {
  chrome.tabs
    .sendMessage(zoomChangeInfo.tabId, {
      type: "vimscope:zoom_changed",
      zoomFactor: zoomChangeInfo.newZoomFactor
    })
    .catch(() => {});
  // On a website the picker is in a frame of Vimscope's own (frame.html),
  // which tabs.sendMessage doesn't reach: told too, tagged with its tab.
  chrome.runtime
    .sendMessage({ type: "vimscope:zoom_changed", zoomFactor: zoomChangeInfo.newZoomFactor, vimscopeTabId: zoomChangeInfo.tabId })
    .catch(() => {});
});

// Live tab-list refresh relay (picker.js's setUpLiveTabsRefresh(), tabs mode
// only): a tabs-mode picker left open shows the tab strip changing live.
// Each open tabs-mode picker holds a "vimscope:live-tabs" port for as
// long as it's open; these tab-event listeners are registered only while
// at least one such port exists, and only those ports are messaged.
// Originally the listeners were top-level and every event broadcast to
// every open tab — so with no picker open anywhere, every page load,
// title/favicon/audio change and tab switch still woke this service
// worker and then every tab's renderer. Registering them dynamically
// (rather than top-level) also means they don't wake a sleeping service
// worker at all; an open port keeps it awake for as long as it's needed.
// Debounced since a single page load alone fires onUpdated many times in
// a row (status, favIconUrl, title, audible...).
const liveTabsPorts = new Set();
let tabsChangedBroadcastTimer = null;
// Not pushed back by each new event (it was: a folder opening fired them
// non-stop, and nothing was sent till it was done): sent this long after
// the first, then again after the next. Tabs mode paces its refreshes
// itself (vimscopeLiveRefreshMs).
const TABS_CHANGED_BROADCAST_DEBOUNCE_MS = 100;
const LIVE_TAB_EVENTS = ["onCreated", "onRemoved", "onUpdated", "onMoved", "onAttached", "onDetached", "onActivated"];

function scheduleTabsChangedBroadcast() {
  if (tabsChangedBroadcastTimer) return;
  tabsChangedBroadcastTimer = setTimeout(() => {
    tabsChangedBroadcastTimer = null;
    for (const port of liveTabsPorts) {
      try {
        port.postMessage({ type: "vimscope:tabs_changed" });
      } catch (err) {
        liveTabsPorts.delete(port);
      }
    }
  }, TABS_CHANGED_BROADCAST_DEBOUNCE_MS);
}

function setLiveTabListeners(on) {
  for (const name of LIVE_TAB_EVENTS) {
    if (on) chrome.tabs[name].addListener(scheduleTabsChangedBroadcast);
    else chrome.tabs[name].removeListener(scheduleTabsChangedBroadcast);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "vimscope:live-tabs") return;
  if (!liveTabsPorts.size) setLiveTabListeners(true);
  liveTabsPorts.add(port);
  port.onDisconnect.addListener(() => {
    liveTabsPorts.delete(port);
    if (!liveTabsPorts.size) {
      setLiveTabListeners(false);
      clearTimeout(tabsChangedBroadcastTimer);
    }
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

// ---------------------------------------------------------------------------
// Slow loading (options page, off by default): while the computer isn't
// busy, cached placeholders are loaded for real in the background, one at
// a time, every few seconds, so clicking into one later is instant.
//
// The CPU is sampled every 2 s (chrome.system.cpu: each core's busy and
// idle time; the share that wasn't idle). A placeholder is loaded when:
//   - it's been vimscopeSlowLoadEvery seconds (30) since the last one;
//   - every sample in the last 10 s was under vimscopeSlowLoadMaxCpu (25%)
//     — a page it just loaded starts that window over, so its own work
//     (YouTube's scripts) has to die down first;
//   - free memory, from chrome.system.memory — under the floor
//     (vimscopeSlowLoadMinFreeMem, 20% of it free), it waits;
//   - a page still loading in any tab (one it loaded, or anything else),
//     it waits;
//   - otherwise it loads one placeholder: in the window you're in first,
//     the nearest to your tab, then the other windows.
// In a page it loads, anything that starts playing — video or audio — is
// paused until you play it yourself (see slowLoadPauseGuard). Not muted:
// paused is enough, and muting would hide sound you later choose to play.
// The slow-loader command (autoload pause / resume / toggle / status)
// pauses it for this browser session (vimscopeSlowLoadPaused, session
// storage) without turning the option off.
// With no placeholders left it stops, and starts again when one is made.
const SLOW_LOAD_KEY = "vimscopeSlowLoad";
const SLOW_LOAD_EVERY_KEY = "vimscopeSlowLoadEvery";
const SLOW_LOAD_CPU_KEY = "vimscopeSlowLoadMaxCpu";
const SLOW_LOAD_MEM_KEY = "vimscopeSlowLoadMinFreeMem";
const SLOW_LOAD_PAUSED_KEY = "vimscopeSlowLoadPaused"; // session: paused by the autoload command
const SLOW_LOAD_ALARM = "vimscope-slow-load";
const slowLoad = { timer: 0, prevCpu: null, last: null, samples: [], lastLoad: 0, lastActivity: 0 };

async function slowLoadSettings() {
  const r = await chrome.storage.local.get([SLOW_LOAD_KEY, SLOW_LOAD_EVERY_KEY, SLOW_LOAD_CPU_KEY, SLOW_LOAD_MEM_KEY]);
  const num = (v, def, lo, hi) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Math.min(hi, Math.max(lo, Number(v))) : def);
  return {
    on: r[SLOW_LOAD_KEY] === true,
    every: num(r[SLOW_LOAD_EVERY_KEY], 30, 3, 600),
    maxCpu: num(r[SLOW_LOAD_CPU_KEY], 25, 5, 100),
    minFreeMem: num(r[SLOW_LOAD_MEM_KEY], 20, 0, 90)
  };
}

// The share (0–1) of CPU time that wasn't idle since the last call, or
// null the first time (nothing to compare with yet) or without the API.
async function cpuBusySinceLast() {
  if (!chrome.system || !chrome.system.cpu) return null;
  const info = await chrome.system.cpu.getInfo();
  const sum = { idle: 0, total: 0 };
  for (const p of info.processors || []) {
    sum.idle += p.usage.idle;
    sum.total += p.usage.total;
  }
  const prev = slowLoad.prevCpu;
  slowLoad.prevCpu = sum;
  if (!prev || sum.total <= prev.total) return null;
  return Math.min(1, Math.max(0, 1 - (sum.idle - prev.idle) / (sum.total - prev.total)));
}

async function freeMemoryShare() {
  if (!chrome.system || !chrome.system.memory) return null;
  const m = await chrome.system.memory.getInfo();
  return m.capacity > 0 ? m.availableCapacity / m.capacity : null;
}

function slowLoadSchedule(ms) {
  if (slowLoad.timer) return;
  slowLoad.timer = setTimeout(() => {
    slowLoad.timer = 0;
    slowLoadTick().catch(() => {});
  }, ms);
}

// Starts it (after a moment) if it's on and isn't already going.
async function slowLoadKick() {
  const cfg = await slowLoadSettings();
  if (!cfg.on) {
    chrome.alarms.clear(SLOW_LOAD_ALARM).catch(() => {});
    return;
  }
  // A once-a-minute backstop: the service worker can be stopped between
  // ticks; the alarm wakes it and starts it again.
  chrome.alarms.get(SLOW_LOAD_ALARM).then((a) => a || chrome.alarms.create(SLOW_LOAD_ALARM, { periodInMinutes: 1 }), () => {});
  slowLoadSchedule(2000);
}

// The CPU is sampled every 2 s; a page is loaded only when it's been at
// least `every` seconds since the last one AND every sample in the last
// QUIET_MS was under the limit — "quiet for a while", not "the average
// since last time was low", which a heavy page's spike could hide in.
const SLOW_LOAD_SAMPLE_MS = 2000;
const SLOW_LOAD_QUIET_MS = 10000;

async function slowLoadPaused() {
  const r = await chrome.storage.session.get(SLOW_LOAD_PAUSED_KEY).catch(() => ({}));
  return r[SLOW_LOAD_PAUSED_KEY] === true;
}

// The autoload command: "pause" | "resume" | "toggle" | "status" → a line.
async function slowLoadCommand(what) {
  const cfg = await slowLoadSettings();
  let paused = await slowLoadPaused();
  if (what === "toggle") what = paused ? "resume" : "pause";
  if (what === "pause" || what === "resume") {
    paused = what === "pause";
    await chrome.storage.session.set({ [SLOW_LOAD_PAUSED_KEY]: paused });
    if (!paused) slowLoadKick().catch(() => {});
  }
  const left = (await chrome.tabs.query({})).filter((t) => t.url && t.url.startsWith(LAZY_TAB_URL_PREFIX)).length;
  const state = !cfg.on ? "off (turn it on in the options page)" : paused ? "paused" : "on";
  return `Autoloader ${state} · ${left} cached tab${left === 1 ? "" : "s"} left`;
}

async function slowLoadTick() {
  const cfg = await slowLoadSettings();
  if (!cfg.on) return;
  if (await slowLoadPaused()) {
    slowLoad.last = { at: Date.now(), did: "paused (autoload resume)" };
    slowLoad.samples = [];
    return; // stops; resume kicks it again
  }
  const tabs = await chrome.tabs.query({});
  const lazy = tabs.filter((t) => t.url && t.url.startsWith(LAZY_TAB_URL_PREFIX) && !t.active);
  if (!lazy.length) {
    slowLoad.prevCpu = null;
    slowLoad.samples = [];
    slowLoad.last = { at: Date.now(), did: "nothing to load" };
    return; // stops; a new placeholder (or the alarm) starts it again
  }
  const now = Date.now();
  const busy = await cpuBusySinceLast().catch(() => null);
  if (busy != null) slowLoad.samples = [...(slowLoad.samples || []), { at: now, busy }].filter((x) => now - x.at <= SLOW_LOAD_QUIET_MS);
  const recent = slowLoad.samples || [];
  const peak = recent.length ? Math.max(...recent.map((x) => x.busy)) : null;
  const haveCpu = !!(chrome.system && chrome.system.cpu);
  const free = await freeMemoryShare().catch(() => null);
  const loading = tabs.some((t) => t.status === "loading" && !(t.url || "").startsWith(LAZY_TAB_URL_PREFIX));
  const wait = slowLoad.lastLoad ? cfg.every * 1000 - (now - slowLoad.lastLoad) : 0;
  // You opened, closed or brought back tabs: a whole period from then too,
  // so it doesn't add its load on top of theirs.
  const waitActivity = slowLoad.lastActivity ? cfg.every * 1000 - (now - slowLoad.lastActivity) : 0;
  let did;
  if (haveCpu && recent.length < SLOW_LOAD_QUIET_MS / SLOW_LOAD_SAMPLE_MS - 1) did = "measuring";
  else if (peak != null && peak * 100 > cfg.maxCpu) did = `waiting: CPU up to ${Math.round(peak * 100)}% in the last ${SLOW_LOAD_QUIET_MS / 1000} s`;
  else if (free != null && free * 100 < cfg.minFreeMem) did = `waiting: ${Math.round(free * 100)}% memory free`;
  else if (loading) did = "waiting: a page is still loading";
  else if (waitActivity > 0 && waitActivity >= wait) did = `waiting: tabs opened or closed, next in ${Math.ceil(waitActivity / 1000)} s`;
  else if (wait > 0) did = `next in ${Math.ceil(wait / 1000)} s`;
  else {
    const [focused] = await chrome.windows.getLastFocused().then((w) => [w], () => [null]);
    const activeIn = new Map(tabs.filter((t) => t.active).map((t) => [t.windowId, t.index]));
    const score = (t) => (focused && t.windowId === focused.id ? 0 : 1e6) + Math.abs(t.index - (activeIn.get(t.windowId) ?? 0));
    const next = lazy.slice().sort((x, y) => score(x) - score(y))[0];
    const target = unwrapLazyUrl(next.url);
    if (target && target !== next.url) {
      await slowLoadMarkPausing(next.id);
      if (!next.mutedInfo || !next.mutedInfo.muted) {
        const m = await chrome.storage.session.get(SLOW_LOAD_TEMP_MUTE_KEY).catch(() => ({}));
        await chrome.storage.session.set({ [SLOW_LOAD_TEMP_MUTE_KEY]: [...(m[SLOW_LOAD_TEMP_MUTE_KEY] || []).filter((id) => id !== next.id), next.id] });
        await chrome.tabs.update(next.id, { muted: true }).catch(() => {});
      }
      await chrome.tabs.update(next.id, { url: target }).catch(() => {});
      slowLoad.lastLoad = now;
      // Its own load counts against the next one: the quiet window starts over.
      slowLoad.samples = [];
      did = `loaded ${target}`;
    } else did = "skipped one";
  }
  slowLoad.last = { at: now, did, cpu: peak, free };
  slowLoadSchedule(SLOW_LOAD_SAMPLE_MS);
}

// Videos in a page it loads stay paused until you play one yourself. A
// guard injected as the page loads pauses anything that starts playing on
// its own — YouTube's autoplay — until your first click, tap or key press
// in that page. Not just while the tab is hidden: Chrome holds back
// autoplay in a tab that's never been shown and starts it the moment you
// switch to it, so a guard that stopped there let it play.
const SLOW_LOAD_PAUSE_KEY = "vimscopeSlowLoadPause"; // session: tab ids to guard
async function slowLoadMarkPausing(tabId) {
  const r = await chrome.storage.session.get(SLOW_LOAD_PAUSE_KEY);
  const ids = (r[SLOW_LOAD_PAUSE_KEY] || []).filter((id) => id !== tabId);
  await chrome.storage.session.set({ [SLOW_LOAD_PAUSE_KEY]: [...ids, tabId] });
}
function slowLoadPauseGuard() {
  if (window.__vimscopeSlowLoadGuard) return;
  window.__vimscopeSlowLoadGuard = true;
  const pause = (el) => {
    try {
      if (el && typeof el.pause === "function" && !el.paused) el.pause();
    } catch {}
  };
  const onPlay = (e) => pause(e.target);
  // Media events don't bubble, but they go through the capture phase —
  // in this document; ones inside shadow roots are caught by the sweep.
  document.addEventListener("play", onPlay, true);
  document.addEventListener("playing", onPlay, true);
  // Every half second: anything playing (and, every few sweeps, inside
  // shadow roots too). For up to 10 minutes; the play listener stays.
  const deep = (root, out) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.tagName === "VIDEO" || el.tagName === "AUDIO") out.push(el);
      if (el.shadowRoot) deep(el.shadowRoot, out);
    }
    return out;
  };
  let sweeps = 0;
  const sweep = () => {
    const list = sweeps++ % 6 === 0 ? deep(document, []) : document.querySelectorAll("video, audio");
    list.forEach(pause);
  };
  sweep();
  const timer = setInterval(sweep, 500);
  const stopTimer = setTimeout(() => clearInterval(timer), 10 * 60 * 1000);
  // Your first click, tap or key in the page: from then on, play is yours.
  const off = (e) => {
    if (!e.isTrusted) return;
    clearInterval(timer);
    clearTimeout(stopTimer);
    document.removeEventListener("play", onPlay, true);
    document.removeEventListener("playing", onPlay, true);
    for (const t of ["pointerdown", "keydown", "touchstart"]) window.removeEventListener(t, off, true);
  };
  for (const t of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(t, off, true);
}
// Stopping it before it starts: in the page's own world, play() itself
// refuses (as Chrome's autoplay block does: a NotAllowedError, which
// players like YouTube's handle by showing their play button) until your
// first click, tap or key press there. Pausing on the play event alone
// let a fraction of a second play — audible.
function slowLoadBlockAutoplay() {
  if (window.__vimscopeAutoplayBlock) return;
  window.__vimscopeAutoplayBlock = true;
  const proto = HTMLMediaElement.prototype;
  const play = proto.play;
  let yours = false;
  const kinds = ["pointerdown", "keydown", "touchstart"];
  const onYou = (e) => {
    if (!e.isTrusted) return;
    yours = true;
    for (const t of kinds) window.removeEventListener(t, onYou, true);
  };
  for (const t of kinds) window.addEventListener(t, onYou, true);
  proto.play = function () {
    if (yours) return play.apply(this, arguments);
    try {
      this.pause();
    } catch {}
    return Promise.reject(new DOMException("vimscope: autoplay is held until you click or press a key in this page", "NotAllowedError"));
  };
}

// Both guards into a frame (or all of them): the page-world play() block
// and the pause-whatever-starts guard (for media with the autoplay
// attribute, which plays without calling play()).
async function slowLoadGuardFrames(target) {
  await chrome.scripting.executeScript({ target, func: slowLoadBlockAutoplay, world: "MAIN", injectImmediately: true }).catch(() => {});
  await chrome.scripting.executeScript({ target, func: slowLoadPauseGuard, injectImmediately: true }).catch(() => {});
}

// And as a backstop, muted while it loads: from the moment it's loaded
// until 3 s after it's done, or until you go to it, whichever is first
// (only if it wasn't muted already, so your own mute is never undone).
const SLOW_LOAD_TEMP_MUTE_KEY = "vimscopeSlowLoadTempMute"; // session: tab ids
async function slowLoadUnmute(tabId) {
  const r = await chrome.storage.session.get(SLOW_LOAD_TEMP_MUTE_KEY).catch(() => ({}));
  const ids = r[SLOW_LOAD_TEMP_MUTE_KEY] || [];
  if (!ids.includes(tabId)) return;
  await chrome.storage.session.set({ [SLOW_LOAD_TEMP_MUTE_KEY]: ids.filter((id) => id !== tabId) });
  await chrome.tabs.update(tabId, { muted: false }).catch(() => {});
}

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== "loading" && info.status !== "complete") return;
  const r = await chrome.storage.session.get(SLOW_LOAD_PAUSE_KEY).catch(() => ({}));
  const ids = r[SLOW_LOAD_PAUSE_KEY] || [];
  if (!ids.includes(tabId)) return;
  // The page's content script asks for them at document_start too
  // (vimscope:slow_load_hello) — earliest; these are for frames and in
  // case it didn't. At "loading" the new page may not be there yet (that
  // injection can land in the placeholder and fail); at "complete" it is
  // — then the tab is done with: the guards live in its page from there on.
  await slowLoadGuardFrames({ tabId, allFrames: true });
  if (info.status === "complete") {
    const now = await chrome.storage.session.get(SLOW_LOAD_PAUSE_KEY).catch(() => ({}));
    await chrome.storage.session.set({ [SLOW_LOAD_PAUSE_KEY]: (now[SLOW_LOAD_PAUSE_KEY] || []).filter((id) => id !== tabId) });
    setTimeout(() => slowLoadUnmute(tabId).catch(() => {}), 3000);
  }
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  slowLoadUnmute(tabId).catch(() => {});
});

// Opening, closing or undoing tabs is load of its own: the loader waits a
// whole period after the last one before loading another.
function slowLoadNoteActivity() {
  slowLoad.lastActivity = Date.now();
}
chrome.tabs.onRemoved.addListener(async (tabId) => {
  chrome.storage.session.get("vimscopeMultiFollowTabs").then(({ vimscopeMultiFollowTabs: tabs = [] }) => {
    if (tabs.includes(tabId)) chrome.storage.session.set({ vimscopeMultiFollowTabs: tabs.filter((id) => id !== tabId) });
  });
  slowLoadNoteActivity();
  const tm = await chrome.storage.session.get(SLOW_LOAD_TEMP_MUTE_KEY).catch(() => ({}));
  if ((tm[SLOW_LOAD_TEMP_MUTE_KEY] || []).includes(tabId)) await chrome.storage.session.set({ [SLOW_LOAD_TEMP_MUTE_KEY]: tm[SLOW_LOAD_TEMP_MUTE_KEY].filter((id) => id !== tabId) });
  const g = await chrome.storage.session.get(SLOW_LOAD_PAUSE_KEY).catch(() => ({}));
  if ((g[SLOW_LOAD_PAUSE_KEY] || []).includes(tabId)) await chrome.storage.session.set({ [SLOW_LOAD_PAUSE_KEY]: g[SLOW_LOAD_PAUSE_KEY].filter((id) => id !== tabId) });
});
// A placeholder made: starts it if it had stopped.
chrome.tabs.onCreated.addListener((tab) => {
  slowLoadNoteActivity();
  if ((tab.pendingUrl || tab.url || "").startsWith(LAZY_TAB_URL_PREFIX)) slowLoadKick().catch(() => {});
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SLOW_LOAD_ALARM) slowLoadKick().catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes[SLOW_LOAD_KEY] || changes[SLOW_LOAD_EVERY_KEY])) slowLoadKick().catch(() => {});
});
slowLoadKick().catch(() => {});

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

// The same four strategies, as shared helpers: vimscope:create_tab (§8's
// folder opens) and undo/redo reopening closed tabs (applyEntry()'s
// materialize_tab/materialize_tabs/window_close) both go through these.
// strategyUrl() picks the URL to create the tab with: "cached" swaps an
// http(s) page for a lazy.html placeholder (anything else — a new-tab page,
// chrome:// — is cheap or can't be redirected to, so it opens as-is).
// afterCreate() schedules the discard the two discard strategies need.
// The Vimscope Tutor's pages nobody visits (filler tabs): always opened
// cached, whatever the strategy, so a run costs the computer as little as
// it can. The placeholder still shows the title and the course's icon
// (lazy.js). Sent by the course's own pages on this computer (see
// vimscope:tutor_goal), kept as { pages: { [url]: title } }.
const TUTOR_CACHED_KEY = "vimscopeTutorCached";
// And the other way: the pages the course takes you to, always opened
// loaded (and never put to sleep after), so they show at once: { loaded:
// [url] } in the same key.
let tutorCached = {};
let tutorLoaded = new Set();
const readTutorPages = (v) => {
  tutorCached = (v && v.pages) || {};
  tutorLoaded = new Set((v && v.loaded) || []);
};
chrome.storage.local.get(TUTOR_CACHED_KEY).then((r) => readTutorPages(r[TUTOR_CACHED_KEY]), () => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[TUTOR_CACHED_KEY]) readTutorPages(changes[TUTOR_CACHED_KEY].newValue);
});

function strategyUrl(url, title, mode) {
  if (url && tutorLoaded.has(url)) return url;
  if (url && Object.prototype.hasOwnProperty.call(tutorCached, url)) {
    mode = "cached";
    title = title || tutorCached[url];
  }
  if (mode !== "cached" || !url || !/^https?:/i.test(url)) return url;
  const params = new URLSearchParams({ target: url, title: title || "" });
  return LAZY_TAB_URL_PREFIX + "?" + params.toString();
}

function afterCreate(tabId, mode) {
  // The tutor's pages to keep loaded (strategyUrl): not put to sleep.
  if ((mode === "memory-saving" || mode === "full-load-discard") && tutorLoaded.size) {
    chrome.tabs.get(tabId).then(
      (t) => {
        if (!tutorLoaded.has(t.pendingUrl || t.url)) afterCreate.plain(tabId, mode);
      },
      () => {}
    );
    return;
  }
  afterCreate.plain(tabId, mode);
}
afterCreate.plain = function (tabId, mode) {
  if (mode === "memory-saving") {
    // Waits for the tab's navigation to actually commit (status "loading")
    // before discarding, rather than discarding at creation time — see
    // scheduleDiscardOnStatus()'s comment for why that earlier approach
    // left tabs permanently stuck on about:blank. Short timeout since
    // "loading" should fire almost immediately; not awaited, same
    // reasoning as full-load-discard.
    scheduleDiscardOnStatus(tabId, "loading", MEMORY_SAVING_DISCARD_TIMEOUT_MS);
  } else if (mode === "full-load-discard") {
    scheduleDiscardOnStatus(tabId, "complete", FULL_LOAD_DISCARD_TIMEOUT_MS);
  }
}

// A closed tab that was still a cached placeholder is recorded with its
// lazy.html URL; reopening goes back to the real page's URL first, so the
// undo strategy (not whatever that tab happened to be) decides how it loads.
function unwrapLazyUrl(url) {
  if (!url || !url.startsWith(LAZY_TAB_URL_PREFIX)) return url;
  return new URL(url).searchParams.get("target") || url;
}

// Options page: how undo/redo reopens closed tabs — separate from the
// folder bulk-open settings, same four strategies and the same "switch to
// another strategy at N or more tabs" fallback. Default Normal, switching
// to Cached at 20+ tabs, so undoing a big bulk close doesn't load every
// page at once.
const UNDO_RESTORE_MODE_KEY = "vimscopeUndoRestoreMode";
const UNDO_RESTORE_FALLBACK_KEY = "vimscopeUndoRestoreFallback";
const UNDO_RESTORE_FALLBACK_THRESHOLD_KEY = "vimscopeUndoRestoreFallbackThreshold";
const DEFAULT_UNDO_RESTORE_MODE = "normal";
const DEFAULT_UNDO_RESTORE_FALLBACK = "cached";
const DEFAULT_UNDO_RESTORE_FALLBACK_THRESHOLD = 20;

async function undoRestoreMode(tabCount) {
  const result = await chrome.storage.local.get([
    UNDO_RESTORE_MODE_KEY,
    UNDO_RESTORE_FALLBACK_KEY,
    UNDO_RESTORE_FALLBACK_THRESHOLD_KEY
  ]);
  const threshold =
    Number.isFinite(result[UNDO_RESTORE_FALLBACK_THRESHOLD_KEY]) && result[UNDO_RESTORE_FALLBACK_THRESHOLD_KEY] > 0
      ? result[UNDO_RESTORE_FALLBACK_THRESHOLD_KEY]
      : DEFAULT_UNDO_RESTORE_FALLBACK_THRESHOLD;
  return tabCount >= threshold
    ? result[UNDO_RESTORE_FALLBACK_KEY] || DEFAULT_UNDO_RESTORE_FALLBACK
    : result[UNDO_RESTORE_MODE_KEY] || DEFAULT_UNDO_RESTORE_MODE;
}

// Options page, both off by default: undo brings some tabs back Cached
// even when its strategy says load them.
//   vimscopeUndoCachedSitesOn + vimscopeUndoCachedSites: heavy sites
//     ("youtube.com", the site and its subdomains).
//   vimscopeUndoLoadLimitOn + vimscopeUndoLoadLimit (4): in a run of
//     undos, only the first N tabs load; a 15 s pause starts a new run.
// The loader (slowLoadTick) loads them later, or you do by opening them.
const UNDO_RUN_GAP_MS = 15000;
const undoRun = { at: 0, loaded: 0 };
function siteListMatches(list, url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch (err) {
    return false;
  }
  return String(list || "")
    .split(/[\s,]+/)
    .map((x) => x.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, ""))
    .filter(Boolean)
    .some((site) => host === site || host.endsWith("." + site));
}
// One strategy per tab (urls: the real pages, unwrapped). landing: the
// index that must load (a reopened window's active tab), or -1.
async function undoTabModes(urls, baseMode, landing = -1) {
  const r = await chrome.storage.local.get([
    "vimscopeUndoCachedSitesOn",
    "vimscopeUndoCachedSites",
    "vimscopeUndoLoadLimitOn",
    "vimscopeUndoLoadLimit"
  ]);
  const sites = r.vimscopeUndoCachedSitesOn === true ? (typeof r.vimscopeUndoCachedSites === "string" ? r.vimscopeUndoCachedSites : "youtube.com") : "";
  const limit = r.vimscopeUndoLoadLimitOn === true ? (Number.isFinite(r.vimscopeUndoLoadLimit) ? Math.max(0, r.vimscopeUndoLoadLimit) : 4) : Infinity;
  const now = Date.now();
  if (now - undoRun.at > UNDO_RUN_GAP_MS) undoRun.loaded = 0;
  undoRun.at = now;
  return urls.map((url, i) => {
    const page = /^https?:/i.test(url || "");
    if (i === landing) {
      if (page) undoRun.loaded++;
      return baseMode;
    }
    if (baseMode === "cached" || !page) return baseMode;
    if (sites && siteListMatches(sites, url)) return "cached";
    if (undoRun.loaded >= limit) return "cached";
    undoRun.loaded++;
    return baseMode;
  });
}

// Where b / Ctrl+B / ZZ put their folder — options.html, "bar" (the
// default) or "other". Bookmarks bar is Chromium's id "1", Other
// bookmarks "2"; falls back by position if this profile's tree is shaped
// differently.
const SESSION_BOOKMARK_LOCATION_KEY = "vimscopeSessionBookmarkLocation";

// ---------------------------------------------------------------------------
// Video timestamps (video-stamps.js, page-nav's g t / g r / g T): bookmarks
// whose URL carries #vimscope-t=…. The bookmarks are the only copy, so a
// timestamp moved, renamed or deleted in bookmarks mode is the same here.
// New ones go next to the video's other timestamps, or else into Other
// bookmarks › Vimscope timestamps › <video title>. Each of those video
// folders starts with a plain link to the video itself, titled like it.

function stampOf(node) {
  const VS = globalThis.VimscopeVideoStamps;
  const p = VS.parseStamp(node.url);
  if (!p) return null;
  return { id: node.id, parentId: node.parentId, index: node.index, url: node.url, title: node.title, start: p.start, end: p.end, color: p.color, label: VS.labelFromTitle(node.title) };
}

async function stampNodesFor(url) {
  const VS = globalThis.VimscopeVideoStamps;
  const key = VS.videoKey(url);
  const [root] = await chrome.bookmarks.getTree();
  const out = [];
  const walk = (n) => {
    if (n.url) {
      if (n.url.includes("#" + VS.HASH_KEY + "=") && VS.videoKey(n.url) === key) out.push(n);
    } else (n.children || []).forEach(walk);
  };
  walk(root);
  return out;
}

async function stampFolder(url, videoTitle) {
  const VS = globalThis.VimscopeVideoStamps;
  const existing = await stampNodesFor(url);
  if (existing.length) {
    // The folder holding most of them (one moved off by hand doesn't count).
    const counts = new Map();
    for (const n of existing) counts.set(n.parentId, (counts.get(n.parentId) || 0) + 1);
    const best = [...counts].sort((x, y) => y[1] - x[1])[0][0];
    const [parent] = await chrome.bookmarks.get(best);
    return { id: parent.id, name: parent.title };
  }
  const [root] = await chrome.bookmarks.getTree();
  const roots = root.children || [];
  const other = roots.find((r) => r.id === "2") || roots[1] || roots[0];
  let top = (other.children || []).find((c) => !c.url && c.title === VS.FOLDER_NAME);
  if (!top) top = await chrome.bookmarks.create({ parentId: other.id, title: VS.FOLDER_NAME });
  const name = String(videoTitle || "Video").slice(0, 200);
  const kids = await chrome.bookmarks.getChildren(top.id);
  let folder = kids.find((c) => !c.url && c.title === name);
  if (!folder) folder = await chrome.bookmarks.create({ parentId: top.id, title: name });
  return { id: folder.id, name: folder.title };
}

// The link to the video (titled like the folder) at the top of a Vimscope timestamps ›
// <video> folder: made if missing, moved back up if it isn't first. Only
// in vimscope's own video folders — a folder you moved timestamps into by
// hand is left alone.
async function ensureVideoLink(folderId, url) {
  const VS = globalThis.VimscopeVideoStamps;
  try {
    const [folder] = await chrome.bookmarks.get(String(folderId));
    if (!folder || folder.url || !folder.parentId) return;
    const [parent] = await chrome.bookmarks.get(folder.parentId);
    if (!parent || parent.title !== VS.FOLDER_NAME) return;
    const key = VS.videoKey(url);
    const kids = await chrome.bookmarks.getChildren(folder.id);
    const link = kids.find((n) => n.url && !VS.parseStamp(n.url) && VS.videoKey(n.url) === key);
    if (!link) {
      await chrome.bookmarks.create({ parentId: folder.id, index: 0, title: folder.title, url: VS.videoPageUrl(url) });
    } else {
      if (link.index !== 0) await chrome.bookmarks.move(link.id, { parentId: folder.id, index: 0 });
      // Links made while they were titled "▶ <title>": just the title.
      if (link.title.startsWith("▶ ")) await chrome.bookmarks.update(link.id, { title: link.title.slice(2) });
    }
  } catch {}
}

async function stampsMessage(message) {
  const VS = globalThis.VimscopeVideoStamps;
  try {
    switch (message.type) {
      case "vimscope:stamps_get": {
        const nodes = await stampNodesFor(message.url);
        // Folders made before the video link was added get theirs now.
        for (const parentId of new Set(nodes.map((n) => n.parentId))) await ensureVideoLink(parentId, message.url);
        const stamps = (await stampNodesFor(message.url)).map(stampOf).filter(Boolean).sort(VS.byTime);
        return { ok: true, stamps };
      }
      case "vimscope:stamps_add": {
        const start = Number(message.start);
        const end = message.end == null ? null : Number(message.end);
        if (!Number.isFinite(start) || (end != null && !Number.isFinite(end))) return { ok: false, error: "no time" };
        const stamp = { start, end, label: String(message.label || "").trim(), color: VS.toHex(message.color) || VS.DEFAULT_COLOR };
        const folder = await stampFolder(message.url, message.videoTitle);
        await ensureVideoLink(folder.id, message.url);
        // Kept in time order inside the folder: before the first later one.
        const kids = await chrome.bookmarks.getChildren(folder.id);
        const later = kids.find((n) => {
          const p = n.url && VS.parseStamp(n.url);
          return p && p.start > start;
        });
        const node = await chrome.bookmarks.create({
          parentId: folder.id,
          ...(later ? { index: later.index } : {}),
          title: VS.stampTitle(stamp),
          url: VS.stampUrl(message.url, stamp)
        });
        return { ok: true, stamp: stampOf(node), folder: `${VS.FOLDER_NAME} › ${folder.name}` };
      }
      case "vimscope:stamps_update": {
        const [node] = await chrome.bookmarks.get(String(message.id));
        const cur = stampOf(node);
        if (!cur) return { ok: false, error: "not a timestamp any more" };
        const next = {
          start: cur.start,
          end: cur.end,
          label: "label" in message ? String(message.label || "").trim() : cur.label,
          color: "color" in message ? VS.toHex(message.color) || cur.color : cur.color
        };
        await chrome.bookmarks.update(node.id, { title: VS.stampTitle(next), url: VS.stampUrl(node.url, next) });
        return { ok: true };
      }
      case "vimscope:stamps_remove": {
        const items = [];
        for (const id of message.ids || []) {
          try {
            const [node] = await chrome.bookmarks.get(String(id));
            items.push({ parentId: node.parentId, index: node.index, title: node.title, url: node.url });
            await chrome.bookmarks.remove(node.id);
          } catch {}
        }
        return { ok: true, items };
      }
      case "vimscope:stamps_restore": {
        const stamps = [];
        for (const item of (message.items || []).slice().sort((a, b) => a.index - b.index)) {
          let node;
          try {
            node = await chrome.bookmarks.create({ parentId: item.parentId, index: item.index, title: item.title, url: item.url });
          } catch {
            // Its folder went too: next to the video's other timestamps.
            const folder = await stampFolder(item.url, "Video");
            await ensureVideoLink(folder.id, item.url);
            node = await chrome.bookmarks.create({ parentId: folder.id, title: item.title, url: item.url });
          }
          stamps.push(stampOf(node));
        }
        return { ok: true, stamps: stamps.filter(Boolean) };
      }
    }
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
  return { ok: false };
}

// ---------------------------------------------------------------------------
// Page sections (page-sections.js, page-nav's g s / g S, the e menu's and
// visual mode's S): bookmarks whose URL carries #vimscope-sec=…, kept like
// timestamps — the bookmarks are the only copy; new ones go next to the
// page's others, or else into Other bookmarks › Vimscope page sections ›
// <page title>, which starts with a link to the page.

function psecOf(node) {
  const PS = globalThis.VimscopePageSections;
  const p = PS.parseSection(node.url);
  if (!p) return null;
  return { id: node.id, parentId: node.parentId, index: node.index, url: node.url, title: node.title, a: p.a, b: p.b, color: p.color, label: PS.labelFromTitle(node.title) };
}

async function psecNodesFor(url) {
  const PS = globalThis.VimscopePageSections;
  const key = PS.pageKey(url);
  const [root] = await chrome.bookmarks.getTree();
  const out = [];
  const walk = (n) => {
    if (n.url) {
      if (n.url.includes("#" + PS.HASH_KEY + "=") && PS.pageKey(n.url) === key) out.push(n);
    } else (n.children || []).forEach(walk);
  };
  walk(root);
  return out;
}

async function psecFolder(url, pageTitle) {
  const PS = globalThis.VimscopePageSections;
  const existing = await psecNodesFor(url);
  if (existing.length) {
    const counts = new Map();
    for (const n of existing) counts.set(n.parentId, (counts.get(n.parentId) || 0) + 1);
    const best = [...counts].sort((x, y) => y[1] - x[1])[0][0];
    const [parent] = await chrome.bookmarks.get(best);
    return { id: parent.id, name: parent.title };
  }
  const [root] = await chrome.bookmarks.getTree();
  const roots = root.children || [];
  const other = roots.find((r) => r.id === "2") || roots[1] || roots[0];
  let top = (other.children || []).find((c) => !c.url && c.title === PS.FOLDER_NAME);
  if (!top) top = await chrome.bookmarks.create({ parentId: other.id, title: PS.FOLDER_NAME });
  const name = String(pageTitle || "Page").slice(0, 200);
  const kids = await chrome.bookmarks.getChildren(top.id);
  let folder = kids.find((c) => !c.url && c.title === name);
  if (!folder) folder = await chrome.bookmarks.create({ parentId: top.id, title: name });
  return { id: folder.id, name: folder.title };
}

// The link to the page at the top of its Vimscope page sections folder
// (made if missing, moved back up if it isn't first) — only in
// vimscope's own page folders.
async function ensurePageLink(folderId, url) {
  const PS = globalThis.VimscopePageSections;
  try {
    const [folder] = await chrome.bookmarks.get(String(folderId));
    if (!folder || folder.url || !folder.parentId) return;
    const [parent] = await chrome.bookmarks.get(folder.parentId);
    if (!parent || parent.title !== PS.FOLDER_NAME) return;
    const key = PS.pageKey(url);
    const kids = await chrome.bookmarks.getChildren(folder.id);
    const link = kids.find((n) => n.url && !PS.parseSection(n.url) && PS.pageKey(n.url) === key);
    if (!link) await chrome.bookmarks.create({ parentId: folder.id, index: 0, title: folder.title, url: key });
    else if (link.index !== 0) await chrome.bookmarks.move(link.id, { parentId: folder.id, index: 0 });
  } catch {}
}

async function psecMessage(message) {
  const PS = globalThis.VimscopePageSections;
  const VS = globalThis.VimscopeVideoStamps;
  try {
    switch (message.type) {
      case "vimscope:psec_get": {
        const nodes = await psecNodesFor(message.url);
        for (const parentId of new Set(nodes.map((n) => n.parentId))) await ensurePageLink(parentId, message.url);
        const sections = (await psecNodesFor(message.url)).map(psecOf).filter(Boolean);
        return { ok: true, sections };
      }
      case "vimscope:psec_add": {
        const sec = { a: message.a, b: message.b || null, label: String(message.label || "").trim(), color: VS.toHex(message.color) || VS.DEFAULT_COLOR };
        const url = PS.sectionUrl(message.url, sec);
        const parsed = PS.parseSection(url);
        if (!parsed) return { ok: false, error: "no place on the page" };
        const folder = await psecFolder(message.url, message.pageTitle);
        await ensurePageLink(folder.id, message.url);
        // Kept in page order inside the folder: before the first one lower down.
        const kids = await chrome.bookmarks.getChildren(folder.id);
        const later = kids.find((n) => {
          const p = n.url && PS.parseSection(n.url);
          return p && p.a.pct > parsed.a.pct;
        });
        const node = await chrome.bookmarks.create({
          parentId: folder.id,
          ...(later ? { index: later.index } : {}),
          title: PS.sectionTitle({ ...parsed, label: sec.label }),
          url
        });
        return { ok: true, section: psecOf(node), folder: `${PS.FOLDER_NAME} › ${folder.name}` };
      }
      case "vimscope:psec_update": {
        const [node] = await chrome.bookmarks.get(String(message.id));
        const cur = psecOf(node);
        if (!cur) return { ok: false, error: "not a page section any more" };
        const next = {
          a: cur.a,
          b: cur.b,
          label: "label" in message ? String(message.label || "").trim() : cur.label,
          color: "color" in message ? VS.toHex(message.color) || cur.color : cur.color
        };
        await chrome.bookmarks.update(node.id, { title: PS.sectionTitle(next), url: PS.sectionUrl(node.url, next) });
        return { ok: true };
      }
      case "vimscope:psec_remove": {
        const items = [];
        for (const id of message.ids || []) {
          try {
            const [node] = await chrome.bookmarks.get(String(id));
            items.push({ parentId: node.parentId, index: node.index, title: node.title, url: node.url });
            await chrome.bookmarks.remove(node.id);
          } catch {}
        }
        return { ok: true, items };
      }
      case "vimscope:psec_restore": {
        const sections = [];
        for (const item of (message.items || []).slice().sort((a, b) => a.index - b.index)) {
          let node;
          try {
            node = await chrome.bookmarks.create({ parentId: item.parentId, index: item.index, title: item.title, url: item.url });
          } catch {
            const folder = await psecFolder(item.url, "Page");
            await ensurePageLink(folder.id, item.url);
            node = await chrome.bookmarks.create({ parentId: folder.id, title: item.title, url: item.url });
          }
          sections.push(psecOf(node));
        }
        return { ok: true, sections: sections.filter(Boolean) };
      }
    }
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
  return { ok: false };
}

async function sessionBookmarkParent() {
  const result = await chrome.storage.local.get(SESSION_BOOKMARK_LOCATION_KEY);
  const other = result[SESSION_BOOKMARK_LOCATION_KEY] === "other";
  const [root] = await chrome.bookmarks.getTree();
  const roots = root.children || [];
  const node = other ? roots.find((r) => r.id === "2") || roots[1] || roots[0] : roots.find((r) => r.id === "1") || roots[0];
  return { id: node.id, name: other ? "Other bookmarks" : "the Bookmarks bar" };
}

// Closes a window by closing its tabs rather than with windows.remove():
// Brave's "Warn me before closing a window with multiple tabs" asks on
// windows.remove() too, which got in the way of ZZ. Closing the last tab
// still closes the window, without the prompt.
async function closeWindowQuietly(windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  if (tabs.length) await chrome.tabs.remove(tabs.map((t) => t.id));
  else await chrome.windows.remove(windowId);
}

// ---------------------------------------------------------------------
// Media in other tabs (tabs mode's M, page navigation's g p, custom
// command steps). Runs mediaAction() in every frame of the tab — so an
// embedded player in an iframe counts too — which needs host permission
// (manifest host_permissions). Chrome's own pages and unloaded tabs can't
// be reached; those are counted as failed, not errors.
//
// Injected, so it must be self-contained. "probe" counts playing media;
// "pause" pauses it, marking what it paused; "play" resumes what was
// marked, else the media that had been started, else the first video;
// "resume" is "play" without that last fallback, so a page's never-played
// videos (backgrounds, ads) don't start.
function mediaAction(action) {
  const els = Array.from(document.querySelectorAll("video, audio"));
  const playing = els.filter((m) => !m.paused && !m.ended);
  if (action === "probe") return { playing: playing.length, total: els.length };
  if (action === "pause") {
    for (const m of playing) {
      m.dataset.vimscopePaused = "1";
      m.pause();
    }
    return { changed: playing.length };
  }
  let targets = els.filter((m) => m.dataset.vimscopePaused === "1");
  if (!targets.length) {
    const started = els.filter((m) => m.paused && m.currentTime > 0 && !m.ended);
    targets = started.length ? [started[0]] : action === "resume" ? [] : els.filter((m) => m.tagName === "VIDEO").slice(0, 1);
  }
  for (const m of targets) {
    delete m.dataset.vimscopePaused;
    m.play().catch(() => {});
  }
  return { changed: targets.length };
}

// → [{ playing, total } | { changed }] summed over frames, or null if the
// tab can't be scripted.
async function runMediaAction(tabId, action) {
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: mediaAction, args: [action] });
    const sum = { playing: 0, total: 0, changed: 0 };
    for (const r of results) for (const k of Object.keys(sum)) sum[k] += r.result?.[k] || 0;
    return sum;
  } catch (err) {
    return null;
  }
}

// action "toggle": pause if anything in these tabs is playing, else play.
async function toggleMediaInTabs(tabIds, action) {
  let act = action;
  if (act === "toggle") {
    const probes = await Promise.all(tabIds.map((id) => runMediaAction(id, "probe")));
    if (!probes.some((p) => p && p.total)) return { ok: false, error: "no video or audio on " + (tabIds.length === 1 ? "that tab" : "those tabs") };
    act = probes.some((p) => p && p.playing) ? "pause" : "play";
  }
  let changed = 0;
  let failed = 0;
  for (const id of tabIds) {
    const r = await runMediaAction(id, act);
    if (r) changed += r.changed;
    else failed++;
  }
  return { ok: true, action: act, changed, failed };
}

// Page marks, shared mode: "a on any page goes to the page holding mark a
// — its open tab if there is one (an asleep tab wakes up), else a new tab —
// and that tab scrolls to the spot (page-nav.js's vimscope:go_to_mark).
function waitForTabLoaded(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let timer = null;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") done();
    };
    timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === "complete" && !t.discarded && done(), done);
  });
}

// Shared mode's "" — the spot the last jump left, in whichever tab:
// { url, title, x, y, path, tabId }. Session storage, so it outlives the
// service worker sleeping but not the browser.
const MARK_BACK_KEY = "vimscopeMarkBack";
function backStore() {
  return chrome.storage.session || chrome.storage.local;
}
async function setMarkBack(from, tab) {
  if (!from || !from.url) return;
  await backStore().set({ [MARK_BACK_KEY]: { ...from, tabId: tab ? tab.id : null } });
}

// Switches to the tab showing spot.url (preferring spot.tabId, then the
// active one), or opens it, and has it scroll to the spot.
async function goToSpot(spot, key) {
  const sameUrl = (u) => (u || "").split("#")[0] === spot.url;
  const tabs = await chrome.tabs.query({});
  let tab =
    tabs.find((t) => t.id === spot.tabId && sameUrl(t.url)) || tabs.find((t) => t.active && sameUrl(t.url)) || tabs.find((t) => sameUrl(t.url));
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    tab = await chrome.tabs.create({ url: spot.url, active: true });
  }
  await waitForTabLoaded(tab.id);
  const message = { type: "vimscope:go_to_mark", key, mark: spot };
  for (let i = 0; i < 5; i++) {
    try {
      await chrome.tabs.sendMessage(tab.id, message);
      return { ok: true };
    } catch (err) {
      await delay(300);
    }
  }
  return { ok: true, scrolled: false };
}

async function goToSharedMark(key, from, senderTab) {
  const marks = (await chrome.storage.local.get(SHARED_MARKS_KEY))[SHARED_MARKS_KEY] || {};
  const mark = marks[key];
  if (!mark || !mark.url) return { ok: false };
  await setMarkBack(from, senderTab);
  return goToSpot(mark, key);
}

// The marks list's preview (page-nav.js), shared mode: moving onto another
// page's mark switches to its open tab and reopens the list there. The
// session — where M was pressed, and every tab the preview has scrolled —
// is kept so q/Esc can put them all back (and Enter all but the one you
// stay on). Closed pages aren't opened just to preview them.
const MARKS_PREVIEW_KEY = "vimscopeMarksPreview";

// Open pages' URLs in tabs mode's order: this window first, then the rest.
async function tabOrderUrls(senderTab) {
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  if (senderTab) windows.sort((a, b) => (b.id === senderTab.windowId) - (a.id === senderTab.windowId));
  const urls = [];
  for (const win of windows) {
    for (const t of (win.tabs || []).sort((a, b) => a.index - b.index)) {
      const url = (t.url || "").split("#")[0];
      if (url && !urls.includes(url)) urls.push(url);
    }
  }
  return urls;
}

async function marksPreviewFollow(message, senderTab) {
  let session = (await backStore().get(MARKS_PREVIEW_KEY))[MARKS_PREVIEW_KEY];
  if (message.start || !session) {
    const origin = message.state && message.state.origin;
    session = { origin: origin ? { ...origin, tabId: senderTab ? senderTab.id : null } : null, touched: [] };
  }
  if (senderTab && !session.touched.includes(senderTab.id)) session.touched.push(senderTab.id);
  const sameUrl = (u) => (u || "").split("#")[0] === message.url;
  const tabs = await chrome.tabs.query({});
  const tab = tabs.find((t) => t.active && sameUrl(t.url)) || tabs.find((t) => sameUrl(t.url));
  if (!tab) {
    await backStore().set({ [MARKS_PREVIEW_KEY]: session });
    return { ok: false, closed: true };
  }
  if (!session.touched.includes(tab.id)) session.touched.push(tab.id);
  await backStore().set({ [MARKS_PREVIEW_KEY]: session });
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  await waitForTabLoaded(tab.id);
  const open = { type: "vimscope:marks_list_open", state: { ...message.state, cursorKey: message.key } };
  for (let i = 0; i < 5; i++) {
    try {
      await chrome.tabs.sendMessage(tab.id, open);
      return { ok: true };
    } catch (err) {
      await delay(300);
    }
  }
  return { ok: true, opened: false };
}

async function marksPreviewEnd(cancel, senderTab) {
  const session = (await backStore().get(MARKS_PREVIEW_KEY))[MARKS_PREVIEW_KEY];
  await backStore().set({ [MARKS_PREVIEW_KEY]: null });
  if (!session) return { ok: false };
  const me = senderTab ? senderTab.id : null;
  for (const id of session.touched) {
    if (id === me) continue;
    chrome.tabs.sendMessage(id, { type: "vimscope:marks_preview_restore" }).catch(() => {});
  }
  const origin = session.origin;
  if (cancel) {
    if (origin && origin.tabId != null && origin.tabId !== me) {
      try {
        const tab = await chrome.tabs.get(origin.tabId);
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
      } catch {}
    }
  } else if (origin) await setMarkBack(origin, { id: origin.tabId });
  return { ok: true };
}

// "" in shared mode: here becomes the new back spot (so "" again
// returns), and we go to the old one — in this tab, the caller scrolls
// itself ({ spot }); elsewhere, goToSpot.
async function goBackFromMark(here, senderTab) {
  const back = (await backStore().get(MARK_BACK_KEY))[MARK_BACK_KEY];
  if (!back || !back.url) return { ok: false };
  await setMarkBack(here, senderTab);
  if (senderTab && here && back.url === here.url && (back.tabId == null || back.tabId === senderTab.id)) return { ok: true, spot: back };
  return goToSpot(back, '"');
}

// Tabs mode's S (super search): the text on every open page, so a search
// can find a tab by what's on it, not just its title and URL. Read fresh
// each time S is turned on and never stored. Asleep (discarded) tabs,
// Vimscope's own placeholders and pages the browser keeps extensions out of
// (chrome://, the Web Store) can't be read and are left out. `key` is the
// text that says what the page is (its heading, author or channel, and its
// description) and ranks above ordinary page text.
function readPageText() {
  const parts = [];
  const add = (v) => {
    const t = (v || "").replace(/\s+/g, " ").trim();
    if (t && !parts.includes(t)) parts.push(t);
  };
  for (const name of ["description", "author", "og:title", "og:description", "og:site_name", "twitter:title"]) {
    add(document.querySelector(`meta[name="${name}"], meta[property="${name}"]`)?.content);
  }
  document.querySelectorAll('[itemprop="author"] [itemprop="name"]').forEach((el) => add(el.getAttribute("content") || el.textContent));
  // YouTube swaps pages without reloading, so its metadata tags can be
  // from an earlier video — the channel name on screen is the live one.
  document.querySelectorAll('h1, [rel="author"], ytd-watch-metadata #owner #channel-name, ytd-channel-name#channel-name').forEach((el) => add(el.textContent));
  const body = document.body ? document.body.innerText || "" : "";
  return { key: parts.join(" · ").slice(0, 4000), body: body.replace(/\s+/g, " ").slice(0, 300000) };
}

async function pageTexts() {
  const tabs = await chrome.tabs.query({});
  const own = chrome.runtime.getURL("");
  const texts = {};
  let unread = 0;
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.discarded || !/^(https?|file):/i.test(tab.url || "") || (tab.url || "").startsWith(own)) {
        unread++;
        return;
      }
      const read = chrome.scripting
        .executeScript({ target: { tabId: tab.id }, func: readPageText })
        .then((r) => r?.[0]?.result || null)
        .catch(() => null);
      const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 2000));
      const result = await Promise.race([read, timeout]);
      if (result) texts[tab.id] = result;
      else unread++;
    })
  );
  return { ok: true, texts, unread };
}

// g p: pause what's playing in every other tab; when nothing else is
// playing, resume media in every other tab — what g p paused, and any
// video you'd started and paused yourself (not never-played ones).
async function pauseOtherMedia(exceptTabId) {
  const audible = (await chrome.tabs.query({ audible: true })).filter((t) => t.id !== exceptTabId);
  let paused = 0;
  for (const t of audible) {
    const r = await runMediaAction(t.id, "pause");
    if (r && r.changed) paused++;
  }
  if (paused) return { ok: true, action: "pause", count: paused };
  const others = (await chrome.tabs.query({})).filter((t) => t.id !== exceptTabId && !t.discarded && /^(https?|file):/i.test(t.url || ""));
  let resumed = 0;
  for (const t of others) {
    const r = await runMediaAction(t.id, "resume");
    if (r && r.changed) resumed++;
  }
  return { ok: true, action: resumed ? "play" : "none", count: resumed };
}

// Window names (tabs mode's i on a window header, and W naming a folder's
// new window after the folder) — Vimscope's own, shown on all-windows
// view's headers: Chrome has no extension API for its own window names.
// { [windowId]: name } in storage.session, since window ids don't survive
// a browser restart; a closed window's name is dropped (onRemoved above),
// but undo's window_close carries it to the reopened window.
const WINDOW_NAMES_KEY = "vimscopeWindowNames";
// Options page: whether W names its window after the folder. Default on.
const NAME_FOLDER_WINDOWS_KEY = "vimscopeNameFolderWindows";

async function getWindowNames() {
  const result = await chrome.storage.session.get(WINDOW_NAMES_KEY);
  return result[WINDOW_NAMES_KEY] || {};
}

async function setWindowName(windowId, name) {
  const names = await getWindowNames();
  const key = String(windowId);
  const trimmed = String(name || "").trim();
  if (trimmed) names[key] = trimmed;
  else if (key in names) delete names[key];
  else return;
  await chrome.storage.session.set({ [WINDOW_NAMES_KEY]: names });
}

// A window's tabs as window_close records them, in tab-strip order; active
// marks the one to land on (and load for real) when undo brings it back.
function windowCloseTabs(tabs) {
  return (tabs || [])
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((t) => ({ url: t.url, title: t.title, pinned: t.pinned, active: !!t.active }));
}

// Recreates one closed tab (as recorded by vimscope:close_tabs etc.) with
// the given strategy.
async function reopenTab(t, mode) {
  const url = unwrapLazyUrl(t.url);
  const opts = { url: strategyUrl(url, t.title, mode), pinned: t.pinned, active: false };
  // Its window closed since: the current one, at the end.
  const newTab = await chrome.tabs.create({ ...opts, windowId: t.windowId, index: t.index }).catch(() => chrome.tabs.create(opts));
  afterCreate(newTab.id, mode);
  return newTab;
}

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-tab-scope") {
    openPicker("tabs");
  } else if (command === "open-bookmark-scope") {
    openPicker("bookmarks");
  } else if (command === "open-tab-scope-search") {
    openPicker("tabs", { startInSearch: true });
  } else if (command === "bookmark-current-page") {
    bookmarkCurrentPage();
  } else if (NEW_TAB_COMMANDS[command]) {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => openNewTabSearch(tab, NEW_TAB_COMMANDS[command]));
  }
});

// Ctrl+G (global-hotkeys.js's vimscopeGlobalKeyNewTab, or the
// open-new-tab-search browser shortcut): a new tab right after `from`
// with blank.html's picker open in its "go to" bar. Not a real New Tab
// Page (Ctrl+T), which the browser opens with its address bar focused —
// an ordinary extension-page tab gets the page focused, so typing goes
// straight to the bar. windowId in the URL makes blank.js open the
// picker whatever the new-tab-page setting says.
//
// kind: what the picker opens in — "goto" (the go-to bar), "tabs" (tabs
// mode, no bar), "search" (tabs mode's fuzzy search), "bookmarks".
// Where: vimscopeNewTabPosition (options page), "right" of `from`
// (default) or "end" of the window.
const NEW_TAB_COMMANDS = {
  "open-new-tab-search": "goto",
  "open-new-tab-tabs": "tabs",
  "open-new-tab-tabs-search": "search",
  "open-new-tab-bookmarks": "bookmarks"
};
const NEW_TAB_QUERY = {
  goto: "mode=tabs",
  tabs: "mode=tabs&insert=0",
  search: "mode=tabs&insert=0&search=1",
  bookmarks: "mode=bookmarks&insert=0"
};
// A fresh window (ZZ, ZX when it's the last window, :new-window with no
// address) opens on what Ctrl+G opens: blank.html with the picker's "go
// to" bar, not the browser's own new tab. An empty windowId= makes
// blank.js open the picker whatever the new-tab-page setting says, in
// the window it lands in.
function freshWindowUrl() {
  return chrome.runtime.getURL(`blank.html?${NEW_TAB_QUERY.goto}&windowId=`);
}

async function openNewTabSearch(from, kind = "goto") {
  const windowId = from ? from.windowId : (await chrome.windows.getCurrent()).id;
  const { vimscopeNewTabPosition: where } = await chrome.storage.local.get("vimscopeNewTabPosition");
  const right = where !== "end" && from;
  const created = await chrome.tabs.create({
    url: chrome.runtime.getURL(`blank.html?${NEW_TAB_QUERY[kind] || NEW_TAB_QUERY.goto}&windowId=${windowId}`),
    active: true,
    windowId,
    ...(right ? { index: from.index + 1 } : {}),
    // Closing it goes back to `from`, like a Ctrl+T tab — see below.
    ...(from && from.id != null ? { openerTabId: from.id } : {})
  });
  if (from && from.id != null && created && created.id != null) {
    const r = await chrome.storage.session.get(NEW_TAB_ORIGINS_KEY);
    await chrome.storage.session.set({ [NEW_TAB_ORIGINS_KEY]: { ...(r[NEW_TAB_ORIGINS_KEY] || {}), [created.id]: { from: from.id, windowId } } });
  }
}

// Ctrl+W on a new-tab-key tab goes back to the tab you pressed the key
// on, as with Ctrl+T — even after typing a URL into it. openerTabId above
// usually does this by itself, but the browser can drop the opener (when
// the tab navigates, for one), so it's backed up here: session storage
// (the service worker can restart) maps new tab → { from, windowId }.
// Switching to any other tab in that window first ends it, as the
// browser does, so a close then lands wherever the browser would put you.
// That switch is timestamped (leftAt) rather than acted on, because closing
// the active tab can itself activate the next one just before onRemoved
// fires: a switch within LEFT_GRACE_MS of the close is the close's own.
const NEW_TAB_ORIGINS_KEY = "vimscopeNewTabOrigins";
const LEFT_GRACE_MS = 500;
chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  const r = await chrome.storage.session.get(NEW_TAB_ORIGINS_KEY);
  const origins = r[NEW_TAB_ORIGINS_KEY];
  if (!origins) return;
  let changed = false;
  for (const [id, o] of Object.entries(origins)) {
    if (o.windowId !== windowId) continue;
    if (Number(id) === tabId) {
      // Back on it after really leaving: the link's gone, as the
      // browser's own opener would be.
      if (o.leftAt) {
        if (Date.now() - o.leftAt > LEFT_GRACE_MS) delete origins[id];
        else delete o.leftAt;
        changed = true;
      }
    } else if (!o.leftAt) {
      o.leftAt = Date.now();
      changed = true;
    }
  }
  if (changed) await chrome.storage.session.set({ [NEW_TAB_ORIGINS_KEY]: origins });
});
chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
  const r = await chrome.storage.session.get(NEW_TAB_ORIGINS_KEY);
  const origins = r[NEW_TAB_ORIGINS_KEY];
  if (!origins || !origins[tabId]) return;
  const { from, leftAt } = origins[tabId];
  delete origins[tabId];
  await chrome.storage.session.set({ [NEW_TAB_ORIGINS_KEY]: origins });
  if (removeInfo && removeInfo.isWindowClosing) return;
  if (leftAt && Date.now() - leftAt > LEFT_GRACE_MS) return; // you'd moved on
  try {
    await chrome.tabs.update(from, { active: true });
  } catch {} // that tab's gone too
});

// Ctrl+D (added 2026-09-08, at request) — opens the picker in bookmarks
// mode's own tree browser, "bookmark-page" flavor (see createBookmarksPicker's
// bookmarkPage param): a not-yet-real bookmark for whatever tab is
// currently active, which the user then picks a real folder for (Enter)
// or discards entirely (Escape/q, nothing gets bookmarked). Note for
// anyone rebinding this: Ctrl+D is Chrome's own built-in "bookmark this
// page" shortcut, which chrome.commands may or may not let an extension's
// suggested_key actually claim depending on the browser/version — if it
// doesn't fire, rebind it manually at brave://extensions/shortcuts.
async function bookmarkCurrentPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return;
  const page = { title: tab.title || tab.url, url: tab.url };
  if (await quickBookmark(page, tab)) return;
  await openPicker("bookmark-page", { bookmarkPage: page });
}

// Quick bookmarking (options page, added 2026-11-24 at request): Ctrl+D
// — and anything else that would open the folder picker for a new
// bookmark (e's b, the marks list's b) — saves straight into one folder,
// named after the tab, without opening anything. Pressing it again within
// a few seconds takes that bookmark back out and opens the folder picker
// instead, for the times you do want to choose.
const QUICK_BOOKMARK_KEY = "vimscopeQuickBookmark"; // { on, folderId, path: [titles] }
const QUICK_AGAIN_MS = 4000;
let lastQuickBookmark = null; // { id, tabId, at, page }

async function quickBookmarkFolder(setting) {
  if (setting.folderId) {
    const [node] = await chrome.bookmarks.get(String(setting.folderId)).catch(() => []);
    if (node && !node.url) return node;
  }
  const [root] = await chrome.bookmarks.getTree();
  // The folder's id is different on another synced device: find it by
  // its path of titles instead.
  if (Array.isArray(setting.path) && setting.path.length) {
    let node = root;
    for (const title of setting.path) {
      node = (node.children || []).find((c) => !c.url && c.title === title);
      if (!node) break;
    }
    if (node && node !== root) return node;
  }
  return (root.children || []).find((c) => c.id === "1") || (root.children || [])[0] || null;
}

// True when it handled the bookmark (or the "again" that undoes one).
async function quickBookmark(page, tab) {
  const setting = (await chrome.storage.local.get(QUICK_BOOKMARK_KEY))[QUICK_BOOKMARK_KEY];
  if (!setting || !setting.on) return false;
  const hud = (text) => tab && sendToTab(tab, { type: "vimscope:hud", text }).catch(() => {});
  const last = lastQuickBookmark;
  if (last && tab && last.tabId === tab.id && Date.now() - last.at < QUICK_AGAIN_MS) {
    // The second press: undo the quick one and let the user choose.
    lastQuickBookmark = null;
    if (last.id) await chrome.bookmarks.remove(last.id).catch(() => {});
    return false;
  }
  const folder = await quickBookmarkFolder(setting);
  if (!folder) return false;
  const children = await chrome.bookmarks.getChildren(folder.id).catch(() => []);
  if (children.some((c) => c.url === page.url)) {
    lastQuickBookmark = { id: null, tabId: tab?.id, at: Date.now() };
    hud(`Already in ${folder.title || "that folder"} — Ctrl+D again to choose a folder`);
    return true;
  }
  const made = await chrome.bookmarks.create({ parentId: folder.id, title: page.title, url: page.url });
  lastQuickBookmark = { id: made.id, tabId: tab?.id, at: Date.now() };
  hud(`Bookmarked to ${folder.title || "bookmarks"} — Ctrl+D again to choose a folder instead`);
  return true;
}

// Downloads from a page (page-nav.js: f then *, the e list's d / Enter on
// a selection). A job per request, one file handed to the browser at a
// time — never more than one save dialog waiting, because the browser
// can't take a queued dialog back. Two modes:
//   "one"  each file downloads all the way before the next one starts (and
//          gets its save dialog) — the default.
//   "all"  the next one starts as soon as the last one's save dialog is
//          answered (it has a file name), so the dialogs come straight
//          after each other while the downloads run side by side.
// chrome.downloads.download() comes back as soon as the download exists,
// before its save dialog is answered, so both are watched for with
// downloads.onChanged (and a search every second, in case an event is
// missed).
// Cancelling a save dialog (Esc in it) pauses the job: that file is
// dropped and the rest go back to the tab as vimscope:download_progress
// { paused, remaining }, for the paused list. A dialog on screen blocks
// the whole browser, so that's the way to stop from inside one. Between
// dialogs, q / Esc on the page sends vimscope:download_stop, which stops
// before the next file and hands back the rest. A file already
// downloading is left alone. vimscopeDownloadAsk: "browser" (the
// browser's own "Ask where to save" decides) or "always". There's no
// "never": saveAs: false doesn't override the browser's setting — with it
// on, a dialog comes anyway.
const DOWNLOAD_ASK_KEY = "vimscopeDownloadAsk";
const downloadJobs = new Map(); // id → { urls, mode, next, started, stopped, tab, wakers }
let nextDownloadJob = 1;

// Resolves once download `id` is past `until`: "named" (its save dialog
// answered — it has a file name — or it ended), "done" (complete,
// interrupted, cancelled, erased). Or when the job is stopped.
function waitForDownload(id, until, job) {
  const past = (item) =>
    !item || item.state !== "in_progress" || (until === "named" && !!item.filename);
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      chrome.downloads.onChanged.removeListener(onChanged);
      clearInterval(poll);
      job.wakers.delete(finish);
      resolve();
    };
    const check = () =>
      chrome.downloads
        .search({ id })
        .then((items) => past(items[0]) && finish())
        .catch(finish);
    const onChanged = (delta) => {
      if (delta.id !== id) return;
      if (delta.state || (until === "named" && delta.filename)) check();
    };
    chrome.downloads.onChanged.addListener(onChanged);
    const poll = setInterval(check, 1000);
    job.wakers.add(finish);
    check();
  });
}
// Cancelled in its save dialog: it never got a file name, and it's gone
// (the browser drops it) or cancelled by the user.
function dialogCancelled(item) {
  return !item || (item.state === "interrupted" && !item.filename && item.error === "USER_CANCELED");
}
async function runDownloadJob(job) {
  const ask = (await chrome.storage.local.get(DOWNLOAD_ASK_KEY))[DOWNLOAD_ASK_KEY];
  const extra = ask === "always" ? { saveAs: true } : {};
  const progress = (more) =>
    job.tab &&
    sendToTab(job.tab, { type: "vimscope:download_progress", jobId: job.id, total: job.urls.length, started: job.started, ...more }).catch(() => {});
  // A save dialog can sit open for as long as you like; keep the service
  // worker from being shut down under the loop meanwhile.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
  try {
    while (job.next < job.urls.length && !job.stopped) {
      const url = job.urls[job.next++];
      progress({ current: url, at: job.next - 1 });
      let id;
      try {
        id = await chrome.downloads.download({ url, ...extra });
      } catch {
        continue; // a URL the browser won't download
      }
      await waitForDownload(id, job.mode === "all" ? "named" : "done", job);
      if (job.stopped) break; // q / Esc on the page meanwhile
      const [item] = await chrome.downloads.search({ id }).catch(() => []);
      if (dialogCancelled(item)) {
        job.stopped = true;
        progress({ paused: true, cancelled: url, remaining: job.urls.slice(job.next), done: job.next });
        break;
      }
      if (item.state === "complete" || (item.state === "in_progress" && item.filename)) job.started++;
    }
  } finally {
    clearInterval(keepAlive);
    downloadJobs.delete(job.id);
  }
  if (!job.stopped) progress({ finished: true });
}

// options.html's GitHub backup (github-sync.js does the work; the token
// stays in its vault, here in the background).
async function githubMessage(message) {
  const GS = globalThis.VimscopeGithubSync;
  switch (message.type) {
    case "vimscope:github_link":
      try {
        return { ok: true, login: await GS.linkToken(message.token) };
      } catch (e) {
        return { ok: false, error: String(e.message || e) };
      }
    case "vimscope:github_unlink":
      await GS.unlink();
      return { ok: true };
    // Sign in with GitHub: start shows a code; the options page then asks
    // for a poll every few seconds until it's approved.
    case "vimscope:github_device_start":
      try {
        return { ok: true, ...(await GS.deviceStart()) };
      } catch (e) {
        return { ok: false, error: String(e.message || e), code: e.code || "" };
      }
    case "vimscope:github_device_poll":
      try {
        return await GS.devicePoll(String(message.deviceCode || ""));
      } catch (e) {
        return { ok: false, error: String(e.message || e) };
      }
    case "vimscope:github_test_note":
      return { ok: await GS.testNotification() };
    case "vimscope:github_sync":
      if (!["config", "bookmarks"].includes(message.kind)) return { ok: false };
      return GS.sync(message.kind, "by hand");
    case "vimscope:github_fetch": {
      if (!["config", "bookmarks"].includes(message.kind)) return { ok: false };
      try {
        return { ok: true, text: await GS.fetchFile(message.kind) };
      } catch (e) {
        return { ok: false, error: String(e.message || e) };
      }
    }
  }
  return { ok: false };
}

// B in the e list: links into Ctrl+D's quick folder (or the Bookmarks
// bar) — several go in a new folder there, named after the page.
async function bookmarkLinks(links, folderTitle) {
  const setting = (await chrome.storage.local.get(QUICK_BOOKMARK_KEY))[QUICK_BOOKMARK_KEY] || {};
  let folder = await quickBookmarkFolder(setting);
  if (!folder) return { ok: false };
  if (links.length > 1) {
    folder = await chrome.bookmarks.create({ parentId: folder.id, title: String(folderTitle || "Links").slice(0, 200) });
  }
  for (const link of links) {
    await chrome.bookmarks.create({ parentId: folder.id, title: String(link.title || link.url).slice(0, 500), url: link.url });
  }
  return { ok: true, count: links.length, folder: folder.title || "bookmarks" };
}

// Messages that change tabs and record an undo entry run one at a time, in
// the order they arrived. Run side by side, three quick x's on heavy tabs
// (YouTube, slow to close) each read their tab's position before the
// others had gone, so undo put them back in the wrong places; and their
// undo entries were only written once the browser finished closing, so a
// u pressed meanwhile undid something older, or nothing.
const IN_ORDER = new Set([
  "vimscope:close_tabs",
  "vimscope:close_window",
  "vimscope:finalize_pending_close",
  "vimscope:create_tab",
  "vimscope:update_tab_url",
  "vimscope:move_tab",
  "vimscope:shift_tab",
  "vimscope:bookmark_session",
  "vimscope:open_in_new_window",
  "vimscope:undo",
  "vimscope:redo"
]);
// One that hangs (a tab that never finishes closing) holds the next ones
// up for IN_ORDER_MAX_MS at most, then they go ahead.
const IN_ORDER_MAX_MS = 5000;
let inOrderChain = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let run;
  if (IN_ORDER.has(message?.type) || message?.closeTabIds?.length) {
    run = inOrderChain.then(() => handleMessage(message, sender));
    const capped = Promise.race([run, new Promise((resolve) => setTimeout(resolve, IN_ORDER_MAX_MS))]);
    inOrderChain = capped.catch(() => {});
  } else {
    run = handleMessage(message, sender);
  }
  // Always an answer, a failure included: a handler that threw used to
  // send none, and the picker, holding your keys until its undo was
  // answered, froze for its whole wait.
  run.then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
  return true;
});

async function handleMessage(message, sender) {
  switch (message?.type) {
    // Options → Configs (configs.js). Only from Vimscope's own pages.
    case "vimscope:configs": {
      if (!sender || !String(sender.url || "").startsWith(chrome.runtime.getURL(""))) return { ok: false, error: "only from Vimscope's own pages" };
      return globalThis.VimscopeConfigs.handle(message);
    }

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
    // overlay.js: the picker's frame never came (a page that blocks it) —
    // the picker in a window of its own instead.
    case "vimscope:frame_failed": {
      const o = message.open || {};
      if (!sender.tab) return { ok: false };
      const mode = ["tabs", "bookmarks", "bookmark-page"].includes(o.mode) ? o.mode : "tabs";
      const page = o.bookmarkPage && typeof o.bookmarkPage.url === "string" ? { title: String(o.bookmarkPage.title || ""), url: o.bookmarkPage.url } : undefined;
      await openPopupWindow(mode, sender.tab.windowId, !!o.startInSearch, !!o.startInInsert, page);
      return { ok: true };
    }
    case "vimscope:new_tab_search":
      await openNewTabSearch(sender && sender.tab, NEW_TAB_QUERY[message.kind] ? message.kind : "goto");
      return { ok: true };

    case "vimscope:global_open": {
      if (!sender.tab) return { ok: false };
      // mode "bookmark-page" (the bare-key alternative to the Ctrl+D
      // hotkey — see global-hotkeys.js's own keyBookmarkPage) needs the
      // same {title, url} bookmarkCurrentPage() below builds from a fresh
      // chrome.tabs.query — sender.tab already has both fields for free
      // here, no extra round-trip needed.
      // message.bookmarkPage: a bookmark to something on the page rather
      // than the page itself (page-nav.js's element and mark bookmarks):
      // a web page's URL with #vimscope-at=… added.
      const own = message.bookmarkPage;
      const ownOk =
        own && typeof own.title === "string" && typeof own.url === "string" && /^https?:\/\//.test(own.url) && own.url.length < 8000;
      const bookmarkPage =
        message.mode === "bookmark-page"
          ? ownOk
            ? { title: own.title.slice(0, 300), url: own.url }
            : { title: sender.tab.title || sender.tab.url, url: sender.tab.url }
          : undefined;
      // opened: whether a picker is on its way to this page (its keys are
      // held for it until it is — global-hotkeys.js's holdKeys()).
      if (bookmarkPage && (await quickBookmark(bookmarkPage, sender.tab))) return { ok: true, opened: false };
      try {
        await sendToTab(sender.tab, {
          type: "vimscope:toggle",
          mode: message.mode,
          windowId: sender.tab.windowId,
          startInSearch: message.startInSearch,
          bookmarkPage,
          initial: await pickerInitial(message.mode, sender.tab.windowId, sender.tab.id)
        });
      } catch (err) {
        // Content script should always be reachable here; nothing further to do if not.
        return { ok: false, opened: false };
      }
      return { ok: true, opened: true };
    }
    // page-nav.js's F link hints — opened right after the sender tab, in
    // the background, same as Vimium's F (and a middle-click).
    // media-menu.js's YouTube settings: the player object only exists in
    // the page's own JavaScript world, so run ytPlayerOp there.
    case "vimscope:yt_player": {
      if (!sender.tab) return { ok: false };
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
          world: "MAIN",
          func: globalThis.VimscopeMediaMenu.ytPlayerOp,
          args: [message.op, message.arg ?? null]
        });
        return { ok: true, result: res ? res.result ?? null : null };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    }
    // options.html's GitHub backup. Only from Vimscope's own pages: never
    // from a script running in a web page (a bug there, or a taken-over
    // tab, mustn't be able to push, pull or link).
    case "vimscope:github_link":
    case "vimscope:github_unlink":
    case "vimscope:github_device_start":
    case "vimscope:github_device_poll":
    case "vimscope:github_test_note":
    case "vimscope:github_sync":
    case "vimscope:github_fetch":
      if (!sender || sender.id !== chrome.runtime.id || !String(sender.url || "").startsWith(chrome.runtime.getURL(""))) {
        return { ok: false, error: "only from Vimscope's own pages" };
      }
      return githubMessage(message);
    // A site mode's ? panel: "o" edits the mode's steps here.
    case "vimscope:open_keybindings": {
      const hash = /^[\w-]+$/.test(message.hash || "") ? "#" + message.hash : "";
      await chrome.tabs.create({ url: chrome.runtime.getURL("keybindings.html" + hash), index: sender.tab ? sender.tab.index + 1 : undefined, windowId: sender.tab?.windowId });
      return { ok: true };
    }
    case "vimscope:download": {
      const urls = (Array.isArray(message.urls) ? message.urls : []).filter(
        (u) => typeof u === "string" && /^(https?|ftp|file|data):/i.test(u)
      );
      if (!urls.length) return { ok: false };
      const job = {
        id: nextDownloadJob++,
        urls: urls.slice(0, 500),
        mode: message.mode === "all" ? "all" : "one",
        next: 0,
        started: 0,
        stopped: false,
        tab: sender.tab,
        wakers: new Set()
      };
      downloadJobs.set(job.id, job);
      // Not awaited: with save dialogs this can take as long as you do.
      runDownloadJob(job);
      return { ok: true, jobId: job.id, count: job.urls.length };
    }
    // q / Esc on the page while a job runs: stop before the next file, and
    // hand back what hadn't started.
    case "vimscope:download_stop": {
      const job = downloadJobs.get(message.jobId);
      if (!job) return { ok: false };
      job.stopped = true;
      // Don't sit waiting on the file in hand: the loop ends now.
      for (const wake of [...job.wakers]) wake();
      return { ok: true, remaining: job.urls.slice(job.next), done: job.next, total: job.urls.length };
    }
    case "vimscope:bookmark_links": {
      const links = (Array.isArray(message.links) ? message.links : []).filter(
        (l) => l && typeof l.url === "string" && /^(https?|ftp|file):/i.test(l.url)
      );
      if (!links.length) return { ok: false };
      return bookmarkLinks(links.slice(0, 500), message.folderTitle);
    }
    // s in the download list: the browser's download settings ("Ask where
    // to save each file", the folder) in a new tab next to the page. A
    // page can't link to chrome:// (Brave sends it on to brave://), an
    // extension can open it.
    case "vimscope:open_download_settings": {
      const at = sender.tab ? { index: sender.tab.index + 1, windowId: sender.tab.windowId, openerTabId: sender.tab.id } : {};
      await chrome.tabs.create({ url: "chrome://settings/downloads", active: true, ...at });
      return { ok: true };
    }
    case "vimscope:open_background_tab": {
      if (!sender.tab || !message.url) return { ok: false };
      if (!pageLinkOk(message.url)) return { ok: false, error: "Only http and https links open from a page" };
      await chrome.tabs.create({
        url: message.url,
        active: false,
        index: sender.tab.index + 1,
        windowId: sender.tab.windowId,
        openerTabId: sender.tab.id
      });
      return { ok: true };
    }
    // ---- Page navigation's tab and URL actions (page-nav.js, vomnibar.js).
    // All act on the sender's own tab/window.

    // p/P, the vomnibar, ge/gE: open a URL here or in a new tab just right
    // of this one.
    case "vimscope:open_url": {
      if (!sender.tab || !message.url) return { ok: false };
      if (!typedUrlOk(message.url)) return { ok: false, error: "Vimscope doesn't open data:, blob: or javascript: addresses" };
      if (message.newTab) {
        await chrome.tabs.create({
          url: message.url,
          index: sender.tab.index + 1,
          windowId: sender.tab.windowId,
          openerTabId: sender.tab.id,
          active: true
        });
      } else {
        await chrome.tabs.update(sender.tab.id, { url: message.url });
      }
      return { ok: true };
    }
    // t — a new tab (whatever the New Tab page is) just right of this one.
    // t (page keys): what Ctrl+G opens — blank.html's "go to" bar, placed
    // as the new-tab position setting says, Ctrl+W going back to this tab
    // — not the browser's own new tab.
    case "vimscope:new_tab": {
      if (!sender.tab) return { ok: false };
      await openNewTabSearch(sender.tab, "goto");
      return { ok: true };
    }
    // yt
    case "vimscope:duplicate_tab": {
      if (!sender.tab) return { ok: false };
      await chrome.tabs.duplicate(sender.tab.id);
      return { ok: true };
    }
    // x — this tab, plus count - 1 more to its right (Vimium's 3x).
    case "vimscope:close_current_tab": {
      if (!sender.tab) return { ok: false };
      const tabs = await chrome.tabs.query({ windowId: sender.tab.windowId });
      const start = tabs.findIndex((t) => t.id === sender.tab.id);
      const count = Math.max(1, message.count || 1);
      await chrome.tabs.remove(tabs.slice(start, start + count).map((t) => t.id));
      return { ok: true };
    }
    // X — reopen the most recently closed tab(s), browser-wide, like
    // Ctrl+Shift+T.
    case "vimscope:restore_tab": {
      for (let i = 0; i < Math.max(1, message.count || 1); i++) {
        try {
          await chrome.sessions.restore();
        } catch (err) {
          break;
        }
      }
      return { ok: true };
    }
    // Ctrl+M
    case "vimscope:toggle_mute": {
      if (!sender.tab) return { ok: false };
      const tab = await chrome.tabs.get(sender.tab.id);
      await chrome.tabs.update(tab.id, { muted: !tab.mutedInfo?.muted });
      return { ok: true, muted: !tab.mutedInfo?.muted };
    }
    // g0/g$ (and bare 0/$): the window's first/last tab; a negative index
    // counts from the end.
    case "vimscope:select_tab_index": {
      if (!sender.tab || !Number.isFinite(message.index)) return { ok: false };
      const tabs = await chrome.tabs.query({ windowId: sender.tab.windowId });
      const i = message.index < 0 ? tabs.length + message.index : message.index;
      const target = tabs[Math.max(0, Math.min(tabs.length - 1, i))];
      if (target) await chrome.tabs.update(target.id, { active: true });
      return { ok: true };
    }
    // ^ — the tab this window had active before this one, from the same
    // per-window activation log tabs mode's o/O walks (TAB_HISTORY_KEY).
    // << / >>: round the ends (past the last is first) unless that's turned
    // off (vimscopeMoveTabWrap), among the pinned tabs or the rest,
    // whichever it's one of.
    // The Vimscope Tutor's bookmarks, from its setup page once you've said
    // yes in global-hotkeys.js's box: put on the Bookmarks bar, replacing
    // any "Vimscope Tutor" folder whose bookmarks are all on that site (the
    // last copy, from the button or an imported file). Every bookmark has
    // to point back at the asking page's own site.
    // The course's "skip this step": the tabs the next step needs, in order
    // (tabs: URLs, repeats for several copies; window: URLs that belong in
    // a window of their own), and the one to end up on (go; from: open
    // that first, then go, so H goes back to it). Only this tutor's own
    // pages, on this computer.
    // The tutor's goal tab for the step you're on, or none: kept for tabs
    // and bookmarks mode to mark (picker.js). Only that tutor's own pages.
    case "vimscope:tutor_goal": {
      try {
        const page = new URL(sender.tab.url);
        if (page.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(page.hostname)) return { ok: false };
        const ours = (u) => typeof u === "string" && u.startsWith(page.origin + "/") && u.length < 300;
        const url = ours(message.url) ? message.url : null;
        const KINDS = ["goal", "find", "read", "close", "redo", "select", "hover"], THEN = ["delete", "cut"];
        const marks = (Array.isArray(message.marks) ? message.marks : [])
          .slice(0, 40)
          .filter((m) => m && (m.all === true || m.top === true || ours(m.url) || (typeof m.panel === "string" && /^\w{1,40}$/.test(m.panel))) && KINDS.includes(m.kind))
          .map((m) => ({
            // A tab (url), every tab (all), the top tab (top), or a row of the ? key list (panel).
            ...(m.all === true ? { all: true } : m.top === true ? { top: true } : m.panel ? { panel: m.panel } : { url: m.url }),
            kind: m.kind,
            then: THEN.includes(m.then) ? m.then : undefined,
            skip: Math.max(0, Math.min(20, Number(m.skip) || 0)),
            // Its own wording, in place of the kind's.
            label: typeof m.label === "string" ? m.label.slice(0, 40) : undefined
          }));
        const labels = {};
        for (const k of [...KINDS, ...THEN]) labels[k] = String((message.labels && message.labels[k]) || k.toUpperCase()).slice(0, 40);
        // The haystack: { [tab address]: { title, icon, url } }, this tutor's own.
        const disguise = {};
        for (const [u, d] of Object.entries(message.disguise && typeof message.disguise === "object" ? message.disguise : {}).slice(0, 40))
          if (ours(u) && d && typeof d.title === "string") disguise[u] = { title: d.title.slice(0, 120), icon: ours(d.icon) ? d.icon : undefined, url: ours(d.url) ? d.url : undefined };
        const hasDisguise = Object.keys(disguise).length > 0;
        // goalAfter: the goal shows once the cursor has been on this row.
        const goalAfter = ours(message.goalAfter) ? message.goalAfter : undefined;
        // goalAfterTop: the top tab counts as the goalAfter row too.
        const goalAfterTop = !!goalAfter && message.goalAfterTop === true;
        // The pages the course takes you to (VT_LOADED): loaded now if
        // they're cached placeholders or asleep, so they show at once, and
        // always opened loaded from here on (strategyUrl).
        let loaded = [];
        if (Array.isArray(message.preload) && message.preload.length) {
          loaded = message.preload.slice(0, 40).filter(ours);
          const want = new Set(loaded);
          for (const t of await chrome.tabs.query({})) {
            const real = unwrapLazyUrl(t.url || t.pendingUrl || "");
            if (!want.has(real) || t.active) continue;
            if (real !== (t.url || t.pendingUrl)) chrome.tabs.update(t.id, { url: real }).catch(() => {});
            else if (t.discarded || t.status === "unloaded") chrome.tabs.reload(t.id).catch(() => {});
          }
        }
        // The course's never-visited pages: opened cached (strategyUrl).
        if (message.cached && typeof message.cached === "object") {
          const pages = {};
          for (const [u, t] of Object.entries(message.cached).slice(0, 60)) if (ours(u) && typeof t === "string") pages[u] = t.slice(0, 120);
          if (JSON.stringify(pages) !== JSON.stringify(tutorCached) || loaded.join() !== [...tutorLoaded].join()) await chrome.storage.local.set({ [TUTOR_CACHED_KEY]: { pages, loaded } });
        }
        if (url || marks.length || hasDisguise) await chrome.storage.local.set({ vimscopeTutorGoal: { url, label: labels.goal, labels, marks, goalAfter, goalAfterTop, ...(hasDisguise ? { disguise } : {}) } });
        else await chrome.storage.local.remove("vimscopeTutorGoal");
        return { ok: true };
      } catch {
        return { ok: false };
      }
    }

    case "vimscope:tutor_setup": {
      let origin;
      try {
        const page = new URL(sender.tab.url);
        if (page.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(page.hostname)) return { ok: false, error: "only on this computer" };
        origin = page.origin;
      } catch {
        return { ok: false, error: "no page" };
      }
      const ours = (u) => typeof u === "string" && u.startsWith(origin + "/") && u.length < 300;
      const tabs = Array.isArray(message.tabs) ? message.tabs : [];
      const win = Array.isArray(message.window) ? message.window : [];
      if (tabs.length + win.length > 40 || ![...tabs, ...win].every(ours) || (message.go && !ours(message.go)) || (message.from && !ours(message.from))) return { ok: false, error: "those aren't the tutor's pages" };
      const loaded = (id) =>
        new Promise((resolve) => {
          const done = () => (chrome.tabs.onUpdated.removeListener(on), clearTimeout(t), resolve());
          const on = (tid, info) => tid === id && info.status === "complete" && done();
          const t = setTimeout(done, 4000);
          chrome.tabs.onUpdated.addListener(on);
          chrome.tabs.get(id).then((x) => x.status === "complete" && done(), done);
        });
      // A tab just made may not have its address yet: pendingUrl. A tab
      // opened from a folder and not visited yet sits on lazy.html with the
      // real address inside: that's the page too (else the setup opened a
      // second copy of every tab in vt1).
      const urlOf = (t) => unwrapLazyUrl(t.pendingUrl || t.url);
      const all = (await chrome.tabs.query({})).filter((t) => !t.incognito);
      const mine = sender.tab.windowId;
      // Each URL: as many as asked for, the extra copies closed, then lined
      // up in the order given.
      const lineUp = async (urls, windowId) => {
        const want = new Map();
        for (const u of urls) want.set(u, (want.get(u) || 0) + 1);
        const used = new Set();
        const order = [];
        for (const u of urls) {
          let t = all.find((x) => urlOf(x) === u && !used.has(x.id) && x.windowId === windowId) || all.find((x) => urlOf(x) === u && !used.has(x.id));
          if (!t) t = await chrome.tabs.create({ windowId, url: strategyUrl(u, "", "normal"), active: false });
          used.add(t.id);
          order.push(t.id);
        }
        const extra = all.filter((x) => want.has(urlOf(x)) && !used.has(x.id) && x.id !== sender.tab.id).map((x) => x.id);
        if (extra.length) await chrome.tabs.remove(extra);
        if (order.length) {
          const first = Math.min(...(await Promise.all(order.map((id) => chrome.tabs.get(id)))).filter((x) => x.windowId === windowId).map((x) => x.index), 99999);
          await chrome.tabs.move(order, { windowId, index: first === 99999 ? -1 : first });
        }
        return order;
      };
      await lineUp(tabs, mine);
      if (win.length) {
        const there = all.find((x) => urlOf(x) === win[0] && x.windowId !== mine);
        const w = there ? await chrome.windows.get(there.windowId) : await chrome.windows.create({ url: win[0], focused: false });
        if (!there) all.push(...(await chrome.tabs.query({ windowId: w.id })));
        await lineUp(win, w.id);
      }
      if (message.go) {
        let t = (await chrome.tabs.query({})).find((x) => urlOf(x) === message.go);
        if (!t) {
          if (message.from) {
            t = (await chrome.tabs.query({})).find((x) => urlOf(x) === message.from) || (await chrome.tabs.create({ windowId: mine, url: message.from, active: false }));
            await loaded(t.id);
            t = await chrome.tabs.update(t.id, { url: message.go });
          } else t = await chrome.tabs.create({ windowId: mine, url: message.go, active: false });
        }
        await chrome.tabs.update(t.id, { active: true });
        await chrome.windows.update(t.windowId, { focused: true });
      }
      return { ok: true };
    }

    case "vimscope:tutor_bookmarks": {
      let origin;
      try {
        const page = new URL(sender.tab.url);
        // Only the tutor run on this computer (global-hotkeys.js's TUTOR_HOSTS).
        if (page.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(page.hostname)) return { ok: false, error: "only on this computer" };
        origin = page.origin;
      } catch (err) {
        return { ok: false, error: "no page" };
      }
      const TITLE = "Vimscope Tutor";
      let count = 0;
      const check = (n, depth) => {
        if (!n || typeof n.title !== "string" || n.title.length > 300 || depth > 6 || ++count > 3000) return false;
        if (n.url !== undefined) return typeof n.url === "string" && n.url.startsWith(origin + "/");
        return Array.isArray(n.children) && n.children.every((c) => check(c, depth + 1));
      };
      // Close every other tab (all windows) first, if asked: one Vimscope
      // undo (u in tabs mode) brings them all back.
      let closed = 0;
      if (message.closeTabs) {
        const others = (await chrome.tabs.query({})).filter((t) => t.id !== sender.tab.id && !t.incognito).map((t) => t.id);
        if (others.length) await handleMessage({ type: "vimscope:close_tabs", tabIds: others }, sender);
        closed = others.length;
      }
      const tree = message.tree;
      if (!tree && message.closeTabs && !message.reset) return { ok: true, count: 0, closed };
      if (!tree || tree.title !== TITLE || !check(tree, 0)) return { ok: false, error: "those aren't the tutor's bookmarks" };
      const onSite = (n) => (n.url ? n.url.startsWith(origin + "/") : (n.children || []).every(onSite));
      for (const found of await chrome.bookmarks.search({ title: TITLE })) {
        if (found.url) continue;
        const [sub] = await chrome.bookmarks.getSubTree(found.id);
        if ((sub.children || []).length && onSite(sub)) await chrome.bookmarks.removeTree(found.id);
      }
      let made = 0;
      const add = async (n, parentId) => {
        const node = await chrome.bookmarks.create({ parentId, title: n.title, ...(n.url ? { url: n.url } : {}) });
        if (n.url) made++;
        for (const c of n.children || []) await add(c, node.id);
      };
      // At the top of the Bookmarks bar, where it's easy to find.
      const top = await chrome.bookmarks.create({ parentId: "1", index: 0, title: tree.title });
      for (const c of tree.children || []) await add(c, top.id);
      // Reset: the practice video's saved moments go too (only ones on this
      // tutor's own address), and a folder of them left empty.
      let stamps = 0;
      if (message.reset) {
        const VS = globalThis.VimscopeVideoStamps;
        const [root] = await chrome.bookmarks.getTree();
        const mine = [];
        const walk = (n) => (n.url ? n.url.startsWith(origin + "/") && n.url.includes("#" + VS.HASH_KEY + "=") && mine.push(n) : (n.children || []).forEach(walk));
        walk(root);
        const parents = new Set();
        for (const n of mine) {
          await chrome.bookmarks.remove(n.id);
          parents.add(n.parentId);
          stamps++;
        }
        for (const id of parents) {
          try {
            const [sub] = await chrome.bookmarks.getSubTree(id);
            const [up] = await chrome.bookmarks.get(sub.parentId);
            if (up.title !== VS.FOLDER_NAME) continue;
            // Its link to the practice video goes too; then the folder, if empty.
            for (const c of sub.children || []) if (c.url && c.url.startsWith(origin + "/")) await chrome.bookmarks.remove(c.id);
            if (!(await chrome.bookmarks.getChildren(id)).length) await chrome.bookmarks.remove(id);
          } catch {}
        }
      }
      return { ok: true, count: made, stamps, closed };
    }
    case "vimscope:shift_tab": {
      if (!sender.tab) return { ok: false };
      const tab = await chrome.tabs.get(sender.tab.id);
      const row = (await chrome.tabs.query({ windowId: tab.windowId, pinned: tab.pinned })).map((t) => t.index);
      const start = Math.min(...row);
      const to = tab.index - start + (Math.trunc(Number(message.offset)) || 0);
      const { vimscopeMoveTabWrap: wrap } = await chrome.storage.local.get("vimscopeMoveTabWrap");
      const index = start + (wrap === false ? Math.max(0, Math.min(row.length - 1, to)) : ((to % row.length) + row.length) % row.length);
      if (index !== tab.index) await chrome.tabs.move(tab.id, { index });
      return { ok: true };
    }
    case "vimscope:tab_history": {
      if (!sender.tab) return { ok: false };
      return { ok: await stepTabHistory(sender.tab, message.dir < 0 ? -1 : 1, Number(message.count) || 1) };
    }
    case "vimscope:previous_tab": {
      if (!sender.tab) return { ok: false };
      const result = await chrome.storage.session.get(TAB_HISTORY_KEY);
      const list = (result[TAB_HISTORY_KEY] || {})[String(sender.tab.windowId)] || [];
      for (let i = list.length - 1; i >= 0; i--) {
        const { tabId } = list[i];
        if (tabId === sender.tab.id) continue;
        try {
          const tab = await chrome.tabs.get(tabId);
          if (tab.windowId !== sender.tab.windowId) continue;
          await chrome.tabs.update(tabId, { active: true });
          return { ok: true };
        } catch (err) {
          // Closed since — keep looking further back.
        }
      }
      return { ok: false };
    }
    // p/P — a content script can't read the clipboard without the page's
    // own permission prompt, so it's read in an offscreen document
    // (offscreen.html), the MV3 way, with this extension's clipboardRead.
    // Bookmarks mode's W — every bookmark in a folder (or the selection,
    // or one bookmark) opened together in a new window, with the same
    // bulk-open strategy the picker picked for an Enter (§8).
    // Tabs mode's m: mute or unmute these tabs — all muted if any of them
    // isn't, else all unmuted.
    case "vimscope:toggle_mute_tabs": {
      const tabs = await Promise.all((message.tabIds || []).map((id) => chrome.tabs.get(id).catch(() => null)));
      const live = tabs.filter(Boolean);
      if (!live.length) return { ok: false };
      const muted = live.some((t) => !t.mutedInfo?.muted);
      for (const t of live) await chrome.tabs.update(t.id, { muted });
      return { ok: true, muted, count: live.length };
    }

    // Tabs mode's M: play/pause the <video>/<audio> in these tabs, without
    // going to them — see toggleMediaInTabs().
    case "vimscope:toggle_media":
      return toggleMediaInTabs(message.tabIds || [], message.action || "toggle");

    // Page navigation's g p: pause whatever's playing in every other tab;
    // pressed again while nothing else is playing, resume what it paused.
    case "vimscope:go_to_shared_mark":
      return goToSharedMark(message.key, message.from, sender && sender.tab);
    case "vimscope:set_mark_back":
      await setMarkBack(message.from, sender && sender.tab);
      return { ok: true };
    case "vimscope:mark_back":
      return goBackFromMark(message.here, sender && sender.tab);
    case "vimscope:tab_order":
      return { urls: await tabOrderUrls(sender && sender.tab) };
    case "vimscope:marks_preview_follow":
      return marksPreviewFollow(message, sender && sender.tab);
    case "vimscope:marks_preview_end":
      return marksPreviewEnd(!!message.cancel, sender && sender.tab);

    case "vimscope:page_texts":
      return pageTexts();

    // The donate key/button in a content script (no chrome.tabs there).
    case "vimscope:open_donate":
      await chrome.tabs.create({ url: globalThis.VimscopeSupport.KOFI_URL, active: true, ...(sender && sender.tab ? { index: sender.tab.index + 1, windowId: sender.tab.windowId } : {}) });
      return { ok: true };

    // The picker's social icons in a content script — only Kotu's own links.
    case "vimscope:open_social": {
      const social = globalThis.VimscopeSupport.SOCIALS.find((s) => s.url === message.url);
      if (!social) return { ok: false };
      await chrome.tabs.create({ url: social.url, active: true, ...(sender && sender.tab ? { index: sender.tab.index + 1, windowId: sender.tab.windowId } : {}) });
      return { ok: true };
    }

    // A $500 supporter's own links (Options → Your branding), from the
    // picker in a content script — only while the saved key is "brand",
    // and only the links saved there.
    case "vimscope:open_brand_link": {
      const VSup = globalThis.VimscopeSupport;
      const r = await chrome.storage.local.get([VSup.STORAGE_KEY, VSup.BRAND_KEY]);
      const brand = VSup.brandOf(r[VSup.STORAGE_KEY], r[VSup.BRAND_KEY]);
      if (!VSup.isBrandLink(brand, message.url)) return { ok: false };
      await chrome.tabs.create({ url: message.url, active: true, ...(sender && sender.tab ? { index: sender.tab.index + 1, windowId: sender.tab.windowId } : {}) });
      return { ok: true };
    }

    // "Want to hide/remove this?" under the picker's donate button.
    // g o (page-nav.js): the settings page — the open one if there is one.
    case "vimscope:open_settings":
      await chrome.runtime.openOptionsPage();
      return { ok: true };

    // Multi-follow (g f, page-nav.js) stays on in a tab across pages:
    // which tabs, kept in session storage (the worker may sleep).
    case "vimscope:multi_follow": {
      if (!sender.tab) return { ok: false };
      // vimscopeMultiFollowNewTab: the tabs where it's g F (new tabs).
      const got = await chrome.storage.session.get(["vimscopeMultiFollowTabs", "vimscopeMultiFollowNewTab"]);
      const id = sender.tab.id;
      const rest = (got.vimscopeMultiFollowTabs || []).filter((t) => t !== id);
      const restNew = (got.vimscopeMultiFollowNewTab || []).filter((t) => t !== id);
      await chrome.storage.session.set({
        vimscopeMultiFollowTabs: message.on ? [...rest, id] : rest,
        vimscopeMultiFollowNewTab: message.on && message.newTab ? [...restNew, id] : restNew
      });
      return { ok: true };
    }
    case "vimscope:multi_follow_query": {
      if (!sender.tab) return { on: false };
      const got = await chrome.storage.session.get(["vimscopeMultiFollowTabs", "vimscopeMultiFollowNewTab"]);
      return { on: (got.vimscopeMultiFollowTabs || []).includes(sender.tab.id), newTab: (got.vimscopeMultiFollowNewTab || []).includes(sender.tab.id) };
    }

    case "vimscope:open_supporter_settings":
      await chrome.tabs.create({
        url: chrome.runtime.getURL(globalThis.VimscopeSupport.SUPPORTER_SETTINGS),
        active: true,
        ...(sender && sender.tab ? { index: sender.tab.index + 1, windowId: sender.tab.windowId } : {})
      });
      return { ok: true };

    case "vimscope:stamps_get":
    case "vimscope:stamps_add":
    case "vimscope:stamps_update":
    case "vimscope:stamps_remove":
    case "vimscope:stamps_restore":
      return stampsMessage(message);

    case "vimscope:slow_load_hello": {
      // A page starting to load (document_start) in a tab the slow loader
      // just loaded: its guards, right now, before the page's own scripts.
      const tabId = sender.tab && sender.tab.id;
      if (tabId == null) return { ok: false };
      const r = await chrome.storage.session.get(SLOW_LOAD_PAUSE_KEY).catch(() => ({}));
      if (!(r[SLOW_LOAD_PAUSE_KEY] || []).includes(tabId)) return { ok: true, guarded: false };
      await slowLoadGuardFrames({ tabId, frameIds: [sender.frameId || 0] });
      return { ok: true, guarded: true };
    }
    case "vimscope:slow_load_status": {
      // For the options page: what it last did, and how many are left.
      const tabs = await chrome.tabs.query({});
      const left = tabs.filter((t) => t.url && t.url.startsWith(LAZY_TAB_URL_PREFIX)).length;
      return { ok: true, last: slowLoad.last, left, running: !!slowLoad.timer };
    }
    case "vimscope:psec_get":
    case "vimscope:psec_add":
    case "vimscope:psec_update":
    case "vimscope:psec_remove":
    case "vimscope:psec_restore":
      return psecMessage(message);

    case "vimscope:pause_other_media":
      return pauseOtherMedia(sender.tab?.id ?? null);

    // Tabs mode's i on a window header; an empty name clears it.
    case "vimscope:set_window_name": {
      if (message.windowId == null) return { ok: false };
      await setWindowName(message.windowId, message.name);
      return { ok: true };
    }

    case "vimscope:open_in_new_window": {
      // groups: one window each, the first one focused at the end.
      const groups = (message.groups || [])
        .map((g) => ({ entries: (g.entries || []).filter((e) => e.url), windowName: g.windowName }))
        .filter((g) => g.entries.length);
      if (!groups.length) return { ok: false };
      const mode = message.mode || "normal";
      const setting = await chrome.storage.local.get(NAME_FOLDER_WINDOWS_KEY);
      const opened = [];
      for (const { entries, windowName } of groups) {
        // The first tab is the one the new window lands on, so it always
        // loads for real — a cached placeholder there would sit unloaded
        // until you switched away and back.
        const win = await chrome.windows.create({
          url: entries.map((e, i) => (i === 0 ? e.url : strategyUrl(e.url, e.title, mode))),
          focused: !opened.length
        });
        const created = await chrome.tabs.query({ windowId: win.id });
        // The window's active tab loads regardless (and can't be discarded).
        for (const tab of created) if (!tab.active) afterCreate(tab.id, mode);
        if (windowName && setting[NAME_FOLDER_WINDOWS_KEY] !== false) await setWindowName(win.id, windowName);
        opened.push(win.id);
      }
      // Some window managers focus every new window regardless.
      if (opened.length > 1) await chrome.windows.update(opened[0], { focused: true }).catch(() => {});
      // Z: and the window it was pressed in closes, now that they're open
      // (the last window going would quit the browser). u brings it back.
      if (message.closeWindowId != null) {
        const old = await chrome.windows.get(message.closeWindowId, { populate: true }).catch(() => null);
        if (old) {
          const tabs = windowCloseTabs(old.tabs);
          const name = (await getWindowNames())[String(old.id)];
          await closeWindowQuietly(old.id);
          await recordAction({ type: "window_close", tabs, name });
        }
      }
      return { ok: true, windowId: opened[0], windowIds: opened };
    }

    // Tabs mode's b / Ctrl+B / ZZ / ZX — bookmark every tab in one window
    // (scope "window") or in every normal window (scope "all") into one
    // new folder (Bookmarks bar by default — sessionBookmarkParent()),
    // with a subfolder per window when there's more than one. Blank new-tab pages and Vimscope's own pages
    // are skipped; a cached placeholder is bookmarked as its real page.
    // restart (ZZ): then open a fresh window and close this one — recorded
    // as a window_close, so u in the picker brings it back.
    // Page navigation's ZZ / ZX / Ctrl+B send this too, without a windowId —
    // the sending tab's window is the one meant.
    case "vimscope:bookmark_session": {
      const windowId = message.windowId ?? sender.tab?.windowId;
      if (message.scope !== "all" && windowId == null) return { ok: false };
      const windows =
        message.scope === "all"
          ? await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] })
          : [await chrome.windows.get(windowId, { populate: true })];
      const ownPrefix = chrome.runtime.getURL("");
      const worthKeeping = (url) =>
        url && url !== "about:blank" && !/^(chrome|brave|edge):\/\/newtab\/?$/i.test(url) && !url.startsWith(ownPrefix);
      // The window you're in is Window 1, as in all-windows view. A window's
      // name is kept in its folder's, for W to give back.
      windows.sort((a, b) => (b.id === windowId) - (a.id === windowId));
      const names = await getWindowNames();
      const perWindow = windows
        .map((w) => ({
          id: w.id,
          tabs: (w.tabs || [])
            .slice()
            .sort((a, b) => a.index - b.index)
            .map((t) => ({ url: unwrapLazyUrl(t.pendingUrl || t.url), title: t.title }))
            .filter((t) => worthKeeping(t.url))
        }))
        .filter((w) => w.tabs.length);
      let count = 0;
      let folderTitle = null;
      let locationName = null;
      if (perWindow.length) {
        const parent = await sessionBookmarkParent();
        const parentId = parent.id;
        locationName = parent.name;
        const folder = await chrome.bookmarks.create({ parentId, title: message.folderName });
        folderTitle = folder.title;
        for (const [i, w] of perWindow.entries()) {
          const target =
            perWindow.length > 1 ? (await chrome.bookmarks.create({ parentId: folder.id, title: `Window ${i + 1}${names[String(w.id)] ? ` — ${names[String(w.id)]}` : ""}` })).id : folder.id;
          for (const t of w.tabs) {
            await chrome.bookmarks.create({ parentId: target, title: t.title || t.url, url: t.url });
            count++;
          }
        }
      }
      // close (ZX): the same, minus the fresh window — unless this is the
      // last normal window, where closing it would quit the browser.
      if (message.restart || message.close) {
        const old = windows[0];
        const closing = windowCloseTabs(old.tabs);
        const closingName = (await getWindowNames())[String(old.id)];
        const others = (await chrome.windows.getAll({ windowTypes: ["normal"] })).filter((w) => w.id !== old.id);
        if (message.restart || !others.length) await chrome.windows.create({ url: freshWindowUrl(), focused: true });
        await closeWindowQuietly(old.id);
        await recordAction({ type: "window_close", tabs: closing, name: closingName });
      }
      return { ok: true, count, folderTitle, locationName, windows: perWindow.length };
    }

    // A custom command (keybindings page) or steps typed at a : line —
    // see runCustomCommand(). windowId: the picker's window (a popup
    // picker's own tab isn't the one meant); otherwise the sender's tab.
    case "vimscope:run_custom_command":
      return runCustomCommand(message, sender);

    // The browser-level shortcuts (manifest "commands": Ctrl+Shift+K and
    // co.) — for the ? panel's "Browser shortcuts" set, since content
    // scripts can't reach chrome.commands. An empty shortcut means the
    // browser didn't assign one (it drops a suggested key that clashes
    // with another shortcut) or it was cleared.
    case "vimscope:get_commands": {
      const commands = await chrome.commands.getAll();
      return { commands: commands.map(({ name, description, shortcut }) => ({ name, description, shortcut: shortcut || "" })) };
    }

    // Extensions can't set those shortcuts themselves — only the
    // browser's own shortcuts page can.
    case "vimscope:open_shortcuts_page": {
      await chrome.tabs.create({ url: "chrome://extensions/shortcuts", active: true });
      return { ok: true };
    }

    case "vimscope:read_clipboard": {
      await ensureClipboardDocument();
      const response = await chrome.runtime.sendMessage({ type: "vimscope:offscreen_read_clipboard" });
      return { text: response?.text || "" };
    }
    // Page navigation's J/K (page-nav.js): activate the tab `offset`
    // places left (negative) or right of the sender in its own window,
    // wrapping around either end, like Vimium.
    case "vimscope:switch_tab": {
      if (!sender.tab || !Number.isFinite(message.offset)) return { ok: false };
      const tabs = await chrome.tabs.query({ windowId: sender.tab.windowId });
      if (tabs.length < 2) return { ok: true };
      const index = tabs.findIndex((t) => t.id === sender.tab.id);
      const target = tabs[(((index + message.offset) % tabs.length) + tabs.length) % tabs.length];
      await chrome.tabs.update(target.id, { active: true });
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
        return { allWindows: true, windowIds, tabsByWindow, windowNames: await getWindowNames() };
      }
      const tabs = await chrome.tabs.query({ windowId: message.windowId });
      return { tabs: tabs.sort((a, b) => a.index - b.index).map(serializeTab) };
    }

    case "vimscope:activate_tab": {
      await chrome.tabs.update(message.tabId, { active: true });
      await chrome.windows.update(message.windowId, { focused: true });
      if (message.closeTabIds?.length) await handleMessage({ type: "vimscope:close_tabs", tabIds: message.closeTabIds }, sender);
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
      const found = [];
      for (const id of tabIds) {
        // Already gone (closed some other way meanwhile): nothing to close
        // or bring back.
        const tab = await chrome.tabs.get(id).catch(() => null);
        if (!tab) continue;
        found.push(id);
        tabsInfo.push({ url: tab.url, title: tab.title, index: tab.index, pinned: tab.pinned, windowId: tab.windowId });
      }
      if (!found.length) return { ok: true };
      // Left to right, so undo reopening them in this order puts each back
      // at its own index.
      tabsInfo.sort((a, b) => a.windowId - b.windowId || a.index - b.index);
      await chrome.tabs.remove(found);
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
      // With it, the rest of the cut tabs (closeTabIds): the picker can't
      // close them itself once its own page has gone. One undo for all.
      await handleMessage({ type: "vimscope:close_tabs", tabIds: [message.closeTabId, ...(message.closeTabIds || [])] }, sender);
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
      // "cached" points at the passive lazy.html placeholder instead of
      // the real URL — see there, and the onActivated listener above, for
      // how the real page actually loads the first time this tab is
      // clicked.
      if (message.url) createOptions.url = strategyUrl(message.url, message.title, mode);
      const newTab = await chrome.tabs.create(createOptions);
      afterCreate(newTab.id, mode);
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
            // id can be a pending:… temp id too — a node created earlier in
            // this batch, placed again after a delete (see computeSaveOps).
            await chrome.bookmarks.move(resolveParent(op.id), { parentId: resolveParent(op.parentId), index: op.index });
          } else if (op.kind === "update") {
            // A title change: T (task) or c (tick a step off).
            await chrome.bookmarks.update(op.id, { title: op.title });
          }
        } catch (err) {
          errors.push({ op, error: String(err?.message || err) });
        }
      }
      if (deletedEntries.length) await recordRecentlyDeleted(deletedEntries);
      // A save (:w, :wq, Save in the unsaved-changes box, the save on
      // quitting): the bookmark backup, when it's "on every save", now.
      if ((message.ops || []).length) globalThis.VimscopeGithubSync?.saved("bookmarks");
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
      const tabs = windowCloseTabs(win.tabs);
      const name = (await getWindowNames())[String(message.windowId)];
      await closeWindowQuietly(message.windowId);
      await recordAction({ type: "window_close", tabs, name });
      return { ok: true };
    }

    case "vimscope:undo": {
      const r = await performUndo();
      return { ok: !!r, restored: r ? r.restored : [], skipped: r ? r.skipped : 0 };
    }

    case "vimscope:redo": {
      const r = await performRedo();
      return { ok: !!r, restored: r ? r.restored : [], skipped: r ? r.skipped : 0 };
    }

    default:
      return undefined;
  }
}

// One offscreen document, created on first use and kept (Chrome allows
// only one per extension). Concurrent first uses share the same creation.
let clipboardDocumentCreating = null;
async function ensureClipboardDocument() {
  const url = chrome.runtime.getURL("offscreen.html");
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] });
  if (existing.length) return;
  if (!clipboardDocumentCreating) {
    clipboardDocumentCreating = chrome.offscreen
      .createDocument({ url: "offscreen.html", reasons: ["CLIPBOARD"], justification: "Read the clipboard for p/P (open copied URL)" })
      .finally(() => {
        clipboardDocumentCreating = null;
      });
  }
  await clipboardDocumentCreating;
}

function serializeTab(tab) {
  // A tab just made has only its pendingUrl for a moment.
  const url = tab.url || tab.pendingUrl || "";
  return {
    id: tab.id,
    windowId: tab.windowId,
    index: tab.index,
    title: tab.title,
    url,
    favIconUrl: tab.favIconUrl,
    // Still loading (a tab just pasted from a copy: tabs mode shows the
    // copy's name and icon until its own are in).
    loading: tab.status === "loading",
    active: tab.active,
    pinned: tab.pinned,
    // Whether the tab is producing sound right now (Chrome's own tab strip
    // speaker icon) — a live signal, not something mutated by any action of
    // ours, so it's only ever as fresh as whichever vimscope:get_tabs call
    // last fetched it (picker open, or a refresh() after a mutation), same
    // as every other field here.
    audible: !!tab.audible,
    muted: !!tab.mutedInfo?.muted,
    // Not loaded: "cached" — a lazy.html placeholder (its real page is in
    // target, below); "asleep" — discarded by the browser or vimscope's
    // memory-saving modes; "" — loaded.
    load: url.startsWith(LAZY_TAB_URL_PREFIX) ? "cached" : tab.discarded || tab.status === "unloaded" ? "asleep" : "",
    target: url.startsWith(LAZY_TAB_URL_PREFIX) ? unwrapLazyUrl(url) : ""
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
  const cutoff = Date.now() - (await recentlyDeletedRetentionMs());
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

// ---------------------------------------------------------------------
// Custom commands: a : line (or a custom command's key) → its steps, run
// one after another against "this tab" — the tab it was run from, which
// moves along as steps open, switch or close tabs. Closes go through
// vimscope:close_tabs / close_window, so u in the picker brings them back
// (one undo per step). Stops at the first step that fails.
async function runCustomCommand(message, sender) {
  const CC = globalThis.VimscopeCustomCommands;
  const commands = await CC.load();
  const resolved = CC.resolveLine(message.line, commands);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  let ctx;
  if (message.windowId != null) {
    const [tab] = await chrome.tabs.query({ active: true, windowId: message.windowId });
    ctx = { windowId: message.windowId, tabId: tab?.id };
  } else if (sender.tab) {
    ctx = { windowId: sender.tab.windowId, tabId: sender.tab.id };
  } else {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    ctx = { windowId: tab?.windowId, tabId: tab?.id };
  }
  if (Array.isArray(message.selectedTabIds)) ctx.selectedTabIds = message.selectedTabIds.filter((id) => Number.isInteger(id));
  // Lines steps have to say (autoload's state), shown where it was run.
  ctx.notes = [];
  const byName = new Map(commands.map((c) => [c.name, c]));
  // reload-all / hard-reload-all / load-all can load a great many pages at
  // once: nothing runs until the caller has shown a warning and the user
  // has said yes (confirmed: true).
  if (!message.confirmed) {
    const heavy = await heavyStepsIn(resolved.steps, byName, CC, ctx);
    if (heavy) return { ok: false, needsConfirm: true, warning: heavy, ran: 0 };
  }
  let ran = 0;
  async function runAll(steps, depth) {
    for (const step of steps) {
      if (step.custom) {
        const command = byName.get(step.name);
        if (depth >= CC.MAX_DEPTH) throw new Error(`${step.name}: custom commands nested too deep (a loop?)`);
        const parsed = CC.parse(command.steps, [...byName.keys()]);
        if (parsed.errors.length) throw new Error(`${step.name}: ${parsed.errors[0]}`);
        await runAll(parsed.steps, depth + 1);
        continue;
      }
      try {
        await runStep(step, ctx);
      } catch (err) {
        throw new Error(`${step.name}: ${err.message || err}`);
      }
      ran++;
    }
  }
  try {
    await runAll(resolved.steps, 0);
  } catch (err) {
    return { ok: false, error: err.message, ran };
  }
  return { ok: true, ran, note: ctx.notes.join(" · ") };
}

// The -all reload/load steps a line would run (through custom commands
// too) → a warning naming how many tabs they'd load, or null.
const HEAVY_STEPS = new Set(["reload-all", "hard-reload-all", "load-all"]);
async function heavyStepsIn(steps, byName, CC, ctx, depth = 0) {
  let tabs = 0;
  let found = false;
  const walk = async (list, d) => {
    for (const step of list) {
      if (step.custom) {
        const command = byName.get(step.name);
        if (!command || d >= CC.MAX_DEPTH) continue;
        const parsed = CC.parse(command.steps, [...byName.keys()]);
        if (!parsed.errors.length) await walk(parsed.steps, d + 1);
        continue;
      }
      if (!HEAVY_STEPS.has(step.name)) continue;
      found = true;
      const everywhere = !!step.args[0];
      let list2 = [];
      try {
        list2 = everywhere ? await chrome.tabs.query({}) : await chrome.tabs.query({ windowId: ctx.windowId });
      } catch (err) {}
      if (step.name === "load-all") {
        list2 = list2.filter((t) => t.discarded || t.status === "unloaded" || (t.url || "").startsWith(LAZY_TAB_URL_PREFIX));
      }
      tabs = Math.max(tabs, list2.length);
    }
  };
  await walk(steps, depth);
  if (!found) return null;
  return (
    `This loads ${tabs} tab${tabs === 1 ? "" : "s"} at once, which can severely slow down or crash your computer. ` +
    "Only go ahead if it can handle that many."
  );
}

// "This tab" as it stands now: the one ctx points at if it's still open,
// else whatever's active in its window, else in the last focused window.
async function customCurrentTab(ctx) {
  if (ctx.tabId != null) {
    try {
      const tab = await chrome.tabs.get(ctx.tabId);
      ctx.windowId = tab.windowId;
      return tab;
    } catch (err) {}
  }
  let tab = null;
  if (ctx.windowId != null) [tab] = await chrome.tabs.query({ active: true, windowId: ctx.windowId }).catch(() => []);
  if (!tab) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) throw new Error("no tab to act on");
  ctx.tabId = tab.id;
  ctx.windowId = tab.windowId;
  return tab;
}

async function customCloseTabs(tabs) {
  if (tabs.length) await handleMessage({ type: "vimscope:close_tabs", tabIds: tabs.map((t) => t.id) }, {});
}

async function customActivate(ctx, tab) {
  await chrome.tabs.update(tab.id, { active: true });
  ctx.tabId = tab.id;
}

// reload / hard-reload / load's tabs: the numbers given (positions in
// this window, as tab <n> counts them; −1 the last), else tabs mode's
// selection (ctx.selectedTabIds, from its : line), else this tab.
async function customTargetTabs(ctx, cur, numbers) {
  if (numbers.length) {
    const tabs = (await chrome.tabs.query({ windowId: ctx.windowId })).sort((x, y) => x.index - y.index);
    const out = [];
    for (const n of numbers) {
      const t = n > 0 ? tabs[n - 1] : tabs[tabs.length + n];
      if (!t) throw new Error(`there's no tab ${n} (this window has ${tabs.length})`);
      if (!out.includes(t)) out.push(t);
    }
    return out;
  }
  if (ctx.selectedTabIds && ctx.selectedTabIds.length) {
    const out = [];
    for (const id of ctx.selectedTabIds) {
      try {
        out.push(await chrome.tabs.get(id));
      } catch (err) {}
    }
    return out;
  }
  return [cur];
}

// kind "reload", "hard-reload" (bypassing the cache) or "load": the real
// page for a cached placeholder (lazy.html), a reload for an asleep
// (discarded) tab, and nothing for a tab that's already loaded. A cached
// placeholder is always swapped for its real page — reloading it would
// only reload the placeholder.
// quiet: skip a tab that fails (closed meanwhile, can't be reloaded)
// rather than stopping — the -all steps, so one bad tab doesn't stop the
// rest. Named tabs and this tab report the failure.
async function reloadOrLoadTab(tab, kind, quiet = false) {
  const lazy = tab.url && tab.url.startsWith(LAZY_TAB_URL_PREFIX) ? unwrapLazyUrl(tab.url) : null;
  try {
    if (lazy && lazy !== tab.url) await chrome.tabs.update(tab.id, { url: lazy });
    else if (kind === "load") {
      if (tab.discarded || tab.status === "unloaded") await chrome.tabs.reload(tab.id);
    } else if (kind === "hard-reload") await chrome.tabs.reload(tab.id, { bypassCache: true });
    else await chrome.tabs.reload(tab.id);
  } catch (err) {
    if (!quiet) throw err;
  }
}

async function runStep(step, ctx) {
  const CC = globalThis.VimscopeCustomCommands;
  const [a, b] = step.args;
  const cur = await customCurrentTab(ctx);
  const windowTabs = () => chrome.tabs.query({ windowId: ctx.windowId });
  switch (step.name) {
    case "new-tab": {
      let last = null;
      for (let i = 0; i < a; i++) {
        last = await chrome.tabs.create({ windowId: ctx.windowId, index: cur.index + 1 + i, url: b ? CC.toUrl(b) : undefined, active: i === a - 1 });
      }
      if (last) ctx.tabId = last.id;
      return;
    }
    case "go":
      await chrome.tabs.update(cur.id, { url: CC.toUrl(a) });
      return;
    case "goto": {
      const made = await chrome.tabs.create({ windowId: ctx.windowId, index: cur.index + 1, url: CC.toUrl(a), active: true });
      ctx.tabId = made.id;
      return;
    }
    case "duplicate":
      for (let i = 0; i < (a || 1); i++) await chrome.tabs.duplicate(cur.id);
      return;
    case "restore":
      for (let i = 0; i < (a || 1); i++) {
        try {
          await chrome.sessions.restore();
        } catch (err) {
          break;
        }
      }
      return;
    case "new-window": {
      const win = await chrome.windows.create({ url: a ? CC.toUrl(a) : freshWindowUrl(), focused: true });
      const [tab] = await chrome.tabs.query({ windowId: win.id, active: true });
      ctx.windowId = win.id;
      ctx.tabId = tab?.id;
      return;
    }
    case "close-tab": {
      const tabs = await windowTabs();
      await customCloseTabs(tabs.slice(cur.index, cur.index + (a || 1)));
      return;
    }
    case "close-left": {
      const left = (await windowTabs()).filter((t) => t.index < cur.index);
      await customCloseTabs(a ? left.slice(-a) : left);
      return;
    }
    case "close-right": {
      const right = (await windowTabs()).filter((t) => t.index > cur.index);
      await customCloseTabs(a ? right.slice(0, a) : right);
      return;
    }
    case "close-others":
      await customCloseTabs((await windowTabs()).filter((t) => t.id !== cur.id));
      return;
    case "close-all": {
      const tabs = await windowTabs();
      const fresh = await chrome.tabs.create({ windowId: ctx.windowId, active: true });
      ctx.tabId = fresh.id;
      await customCloseTabs(tabs);
      return;
    }
    case "close-duplicates": {
      const seen = new Set([cur.url]);
      const dupes = [];
      for (const t of await windowTabs()) {
        if (t.id === cur.id) continue;
        if (seen.has(t.url)) dupes.push(t);
        else seen.add(t.url);
      }
      await customCloseTabs(dupes);
      return;
    }
    case "close-window":
      await handleMessage({ type: "vimscope:close_window", windowId: ctx.windowId }, {});
      ctx.tabId = null;
      ctx.windowId = null;
      return;
    case "tab": {
      const tabs = await windowTabs();
      const target = tabs[a > 0 ? Math.min(a, tabs.length) - 1 : Math.max(0, tabs.length + a)];
      if (target) await customActivate(ctx, target);
      return;
    }
    case "next-tab":
    case "prev-tab": {
      const tabs = await windowTabs();
      const offset = (a || 1) * (step.name === "next-tab" ? 1 : -1);
      const i = (((cur.index + offset) % tabs.length) + tabs.length) % tabs.length;
      await customActivate(ctx, tabs[i]);
      return;
    }
    case "move-left":
      await chrome.tabs.move(cur.id, { index: Math.max(0, cur.index - (a || 1)) });
      return;
    case "move-right":
      await chrome.tabs.move(cur.id, { index: cur.index + (a || 1) });
      return;
    case "move-first": {
      const pinned = (await windowTabs()).filter((t) => t.pinned).length;
      await chrome.tabs.move(cur.id, { index: cur.pinned ? 0 : pinned });
      return;
    }
    case "move-last":
      await chrome.tabs.move(cur.id, { index: -1 });
      return;
    case "move-to-new-window": {
      const win = await chrome.windows.create({ tabId: cur.id, focused: true });
      ctx.windowId = win.id;
      return;
    }
    case "merge-windows": {
      const others = (await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] })).filter((w) => w.id !== ctx.windowId);
      for (const w of others) {
        const ids = (w.tabs || []).sort((x, y) => x.index - y.index).map((t) => t.id);
        if (ids.length) await chrome.tabs.move(ids, { windowId: ctx.windowId, index: -1 });
      }
      await chrome.windows.update(ctx.windowId, { focused: true });
      await customActivate(ctx, cur);
      return;
    }
    case "sort-tabs": {
      const tabs = await windowTabs();
      const pinned = tabs.filter((t) => t.pinned).length;
      const key = (t) => String((a === "title" ? t.title : t.url) || "").toLowerCase();
      const sorted = tabs.filter((t) => !t.pinned).sort((x, y) => key(x).localeCompare(key(y)));
      for (let i = 0; i < sorted.length; i++) await chrome.tabs.move(sorted[i].id, { index: pinned + i });
      return;
    }
    case "reload":
    case "hard-reload":
    case "load": {
      const tabs = await customTargetTabs(ctx, cur, a || []);
      for (const t of tabs) await reloadOrLoadTab(t, step.name);
      return;
    }
    case "reload-all":
    case "hard-reload-all":
    case "load-all": {
      const tabs = a ? await chrome.tabs.query({}) : await windowTabs();
      const kind = step.name.replace("-all", "");
      for (const t of tabs) await reloadOrLoadTab(t, kind, true);
      return;
    }
    case "pin":
    case "unpin":
    case "toggle-pin":
      await chrome.tabs.update(cur.id, { pinned: step.name === "toggle-pin" ? !cur.pinned : step.name === "pin" });
      return;
    case "mute":
    case "unmute":
      await chrome.tabs.update(cur.id, { muted: step.name === "mute" });
      return;
    case "autoload": {
      const what = String(a || "toggle").toLowerCase();
      if (!["pause", "resume", "toggle", "status"].includes(what)) throw new Error("takes pause, resume, toggle or status");
      const line = await slowLoadCommand(what);
      if (ctx && ctx.notes) ctx.notes.push(line);
      return line;
    }
    case "mute-all":
    case "unmute-all":
      for (const t of await windowTabs()) await chrome.tabs.update(t.id, { muted: step.name === "mute-all" });
      return;
    case "play-pause":
    case "pause-media": {
      const r = await toggleMediaInTabs([cur.id], step.name === "pause-media" ? "pause" : "toggle");
      if (!r.ok) throw new Error(r.error);
      return;
    }
    case "pause-other-media":
      await pauseOtherMedia(cur.id);
      return;
    case "unload-others":
      for (const t of await windowTabs()) {
        if (t.id === cur.id || t.active || t.discarded) continue;
        await chrome.tabs.discard(t.id).catch(() => {});
      }
      return;
    case "bookmark-window":
    case "bookmark-all-windows":
    case "save-and-restart":
    case "save-and-close": {
      const all = step.name === "bookmark-all-windows";
      const response = await handleMessage(
        {
          type: "vimscope:bookmark_session",
          scope: all ? "all" : "window",
          windowId: ctx.windowId,
          folderName: CC.sessionFolderName(all),
          restart: step.name === "save-and-restart",
          close: step.name === "save-and-close"
        },
        {}
      );
      if (!response?.ok) throw new Error("bookmarking failed");
      if (step.name === "save-and-restart" || step.name === "save-and-close") {
        ctx.tabId = null;
        ctx.windowId = null;
      }
      return;
    }
    case "config": {
      // :config [name] — Options → Configs from anywhere (configs.js).
      const CF = globalThis.VimscopeConfigs;
      const r = await CF.handle({ op: "list" });
      if (!a) {
        ctx.notes.push(`Config in use: ${r.configs.find((c) => c.active).name}`);
        return;
      }
      const want = CC.configSlug(a);
      const c = r.configs.find((x) => CC.configSlug(x.name) === want) || r.configs.find((x) => CC.configSlug(x.name).startsWith(want));
      if (!c) throw new Error(`no config "${a}" (Tab lists them)`);
      if (c.active) {
        ctx.notes.push(`${c.name} is already in use`);
        return;
      }
      const u = await CF.handle({ op: "use", id: c.id });
      if (!u.ok) throw new Error(u.error);
      ctx.notes.push(`Config: ${c.name}`);
      return;
    }
    case "settings":
      // :settings — the settings page, from anywhere (as g o).
      await chrome.runtime.openOptionsPage();
      return;
    case "supporter": {
      // :supporter [key|remove] — the options page's Supporter key box from
      // anywhere. Checked here: pages on http:// have no crypto.subtle.
      const VSup = globalThis.VimscopeSupport;
      if (!a) {
        const saved = await VSup.loadSaved();
        ctx.notes.push(saved ? `Supporter key${saved.to ? ` for ${saved.to}` : ""}: hides ${VSup.TIERS[saved.tier]}` : "No supporter key (supporter VS1.… adds one)");
        return;
      }
      if (a === "remove") {
        await chrome.storage.local.remove(VSup.STORAGE_KEY);
        ctx.notes.push("Supporter key removed");
        return;
      }
      const p = await VSup.verifyKey(a);
      if (!p) throw new Error("that isn't a valid supporter key (check it was pasted whole)");
      await chrome.storage.local.set({ [VSup.STORAGE_KEY]: { key: a.trim(), tier: p.tier, to: p.to } });
      ctx.notes.push(`Thanks for supporting Vimscope${p.to ? `, ${p.to}` : ""} ♥`);
      return;
    }
    case "set": {
      // :set <setting> [value] — the same reading and writing as the
      // options page and the ? panel (settings-catalog.js).
      const VS = globalThis.VimscopeSettings;
      const setting = VS.findSetting(a);
      if (!setting) throw new Error(`no setting "${a}"`);
      const store = await chrome.storage.local.get(VS.STORAGE_KEYS);
      const current = VS.read(setting, store);
      const r = VS.valueFor(setting, b, current);
      if (r.error) throw new Error(r.error);
      if (r.show) {
        ctx.notes.push(`${setting.label}: ${VS.format(setting, current)}`);
        return;
      }
      await chrome.storage.local.set(VS.patchFor(setting, r.value, store));
      ctx.notes.push(`${setting.label}: ${VS.format(setting, r.value)}${r.value === current ? " (already)" : ""}`);
      return;
    }
    case "send-site-key":
    case "press-key": {
      // In the page's own world, at its top frame (where its shortcuts live).
      await chrome.scripting.executeScript({
        target: { tabId: cur.id },
        world: "MAIN",
        func: CC.pressKeysInPage,
        args: [a]
      });
      return;
    }
    case "wait":
      await new Promise((resolve) => setTimeout(resolve, a));
      return;
  }
  throw new Error("not a step");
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
    // Reopening closed tabs goes through the options page's undo-restore
    // strategy (undoRestoreMode()), picked by how many tabs this one
    // entry brings back — the whole bulk close at once, not per tab.
    case "materialize_tab": {
      const [mode] = await undoTabModes([unwrapLazyUrl(entry.tab.url)], await undoRestoreMode(1));
      const newTab = await reopenTab(entry.tab, mode);
      return { type: "remove_tab_by_id", tabId: newTab.id, tab: entry.tab };
    }

    case "remove_tab_by_id": {
      await chrome.tabs.remove(entry.tabId).catch(() => {}); // already closed: fine
      return { type: "materialize_tab", tab: entry.tab };
    }

    // Batch counterparts of the two above, for vimscope:close_tabs (§ bulk
    // select / D range-close) — same companion-swap pattern, just N tabs at
    // once instead of one, so undo/redo still oscillate cleanly.
    case "materialize_tabs": {
      const modes = await undoTabModes(
        entry.tabs.map((t) => unwrapLazyUrl(t.url)),
        await undoRestoreMode(entry.tabs.length)
      );
      const newTabs = [];
      for (let i = 0; i < entry.tabs.length; i++) newTabs.push(await reopenTab(entry.tabs[i], modes[i]));
      return { type: "remove_tabs_by_id", tabIds: newTabs.map((t) => t.id), tabs: entry.tabs };
    }

    case "remove_tabs_by_id": {
      // Only the ones still open (one already closed made it all fail).
      const open = [];
      for (const id of entry.tabIds) if (await chrome.tabs.get(id).then(() => true, () => false)) open.push(id);
      if (open.length) await chrome.tabs.remove(open);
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
      const mode = await undoRestoreMode(entry.tabs.length);
      // The tab that was active when the window closed (else the first)
      // is the one you land on, so it always loads for real — a cached
      // placeholder there would sit unloaded until you switched away and
      // back.
      let landing = entry.tabs.findIndex((t) => t.active);
      if (landing < 0) landing = 0;
      const modes = await undoTabModes(entry.tabs.map((t) => unwrapLazyUrl(t.url)), mode, landing);
      const win = await chrome.windows.create({
        url: entry.tabs.map((t, i) => {
          const url = unwrapLazyUrl(t.url);
          return i === landing ? url : strategyUrl(url, t.title, modes[i]);
        }),
        focused: true
      });
      const createdTabs = (await chrome.tabs.query({ windowId: win.id })).sort((a, b) => a.index - b.index);
      if (createdTabs[landing] && !createdTabs[landing].active) await chrome.tabs.update(createdTabs[landing].id, { active: true });
      for (let i = 0; i < createdTabs.length; i++) {
        if (entry.tabs[i]?.pinned) await chrome.tabs.update(createdTabs[i].id, { pinned: true });
        // Discarding skips the landing tab, which has to stay loaded.
        if (i !== landing) afterCreate(createdTabs[i].id, modes[i]);
      }
      if (entry.name) await setWindowName(win.id, entry.name);
      return { type: "remove_window_by_id", windowId: win.id };
    }

    // Redo of a window_close undo — reads the window's tabs again first
    // (this entry only has its id), so a later undo can bring it back.
    case "remove_window_by_id": {
      const win = await chrome.windows.get(entry.windowId, { populate: true });
      const tabs = windowCloseTabs(win.tabs);
      const name = (await getWindowNames())[String(entry.windowId)];
      await closeWindowQuietly(entry.windowId);
      return { type: "window_close", tabs, name };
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

// One undo (or redo): the newest entry. One that can't be done any more
// — its tab or window has gone since (moved, then closed some other way) —
// is dropped and the next one done instead, so u always does the next
// thing it can. Before, such an entry threw: it was used up, nothing
// happened, and the picker heard nothing back (see the onMessage listener).
async function stepHistory(fromKey, toKey, direction) {
  for (let skipped = 0; skipped < 20; skipped++) {
    const from = await getStack(fromKey);
    const entry = from.pop();
    if (!entry) return skipped ? { restored: [], skipped } : false;
    await setStack(fromKey, from);
    let companion;
    try {
      companion = await applyEntry(entry, direction);
    } catch (err) {
      continue;
    }
    if (companion) {
      const cap = await getUndoCap();
      const to = await getStack(toKey);
      to.push(companion);
      trimStack(to, cap);
      await setStack(toKey, to);
    }
    return { restored: restoredBy(companion), skipped };
  }
  return { restored: [], skipped: 20 };
}

function performUndo() {
  return stepHistory(UNDO_KEY, REDO_KEY, "undo");
}

// The tabs an undo / redo just brought back (its companion entry is the
// one that would close them again), for the picker's cursor.
function restoredBy(companion) {
  if (!companion) return [];
  if (companion.type === "remove_tabs_by_id") return companion.tabIds || [];
  if (companion.type === "remove_tab_by_id") return [companion.tabId];
  return [];
}

function performRedo() {
  return stepHistory(REDO_KEY, UNDO_KEY, "redo");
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
// Vimscope's own pages (the new-tab page, blank.html) can't be scripted or
// reached by tabs.sendMessage the way a website can — overlay.js there
// listens for a broadcast tagged with its tab id instead.
function isOwnPage(tab) {
  return !!tab && (tab.url || tab.pendingUrl || "").startsWith(chrome.runtime.getURL(""));
}

async function sendToTab(tab, message) {
  if (isOwnPage(tab)) return chrome.runtime.sendMessage({ ...message, vimscopeTabId: tab.id });
  return chrome.tabs.sendMessage(tab.id, message);
}

// What a picker shows first, sent with vimscope:toggle so it opens already
// filled. Without it the picker opened saying "loading…" and then asked
// for its tabs or bookmarks itself: another trip to here and back, which
// on a busy page (still loading, heavy) could take a while to answer.
// undefined (it asks, as before) if anything goes wrong.
async function pickerInitial(mode, windowId, tabId) {
  // The page's zoom, for the picker's font size (see picker.js's
  // setUpFontSizing()); absent, it asks.
  const zoom = tabId != null ? chrome.tabs.getZoom(tabId).catch(() => undefined) : undefined;
  const withZoom = async (initial) => ({ ...initial, zoom: await zoom });
  try {
    if (mode === "tabs" && windowId != null) {
      const [tabs, store] = await Promise.all([
        chrome.tabs.query({ windowId }),
        chrome.storage.local.get("vimscopeCursorStartOnActiveTab")
      ]);
      return withZoom({ tabs: tabs.sort((a, b) => a.index - b.index).map(serializeTab), store });
    }
    if (mode === "bookmarks" || mode === "bookmark-page") {
      const [tree, store] = await Promise.all([chrome.bookmarks.getTree(), chrome.storage.local.get("vimscopeStartFolderId")]);
      return withZoom({ tree, store });
    }
  } catch (err) {
    // The picker asks for itself.
  }
  return undefined;
}

async function toggleOverlay(tabId, mode, windowId, startInSearch, startInInsert, bookmarkPage) {
  const initialPromise = pickerInitial(mode, windowId, tabId);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab && isOwnPage(tab) && /\/blank\.html(\?|#|$)/.test(tab.url || "")) {
    await sendToTab(tab, { type: "vimscope:toggle", mode, windowId, startInSearch, startInInsert, bookmarkPage, initial: await initialPromise });
    return;
  }
  // Includes global-hotkeys.js here too (experimental branch) as a backstop:
  // the static content_scripts injection only runs on a real page load, so a
  // tab left open since before the extension was reloaded, or a site that
  // navigates via its own in-app routing (e.g. YouTube) without a real
  // load in between, would otherwise never get the persistent bare-/-and-o
  // listener until its next real navigation. Using any of the real hotkeys
  // here ensures it becomes active on that tab from that point forward too.
  // global-hotkeys.js is idempotency-guarded, so re-injecting it where it's
  // already running is a harmless no-op.
  await chrome.scripting.executeScript({ target: { tabId }, files: ["ctrl-bracket.js", "custom-commands.js", "picker-keymap.js", "supporter.js", "picker.js", "picker-overlay-css.js", "overlay.js", "ui-frame.js", "site-match.js", "page-nav-keymap.js", "settings-catalog.js", "keys-panel.js", "vomnibar.js", "page-elements.js", "download-list.js", "site-modes.js", "media-menu.js", "marks-list.js", "video-stamps.js", "page-sections.js", "text-cursor.js", "page-nav.js", "global-hotkeys.js"] });
  const message = { type: "vimscope:toggle", mode, windowId, startInSearch, startInInsert, bookmarkPage, initial: await initialPromise };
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
      await toggleOverlay(tab.id, mode, windowId, opts.startInSearch, opts.startInInsert, opts.bookmarkPage);
      return;
    } catch (err) {
      // Restricted page (chrome://, Web Store, other extension pages, PDF viewer, etc.)
      // — content scripts can't be injected there. Fall back to a popup window below.
    }
  }

  await openPopupWindow(mode, windowId, opts.startInSearch, opts.startInInsert, opts.bookmarkPage);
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

async function openPopupWindow(mode, windowId, startInSearch, startInInsert, bookmarkPage) {
  const search =
    (startInSearch ? "&startInSearch=1" : "") +
    (startInInsert ? "&startInInsert=1" : "") +
    (bookmarkPage
      ? `&bookmarkTitle=${encodeURIComponent(bookmarkPage.title || "")}&bookmarkUrl=${encodeURIComponent(bookmarkPage.url)}`
      : "");
  await chrome.windows.create({
    url: chrome.runtime.getURL(`popup.html?mode=${mode}&windowId=${windowId ?? ""}${search}`),
    type: "popup",
    width: PICKER_WIDTH,
    height: PICKER_HEIGHT
  });
}

// GitHub backup schedules: alarms, on-change waits, catching up a missed
// midnight.
globalThis.VimscopeGithubSync?.initBackground();
globalThis.VimscopeConfigs?.initBackground();

// The saved supporter key (supporter.js; options page) checked again here,
// at startup and whenever it changes: pages only read its stored tier, so
// one that doesn't verify is dropped and the donate buttons come back.
async function recheckSupporterKey(saved) {
  const VSup = globalThis.VimscopeSupport;
  if (!saved) return;
  const p = await VSup.verifyKey(saved.key);
  if (!p) await chrome.storage.local.remove(VSup.STORAGE_KEY);
  else if (p.tier !== saved.tier || p.to !== saved.to) await chrome.storage.local.set({ [VSup.STORAGE_KEY]: { key: saved.key, tier: p.tier, to: p.to } });
}
globalThis.VimscopeSupport.loadSaved().then(recheckSupporterKey);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[globalThis.VimscopeSupport.STORAGE_KEY]) recheckSupporterKey(changes[globalThis.VimscopeSupport.STORAGE_KEY].newValue);
});
