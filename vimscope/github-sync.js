(function () {
  // GitHub backup: your settings file and your bookmarks, each in a repo of
  // your own, uploaded on a schedule (on every change, daily or weekly at
  // midnight) or by hand — and read back in, from GitHub or a file.
  //
  // Linking: "Sign in with GitHub" (a GitHub App, through the device flow —
  // you approve vimscope on github.com, typing in a short code it shows; no
  // client secret needed, which an extension couldn't keep), or a personal
  // access token pasted in.
  //
  // The GitHub App only reaches the repos you install it on (the two backup
  // repos), and its tokens last 8 hours: each is swapped for a fresh one
  // with the refresh token GitHub gives with it (good for 6 months, and
  // renewed on every swap), so you sign in once, not every 8 hours.
  //
  // Where the token is kept: the vault (IndexedDB, in the extension's own
  // origin), read only by background.js. Not chrome.storage.local, which
  // Vimscope's scripts inside every web page can read: a bug there, or a
  // browser exploit in a page's tab, could otherwise reach it. Web pages,
  // and Vimscope's in-page scripts, open IndexedDB in the page's own
  // origin, so they never see this one. It's sent only to GitHub, and never
  // written into the settings file, a config or a backup.
  //
  // Settings file (vimscope-config.json):
  //   { format: "vimscope-config", formatVersion, vimscopeVersion,
  //     keybindings: { tabs, bookmarks, page: { action: "key" … },
  //                    pickerOrder },
  //     settings: { storageKey: value … } }
  // Every binding is written out as it is in use (defaults included);
  // settings are the ones you've set (a setting left at its default isn't
  // stored, so isn't in the file). Reading one in: a binding or setting this
  // version doesn't know is skipped, and one the file doesn't have is left
  // as it is — so files from older or newer versions just do what they can.
  //
  // Bookmarks: bookmarks.html (the Netscape bookmark file every browser's
  // Import / Export bookmarks reads and writes) and bookmarks.md (the same
  // as a readable list of names and URLs).
  //
  // Loaded by background.js (importScripts: it runs the schedules) and by
  // options.html (it builds and reads the files) — no DOM use at load time.
  if (globalThis.VimscopeGithubSync) return;

  // Where the token used to be kept (chrome.storage.local): moved into the
  // vault when the background starts, and removed from here.
  const TOKEN_KEY = "vimscopeGithubToken";
  // Sign in with GitHub needs Vimscope's GitHub App (device flow on; see
  // the options page's setup panel for how it's registered). Its Client ID
  // and its name in URLs (the slug, for its install page) go here — not
  // secrets: both are public. Until they're set, the options page asks for
  // them (stored as CLIENT_ID_KEY / APP_SLUG_KEY).
  const APP_CLIENT_ID = "Iv23liVGTSx97CA6iEHI";
  const APP_SLUG = "vimscope";
  const CLIENT_ID_KEY = "vimscopeGithubClientId";
  const APP_SLUG_KEY = "vimscopeGithubAppSlug";
  // Who's linked (not secret: "Signed in as …"), and how: "app" (Sign in
  // with GitHub) or "token" (pasted). The token itself is in the vault.
  const LOGIN_KEY = "vimscopeGithubLogin";
  const LINKED_BY_KEY = "vimscopeGithubLinkedBy";
  const STATE_KEY = "vimscopeGithubSyncState"; // { config: { at, error, url, result }, bookmarks: … }
  // When a waiting "on every change" backup is due: { config: ms, bookmarks: ms }.
  // Chrome may drop alarms when the browser restarts, and with a wait of
  // up to a day that would lose the backup: reschedule() sets it again.
  const CHANGE_DUE_KEY = "vimscopeGithubChangeDue";
  const SYNC_KEYS = { config: "vimscopeGithubConfigSync", bookmarks: "vimscopeGithubBookmarksSync" };
  // How long deleted bookmarks stay restorable (recently-deleted.html) —
  // the bookmark backup's period should match it.
  const RETENTION_DAYS_KEY = "vimscopeRecentlyDeletedDays";
  const DEFAULT_RETENTION_DAYS = 7;
  const SCHEDULES = ["off", "change", "daily", "weekly"];
  // "On every change": how long after the last change the backup runs, in
  // minutes — half a minute (Chrome's shortest alarm) up to a day. Each new
  // change starts the wait over, so a burst of changes is one commit.
  const MIN_WAIT = 0.5;
  const MAX_WAIT = 1440;
  const DEFAULT_WAIT = 0.5;
  const changeWait = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(MAX_WAIT, Math.max(MIN_WAIT, v)) : DEFAULT_WAIT);
  // perSite (the settings repo): the settings that name sites are in its
  // backup (PER_SITE_KEYS). Off leaves them out of what goes to GitHub.
  // branding (the settings repo): a $500 key's branding goes in its backup
  // too — off unless turned on (with a warning) on the options page.
  const DEFAULT_SYNC = {
    config: { repo: "vimscope-config", private: true, schedule: "off", weekday: 0, wait: DEFAULT_WAIT, perSite: true, branding: false },
    bookmarks: { repo: "vimscope-bookmarks", private: true, schedule: "off", weekday: 0, wait: DEFAULT_WAIT }
  };
  const CONFIG_FILE = "vimscope-config.json";
  const FORMAT = "vimscope-config";
  const FORMAT_VERSION = 1;

  // What a settings file holds besides the bindings — every setting key.
  // State (histories, undo stacks, the recently-deleted list, a remembered
  // dock, window names) and the token aren't settings.
  const SETTING_KEYS = [
    "vimscopeKeepOpenAfterActivate", "vimscopeInsertJumpAfter", "vimscopeInsertSuggestionsOpen", "vimscopeCursorStartOnActiveTab",
    "vimscopeOpenMode", "vimscopeOpenModeFallback", "vimscopeOpenModeFallbackThreshold",
    "vimscopeUndoRestoreMode", "vimscopeUndoRestoreFallback", "vimscopeUndoRestoreFallbackThreshold", "vimscopeUndoCap",
    "vimscopeTabHistoryLimit", "vimscopeStartFolderId", "vimscopeSessionBookmarkLocation", "vimscopeSessionBookmarkAskName",
    "vimscopeNameFolderWindows", "vimscopeBookmarkTabsMode", "vimscopeBookmarksSearchScope", "vimscopeBookmarksRegexNarrow", "vimscopeTabsRegexNarrow", "vimscopeTabsQuitCommands", "vimscopeMarksScope", "vimscopeElementSearchSeconds", "vimscopeQuickBookmark", "vimscopeDownloadAsk",
    "vimscopeMarksDefaultSort", "vimscopeMarksLineNumbers", "vimscopeMarksDefaultDock", "vimscopeMarksRememberDock", "vimscopeStampDefaultColor", "vimscopeStampsView", "vimscopeStampLabelColors", "vimscopeStampSectionEndNote", "vimscopeStampSectionEndPause", "vimscopeTimelineMoves", "vimscopeSlowLoad", "vimscopeEscapeAlwaysLeaves", "vimscopeDimUnloadedIcons", "vimscopeUnloadedTag", "vimscopeDimUnloadedTitles", "vimscopeSlowLoadEvery", "vimscopeSlowLoadMaxCpu", "vimscopeSlowLoadMinFreeMem", "vimscopeStampGridLayers", "vimscopeBookmarksPreviewPath",
    "vimscopeBookmarksConfirmUnsaved", "vimscopeBookmarksEnterOne", "vimscopeBookmarksEnterMany", "vimscopeFoldersOnlyPreviewBookmarks",
    "vimscopeBulkOpenConfirmThreshold", "vimscopeBulkDeleteConfirmThreshold", "vimscopeDeleteNoticeBookmarks", "vimscopeDeleteFlashBookmarks", "vimscopeDeleteNoticeTabs", "vimscopeDeleteFlashTabs", "vimscopeDeleteFlashStyle", "vimscopeBulkCloseConfirmThreshold",
    "vimscopeWidthPercent", "vimscopeHeightPercent", "vimscopeFontSizeLegacy", "vimscopeFontSizeConstant", "vimscopeFontMinSize",
    "vimscopeFontMaxSize", "vimscopeSelectionColor", "vimscopeRelativeNumbers", "vimscopeFaviconSize", "vimscopeRelativeNumberColor", "vimscopeScrolloff",
    "vimscopeJumpHintPosition", "vimscopeJumpHintPercent", "vimscopeNtpOverrideEnabled",
    "vimscopeGlobalKeyTabs", "vimscopeGlobalKeySearch", "vimscopeGlobalKeyBookmarks", "vimscopeGlobalKeyBookmarkPage", "vimscopeGlobalKeyNewTab", "vimscopeGlobalKeyNewTabTabs", "vimscopeGlobalKeyNewTabSearch", "vimscopeGlobalKeyNewTabBookmarks", "vimscopeNewTabPosition",
    "vimscopePageNavEnabled", "vimscopePageNavScrollStep", "vimscopePageNavSmoothScroll", "vimscopePageNavHintChars", "vimscopeStickyHintChars", "vimscopeHintsHideWhileMoving", "vimscopeHintsHideSites", "vimscopeHintsReturnMs", "vimscopeMarksPreviewDefault", "vimscopeStickyShiftPick", "vimscopeHintShiftPick", "vimscopeHintsClosed", "vimscopeHintsInFrame", "vimscopeHintStyle", "vimscopeHintModes", "vimscopeHintColor", "vimscopeHintColorNewTab", "vimscopeHintColorText", "vimscopeHintColorScroll",
    "vimscopePageNavBareTabJumps", "vimscopeVisualScrolloff", "vimscopeTextLineNumbers", "vimscopeTextFindAcrossLines",
    "vimscopeSiteList", "vimscopeSiteListRaw", "vimscopeSiteListMode",
    "vimscopeElementsDefaultDock", "vimscopeElementsRememberDock", "vimscopeElementsAutoFit", "vimscopeElementsPreviews", "vimscopeElementsKinds",
    "vimscopeSiteModes", "vimscopeCustomCommands", "vimscopeMediaMenuOrder", "vimscopeMediaMenuChoiceOrder",
    // Added 2026-12-03 (they were missing, so files and configs skipped them):
    "vimscopeLiveRefreshMs", "vimscopeMoveTabWrap", "vimscopeSkipPageTransitions", "vimscopePickerFirstDraw",
    "vimscopeUndoCachedSitesOn", "vimscopeUndoCachedSites", "vimscopeUndoLoadLimitOn", "vimscopeUndoLoadLimit", "vimscopeUndoCursorToRestored",
    // Added 2026-12-10: a notification when a backup fails (default on).
    "vimscopeBackupFailNotify",
    RETENTION_DAYS_KEY, SYNC_KEYS.config, SYNC_KEYS.bookmarks
  ];
  // Never in a settings file, a config or a backup, and never read from
  // one: the supporter key (it has the buyer's email, and works in any
  // copy of Vimscope), its settings and a $500 key's branding, and the
  // GitHub sign-in. An old file that has them: skipped on import, so a file
  // can't put a key in.
  const NEVER_IN_FILE = new Set([
    "vimscopeSupporter", "vimscopeSupporterPrefs", "vimscopeBranding",
    TOKEN_KEY, LOGIN_KEY, LINKED_BY_KEY, CLIENT_ID_KEY, APP_SLUG_KEY, STATE_KEY
  ]);
  // The settings that name sites (which sites you use): left out of the
  // settings repo's backup when its perSite is off.
  const PER_SITE_KEYS = [
    "vimscopeSiteList", "vimscopeSiteListRaw", "vimscopeSiteModes", "vimscopeMediaMenuOrder", "vimscopeMediaMenuChoiceOrder",
    "vimscopeHintsHideSites", "vimscopeUndoCachedSites"
  ];
  // SETTING_KEYS, and whatever the ? panel's settings list has that isn't
  // in it (where that's loaded): a setting added there is in the file even
  // if it's forgotten here — but never one of NEVER_IN_FILE.
  // tools/check-settings.js checks this list.
  const settingKeys = () => {
    const extra = (globalThis.VimscopeSettings && globalThis.VimscopeSettings.STORAGE_KEYS) || [];
    return [...new Set([...SETTING_KEYS, ...extra.filter((k) => typeof k === "string" && k.startsWith("vimscope"))])].filter((k) => !NEVER_IN_FILE.has(k));
  };
  const PICKER_KEYMAP_KEY = "vimscopePickerKeymap";
  const PAGE_KEYMAP_KEY = "vimscopePageNavKeymap";
  const LEGACY_ALL_WINDOWS_KEY = "vimscopeAllWindowsToggleKey";

  function syncOptions(kind, stored) {
    const d = DEFAULT_SYNC[kind];
    const v = stored && typeof stored === "object" ? stored : {};
    const repo = typeof v.repo === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(v.repo) ? v.repo : d.repo;
    return {
      repo,
      private: v.private !== false,
      schedule: SCHEDULES.includes(v.schedule) ? v.schedule : d.schedule,
      weekday: Number.isInteger(v.weekday) && v.weekday >= 0 && v.weekday <= 6 ? v.weekday : d.weekday,
      wait: changeWait(v.wait),
      ...(kind === "config" ? { perSite: v.perSite !== false, branding: v.branding === true } : {})
    };
  }

  // A schedule's period in days (for matching the restore period), or null.
  const scheduleDays = (schedule) => (schedule === "daily" ? 1 : schedule === "weekly" ? 7 : null);

  // ---- The settings file ----------------------------------------------

  const sortKeys = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));

  // all: chrome.storage.local's whole contents. { perSite: false } leaves
  // out the settings that name sites (the GitHub backup, when set so).
  // { branding: true } adds a $500 key's branding, as the file's own
  // "branding" (never under "settings"): only the GitHub backup, and only
  // when its box is on.
  const BRAND_KEY = "vimscopeBranding";
  function buildConfig(all, { perSite = true, branding = false } = {}) {
    const PK = globalThis.VimscopePickerKeymap;
    const NK = globalThis.VimscopePageNavKeymap;
    const keybindings = {};
    if (PK) {
      for (const mode of Object.keys(PK.MODES)) {
        keybindings[mode] = PK.resolveKeymap(mode, all[PICKER_KEYMAP_KEY], all[LEGACY_ALL_WINDOWS_KEY]);
      }
      const order = all[PICKER_KEYMAP_KEY] && all[PICKER_KEYMAP_KEY].order;
      if (order && typeof order === "object") keybindings.pickerOrder = order;
    }
    if (NK) keybindings.page = NK.resolveKeymap(all[PAGE_KEYMAP_KEY]);
    const settings = {};
    for (const key of settingKeys()) {
      if (all[key] === undefined || (!perSite && PER_SITE_KEYS.includes(key))) continue;
      settings[key] = all[key];
    }
    const version = globalThis.chrome?.runtime?.getManifest?.()?.version || "";
    const out = { format: FORMAT, formatVersion: FORMAT_VERSION, vimscopeVersion: version, keybindings, settings: sortKeys(settings) };
    if (branding && all[BRAND_KEY] && typeof all[BRAND_KEY] === "object") out.branding = all[BRAND_KEY];
    return out;
  }

  const configText = (all, options) => JSON.stringify(buildConfig(all, options), null, 2) + "\n";

  const kindOf = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

  // A settings file → { set: { storageKey: value }, remove: [keys], report }
  // against what's stored now (all). Throws on something that isn't one.
  function planImport(text, all) {
    let file;
    try {
      file = typeof text === "string" ? JSON.parse(text) : text;
    } catch {
      throw new Error("That isn't a vimscope settings file (not JSON)");
    }
    if (!file || typeof file !== "object" || file.format !== FORMAT) throw new Error("That isn't a vimscope settings file");
    const PK = globalThis.VimscopePickerKeymap;
    const NK = globalThis.VimscopePageNavKeymap;
    const set = {};
    const remove = [];
    const report = { bindings: 0, settings: 0, skipped: [], newer: (file.formatVersion || 0) > FORMAT_VERSION };
    const kb = file.keybindings && typeof file.keybindings === "object" ? file.keybindings : {};

    // A binding equal to the default is stored as no override, so later
    // changes to the defaults still reach it.
    if (PK) {
      const stored = JSON.parse(JSON.stringify(all[PICKER_KEYMAP_KEY] || {}));
      let changed = false;
      for (const mode of Object.keys(PK.MODES)) {
        const from = kb[mode];
        if (!from || typeof from !== "object") continue;
        const defaults = PK.defaultKeymap(mode);
        const mine = stored[mode] && typeof stored[mode] === "object" ? stored[mode] : {};
        for (const [action, key] of Object.entries(from)) {
          if (!(action in defaults)) {
            report.skipped.push(`${mode} key "${action}"`);
            continue;
          }
          if (typeof key !== "string") continue;
          if (key === defaults[action]) delete mine[action];
          else mine[action] = key;
          report.bindings++;
          changed = true;
        }
        stored[mode] = mine;
      }
      if (kb.pickerOrder && typeof kb.pickerOrder === "object") {
        const order = {};
        for (const mode of Object.keys(PK.MODES)) {
          if (Array.isArray(kb.pickerOrder[mode])) order[mode] = PK.resolveOrder(mode, { order: kb.pickerOrder });
        }
        stored.order = { ...(stored.order || {}), ...order };
        changed = true;
      }
      if (changed) {
        set[PICKER_KEYMAP_KEY] = stored;
        // The file's toggleAllWindows is the binding now, not the old letter.
        if (all[LEGACY_ALL_WINDOWS_KEY] !== undefined && kb.tabs && "toggleAllWindows" in kb.tabs) remove.push(LEGACY_ALL_WINDOWS_KEY);
      }
    }
    if (NK && kb.page && typeof kb.page === "object") {
      const defaults = NK.defaultKeymap();
      const mine = { ...(all[PAGE_KEYMAP_KEY] || {}) };
      for (const [action, key] of Object.entries(kb.page)) {
        if (!(action in defaults)) {
          report.skipped.push(`page key "${action}"`);
          continue;
        }
        if (typeof key !== "string") continue;
        if (key === defaults[action]) delete mine[action];
        else mine[action] = key;
        report.bindings++;
      }
      set[PAGE_KEYMAP_KEY] = mine;
    }

    const settings = file.settings && typeof file.settings === "object" ? file.settings : {};
    for (const [key, value] of Object.entries(settings)) {
      // A supporter key or the GitHub sign-in (an old file has the key):
      // never set from a file.
      if (NEVER_IN_FILE.has(key)) {
        report.skipped.push(`${key} (never read from a file)`);
        continue;
      }
      if (!settingKeys().includes(key)) {
        report.skipped.push(key);
        continue;
      }
      // A different kind of value than this version keeps there.
      if (all[key] !== undefined && value !== null && kindOf(all[key]) !== kindOf(value)) {
        report.skipped.push(`${key} (a ${kindOf(value)}, here a ${kindOf(all[key])})`);
        continue;
      }
      let v = value;
      // Neither repo is made public by a file: only the options page's
      // warnings can.
      for (const kind of ["config", "bookmarks"]) {
        if (key === SYNC_KEYS[kind] && v && typeof v === "object") {
          v = { ...v, private: syncOptions(kind, all[key]).private ? true : v.private !== false };
          // Nor does a file turn on backing up the branding.
          if (kind === "config") v.branding = syncOptions(kind, all[key]).branding && v.branding === true;
        }
      }
      set[key] = v;
      report.settings++;
    }
    // A backup with branding in it: kept apart (plan.branding), and only
    // used when the options page asks and you say yes.
    const branding = file.branding && typeof file.branding === "object" && !Array.isArray(file.branding) ? file.branding : null;
    report.branding = !!branding;
    return { set, remove, report, branding };
  }

  // { branding: true }: also put in the file's branding (cleaned by
  // supporter.js's cleanBranding when given).
  async function applyImport(text, { branding = false, clean = null } = {}) {
    const all = await chrome.storage.local.get(null);
    const plan = planImport(text, all);
    if (plan.remove.length) await chrome.storage.local.remove(plan.remove);
    const set = { ...plan.set };
    if (branding && plan.branding) {
      set[BRAND_KEY] = clean ? clean(plan.branding) : plan.branding;
      plan.report.brandingUsed = true;
    }
    await chrome.storage.local.set(set);
    return plan.report;
  }

  // ---- The bookmarks files --------------------------------------------

  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const secs = (ms) => (ms ? Math.floor(ms / 1000) : 0);

  // tree: chrome.bookmarks.getTree()'s result.
  function bookmarksHtml(tree) {
    const out = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      "<!-- This is an automatically generated file.",
      "     It will be read and overwritten.",
      "     DO NOT EDIT! -->",
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      "<TITLE>Bookmarks</TITLE>",
      "<H1>Bookmarks</H1>",
      "<DL><p>"
    ];
    const walk = (nodes, depth) => {
      const pad = "    ".repeat(depth);
      for (const n of nodes || []) {
        if (n.url) {
          out.push(`${pad}<DT><A HREF="${esc(n.url)}" ADD_DATE="${secs(n.dateAdded)}">${esc(n.title)}</A>`);
        } else {
          const bar = n.id === "1" ? ' PERSONAL_TOOLBAR_FOLDER="true"' : "";
          out.push(`${pad}<DT><H3 ADD_DATE="${secs(n.dateAdded)}" LAST_MODIFIED="${secs(n.dateGroupModified)}"${bar}>${esc(n.title)}</H3>`);
          out.push(`${pad}<DL><p>`);
          walk(n.children, depth + 1);
          out.push(`${pad}</DL><p>`);
        }
      }
    };
    const root = tree && tree[0];
    walk(root ? root.children : [], 1);
    out.push("</DL><p>", "");
    return out.join("\n");
  }

  function bookmarksMarkdown(tree) {
    const out = ["# Bookmarks", "", "Backed up by vimscope. `bookmarks.html` beside this is the same list as a bookmarks file any browser imports.", ""];
    const md = (s) => String(s || "").replace(/([\\[\]])/g, "\\$1");
    const walk = (nodes, depth) => {
      for (const n of nodes || []) {
        const pad = "  ".repeat(depth);
        if (n.url) out.push(`${pad}- [${md(n.title) || md(n.url)}](${n.url.replace(/\)/g, "%29").replace(/ /g, "%20")})`);
        else {
          out.push(`${pad}- **${md(n.title) || "(folder)"}**`);
          walk(n.children, depth + 1);
        }
      }
    };
    const root = tree && tree[0];
    for (const top of root ? root.children : []) {
      out.push(`## ${md(top.title)}`, "");
      walk(top.children, 0);
      out.push("");
    }
    return out.join("\n");
  }

  // bookmarks.html → [{ title, url } | { title, children }] (a DOMParser,
  // so options.html only). The top level of Chrome's own export is the bar
  // and the other folders, which come back as folders.
  function parseBookmarksHtml(text) {
    const doc = new DOMParser().parseFromString(text, "text/html");
    const top = doc.querySelector("dl");
    if (!top) throw new Error("No bookmarks in that file");
    const read = (dl) => {
      const out = [];
      for (const dt of dl.children) {
        if (dt.tagName !== "DT") {
          // Some writers nest <DL> straight in <DL><p>.
          if (dt.tagName === "P") out.push(...read(dt));
          continue;
        }
        const a = dt.querySelector(":scope > a");
        const h3 = dt.querySelector(":scope > h3");
        if (a && a.getAttribute("href")) out.push({ title: a.textContent, url: a.getAttribute("href") });
        else if (h3) {
          let inner = dt.querySelector(":scope > dl");
          if (!inner) {
            for (let n = dt.nextElementSibling; n; n = n.nextElementSibling) {
              if (n.tagName === "DL") inner = n;
              if (n.tagName === "DL" || n.tagName === "DT") break;
            }
          }
          out.push({ title: h3.textContent, children: inner ? read(inner) : [] });
        }
      }
      return out;
    };
    return read(top);
  }

  // Into a new folder (in Other bookmarks) — never over what's there.
  async function importBookmarks(nodes, folderTitle) {
    const folder = await chrome.bookmarks.create({ parentId: "2", title: folderTitle });
    let count = 0;
    const add = async (list, parentId) => {
      for (const n of list) {
        if (n.url) {
          try {
            await chrome.bookmarks.create({ parentId, title: n.title, url: n.url });
            count++;
          } catch {
            // A URL Chrome won't bookmark (javascript:, …): skipped.
          }
        } else {
          const f = await chrome.bookmarks.create({ parentId, title: n.title });
          await add(n.children || [], f.id);
        }
      }
    };
    await add(nodes, folder.id);
    return { folder, count };
  }

  // ---- GitHub -----------------------------------------------------------

  const API = "https://api.github.com";

  async function gh(token, method, path, body, raw = false) {
    // no-store: GitHub's answers say they can be cached for 60 s, and a
    // cached branch tip (from a backup a moment ago) would make the next
    // commit's parent stale ("Update is not a fast forward").
    const res = await fetch(API + path, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) {
      let message = text;
      try {
        message = JSON.parse(text).message || text;
      } catch {}
      const err = new Error(
        res.status === 401
          ? "GitHub didn't accept the token (expired or revoked?) — link again"
          : res.status === 403 && /resource not accessible|permission/i.test(message)
            ? `The token isn't allowed to do that (${message}) — see the options page for what it needs`
            : `GitHub ${res.status}: ${message}`
      );
      err.status = res.status;
      throw err;
    }
    if (raw) return text;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  function base64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  async function whoAmI(token) {
    const user = await gh(token, "GET", "/user");
    return user.login;
  }

  // GitHub's page for a new repo, filled in (the GitHub App can't make
  // one: it only reaches repos it's installed on).
  const newRepoUrl = (opts, description) =>
    `https://github.com/new?name=${encodeURIComponent(opts.repo)}&visibility=${opts.private ? "private" : "public"}&description=${encodeURIComponent(description)}`;

  // The repo, and set private / public to match. Signed in with the app:
  // it has to be there already (made on GitHub, and the app installed on
  // it). With a token: made if it isn't there (with a README, so it has a
  // branch) when the token can. Never backs up into a repo that's public
  // on GitHub while it's set to private here.
  async function ensureRepo(token, login, opts, description, how) {
    let repo = null;
    try {
      repo = await gh(token, "GET", `/repos/${login}/${opts.repo}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (!repo) {
      if (how === "app") {
        throw new Error(
          `Vimscope can't reach ${login}/${opts.repo}: make it on GitHub (${opts.private ? "private" : "public"}), then give Vimscope's GitHub app access to it — both buttons are just below. Then Back up now.`
        );
      }
      try {
        return await gh(token, "POST", "/user/repos", { name: opts.repo, private: opts.private, auto_init: true, description });
      } catch (e) {
        if (e.status === 403 || e.status === 404) {
          throw new Error(`The token can't make repos: make ${opts.repo} on GitHub (${opts.private ? "private" : "public"}), give the token access to it, then Back up now`);
        }
        throw e;
      }
    }
    if (repo.private !== opts.private) {
      try {
        repo = await gh(token, "PATCH", `/repos/${login}/${opts.repo}`, { private: opts.private });
      } catch (e) {
        if (e.status !== 403 && e.status !== 404) throw e;
        throw new Error(
          repo.private
            ? `${repo.full_name} is private on GitHub but set to public here, and Vimscope can't change that — make it public in the repo's Settings on GitHub, or set it back to private here. Nothing was backed up.`
            : `${repo.full_name} is PUBLIC on GitHub but set to private here, so nothing was backed up. Make it private in the repo's Settings on GitHub (Danger Zone → Change visibility), then Back up now.`
        );
      }
    }
    return repo;
  }

  // One commit with every file. → "committed" | "unchanged".
  // The branch moved between reading it and updating it (another
  // backup — say Vimscope in another browser): read it again and retry.
  async function commitFiles(token, repo, files, message) {
    for (let tries = 0; ; tries++) {
      try {
        return await commitOnce(token, repo, files, message);
      } catch (e) {
        if (tries >= 2 || e.status !== 422 || !/fast.forward/i.test(e.message)) throw e;
      }
    }
  }
  async function commitOnce(token, repo, files, message) {
    const full = repo.full_name;
    const branch = repo.default_branch || "main";
    let ref = null;
    try {
      ref = await gh(token, "GET", `/repos/${full}/git/ref/heads/${encodeURIComponent(branch)}`);
    } catch (e) {
      if (e.status !== 404 && e.status !== 409) throw e;
    }
    if (!ref) {
      // An empty repo (no branch yet): the contents API, a commit a file.
      for (const f of files) {
        let sha;
        try {
          sha = (await gh(token, "GET", `/repos/${full}/contents/${encodeURIComponent(f.path)}`)).sha;
        } catch {}
        await gh(token, "PUT", `/repos/${full}/contents/${encodeURIComponent(f.path)}`, { message, content: base64(f.content), ...(sha ? { sha } : {}) });
      }
      return "committed";
    }
    const parent = ref.object.sha;
    const commit = await gh(token, "GET", `/repos/${full}/git/commits/${parent}`);
    const tree = await gh(token, "POST", `/repos/${full}/git/trees`, {
      base_tree: commit.tree.sha,
      tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content }))
    });
    if (tree.sha === commit.tree.sha) return "unchanged";
    const next = await gh(token, "POST", `/repos/${full}/git/commits`, { message, tree: tree.sha, parents: [parent] });
    await gh(token, "PATCH", `/repos/${full}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: next.sha });
    return "committed";
  }

  // ---- The vault: where the token is kept ---------------------------------
  // IndexedDB in the extension's own origin (see the top of this file).
  // Only background.js calls these; anywhere that isn't one of Vimscope's
  // own pages (a content script, by mistake) they refuse.
  const VAULT_DB = "vimscope-vault";
  const VAULT_STORE = "secrets";
  const CRED = "github"; // { how: "app" | "token", access, expiresAt?, refresh?, refreshExpiresAt?, clientId? }
  function vaultDo(mode, fn) {
    if (globalThis.location?.protocol !== "chrome-extension:") return Promise.reject(new Error("The GitHub token is only kept by Vimscope's background"));
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(VAULT_DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(VAULT_STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(VAULT_STORE, mode);
        const req = fn(tx.objectStore(VAULT_STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  }
  const vaultGet = (key) => vaultDo("readonly", (s) => s.get(key));
  const vaultSet = (key, value) => vaultDo("readwrite", (s) => s.put(value, key));
  const vaultDelete = (key) => vaultDo("readwrite", (s) => s.delete(key));

  // A token found where it used to be kept (chrome.storage.local): a
  // fine-grained one goes into the vault; a classic one, or the old OAuth
  // sign-in's, is dropped (it could reach every repo). Gone from there either way.
  async function moveOldToken() {
    const r = await chrome.storage.local.get(TOKEN_KEY);
    let dropped = false;
    if (typeof r[TOKEN_KEY] === "string" && r[TOKEN_KEY] && !(await vaultGet(CRED))) {
      if (isFineGrained(r[TOKEN_KEY])) {
        await vaultSet(CRED, { how: "token", access: r[TOKEN_KEY] });
        await chrome.storage.local.set({ [LINKED_BY_KEY]: "token" });
      } else dropped = true;
    }
    if (TOKEN_KEY in r) await chrome.storage.local.remove(TOKEN_KEY);
    // A classic token, or the old sign-in's (full repo access), already in
    // the vault: dropped too.
    const cred = await vaultGet(CRED);
    if (cred && cred.how === "token" && !isFineGrained(cred.access)) dropped = true;
    if (!dropped) return;
    await forget();
    const why = "GitHub was unlinked: the old link could reach every repo you have. Sign in with GitHub again, or link a fine-grained token (github_pat_…).";
    await setState("config", { error: why, errorAt: Date.now() });
    await setState("bookmarks", { error: why, errorAt: Date.now() });
    notifyFailed("config", why); // backups stop until you link again
  }

  // A sign-in's answer from GitHub → what the vault keeps. The app's
  // tokens come with expires_in (8 hours) and a refresh token (6 months).
  function credFrom(data, clientId) {
    const now = Date.now();
    return {
      how: "app",
      clientId,
      access: data.access_token,
      expiresAt: data.expires_in ? now + data.expires_in * 1000 : 0,
      refresh: data.refresh_token || "",
      refreshExpiresAt: data.refresh_token_expires_in ? now + data.refresh_token_expires_in * 1000 : 0
    };
  }

  // Signed out by GitHub (the refresh token ran out or was revoked).
  async function forget() {
    await vaultDelete(CRED);
    await chrome.storage.local.remove([LOGIN_KEY, LINKED_BY_KEY]);
  }

  // A token that works now: the app's, swapped for a fresh one when it has
  // under 5 minutes left. One swap at a time (a refresh token works once).
  let refreshing = null;
  async function accessToken() {
    const cred = await vaultGet(CRED);
    if (!cred || !cred.access) throw new Error("No GitHub account linked — link one on the options page");
    if (cred.how === "token" && !isFineGrained(cred.access)) {
      await forget();
      throw new Error(CLASSIC_REFUSED);
    }
    if (cred.how !== "app" || !cred.expiresAt || Date.now() < cred.expiresAt - 5 * 60 * 1000) return { token: cred.access, how: cred.how };
    if (!refreshing) refreshing = refreshCred(cred).finally(() => (refreshing = null));
    return { token: await refreshing, how: "app" };
  }
  async function refreshCred(cred) {
    if (!cred.refresh || (cred.refreshExpiresAt && Date.now() >= cred.refreshExpiresAt)) {
      await forget();
      throw new Error("Your GitHub sign-in ran out (after 6 months unused) — sign in with GitHub again");
    }
    // No client secret: GitHub doesn't ask for one for a token from the
    // device flow.
    const data = await postForm("https://github.com/login/oauth/access_token", {
      client_id: cred.clientId,
      grant_type: "refresh_token",
      refresh_token: cred.refresh
    });
    if (!data.access_token) {
      if (data.error === "bad_refresh_token" || data.error === "unauthorized" || data.error === "incorrect_client_credentials") {
        await forget();
        throw new Error("GitHub ended the sign-in (revoked, or the app changed) — sign in with GitHub again");
      }
      throw new Error(`Couldn't renew the GitHub sign-in: ${data.error_description || data.error || "no answer"}`);
    }
    const next = credFrom(data, cred.clientId);
    await vaultSet(CRED, next);
    return next.access;
  }

  // Only fine-grained tokens (github_pat_…): a classic one (ghp_…) with
  // the repo scope, or an old OAuth sign-in's (gho_…), can read, change and
  // delete every repo the account has, so Vimscope doesn't keep one.
  const FINE_GRAINED = /^github_pat_[A-Za-z0-9_]{20,}$/;
  const CLASSIC_REFUSED =
    "Vimscope only takes a fine-grained token (github_pat_…), not a classic one (ghp_…): a classic token can read, change and delete every repo you have. " +
    "Make a fine-grained one with Only select repositories (your two backup repos) and Contents read and write — or Sign in with GitHub.";
  const isFineGrained = (t) => FINE_GRAINED.test(String(t || ""));

  // A pasted token: checked, then kept.
  async function linkToken(raw) {
    const token = String(raw || "").trim();
    if (!token) throw new Error("Paste a token first");
    if (!isFineGrained(token)) throw new Error(/^gh[opsu]_/.test(token) ? CLASSIC_REFUSED : "That doesn't look like a fine-grained GitHub token (github_pat_…)");
    const login = await whoAmI(token);
    await vaultSet(CRED, { how: "token", access: token });
    await chrome.storage.local.set({ [LOGIN_KEY]: login, [LINKED_BY_KEY]: "token" });
    return login;
  }

  async function unlink() {
    await forget();
    refreshing = null;
  }

  async function account() {
    const { token, how } = await accessToken();
    const r = await chrome.storage.local.get(LOGIN_KEY);
    let login = r[LOGIN_KEY];
    if (!login) {
      login = await whoAmI(token);
      await chrome.storage.local.set({ [LOGIN_KEY]: login });
    }
    return { token, login, how };
  }

  async function filesFor(kind, opts) {
    if (kind === "config") {
      const all = await chrome.storage.local.get(null);
      return [{ path: CONFIG_FILE, content: configText(all, { perSite: opts.perSite !== false, branding: opts.branding === true }) }];
    }
    const tree = await chrome.bookmarks.getTree();
    return [
      { path: "bookmarks.html", content: bookmarksHtml(tree) },
      { path: "bookmarks.md", content: bookmarksMarkdown(tree) }
    ];
  }

  async function setState(kind, patch) {
    const r = await chrome.storage.local.get(STATE_KEY);
    const state = r[STATE_KEY] && typeof r[STATE_KEY] === "object" ? r[STATE_KEY] : {};
    state[kind] = { ...(state[kind] || {}), ...patch };
    await chrome.storage.local.set({ [STATE_KEY]: state });
  }

  // ---- A notification when a backup fails --------------------------------
  // Any backup but one pressed on the options page (that shows its error
  // right there). It stays until you click it, close it or use a button
  // (requireInteraction). One per repo: a new failure replaces the last,
  // and the next backup that works takes it away. Clicking it, or "Open
  // GitHub backup", opens the options page; "Try again" backs up again.
  // Off with Options → GitHub backup → "Notify me when a backup fails".
  const FAIL_NOTIFY_KEY = "vimscopeBackupFailNotify";
  const FAIL_NOTE = { config: "vimscope-backup-failed-config", bookmarks: "vimscope-backup-failed-bookmarks", test: "vimscope-backup-failed-test" };
  // { test: true }: the options page's "Send a test notification" — shown
  // even with notifications turned off, and its Try again does nothing.
  async function notifyFailed(kind, error, { test = false } = {}) {
    if (!globalThis.chrome?.notifications) return false;
    const r = await chrome.storage.local.get(FAIL_NOTIFY_KEY).catch(() => ({}));
    if (!test && r[FAIL_NOTIFY_KEY] === false) return false;
    const what = kind === "config" ? "settings and keybindings" : "bookmarks";
    await chrome.notifications.create(test ? FAIL_NOTE.test : FAIL_NOTE[kind], {
      type: "basic",
      iconUrl: chrome.runtime.getURL("images/icon128.png"),
      title: `Vimscope: ${test ? "(test) " : ""}the ${what} backup failed`,
      message: String(error).slice(0, 400),
      contextMessage: "Stays until you close it — click to open GitHub backup",
      priority: 2,
      requireInteraction: true,
      buttons: [{ title: "Open GitHub backup" }, { title: "Try again" }]
    }).catch(() => {});
    return true;
  }
  const testNotification = () =>
    notifyFailed(
      "bookmarks",
      "This is only a test — nothing failed. A real one says why, like: Vimscope can't reach you/vimscope-bookmarks: make it on GitHub (private), then give Vimscope's GitHub app access to it.",
      { test: true }
    );
  const clearFailed = (kind) => globalThis.chrome?.notifications?.clear(FAIL_NOTE[kind]).catch(() => {});

  const REPO_DESCRIPTION = { config: "vimscope settings and keybindings", bookmarks: "Bookmarks, backed up by vimscope" };

  // Back one up now. reason: "by hand", "daily", "weekly", "on change".
  const running = {};
  function sync(kind, reason) {
    if (running[kind]) return running[kind];
    running[kind] = (async () => {
      try {
        const { token, login, how } = await account();
        const stored = await chrome.storage.local.get(SYNC_KEYS[kind]);
        const opts = syncOptions(kind, stored[SYNC_KEYS[kind]]);
        const repo = await ensureRepo(token, login, opts, REPO_DESCRIPTION[kind], how);
        const files = await filesFor(kind, opts);
        const what = kind === "config" ? "Settings and keybindings" : "Bookmarks";
        const result = await commitFiles(token, repo, files, `${what} — ${reason} backup`);
        await setState(kind, { at: Date.now(), error: "", result, url: repo.html_url });
        clearFailed(kind);
        return { ok: true, result, url: repo.html_url };
      } catch (e) {
        await setState(kind, { error: String(e.message || e), errorAt: Date.now() });
        if (reason !== "by hand") notifyFailed(kind, e.message || e);
        return { ok: false, error: String(e.message || e) };
      } finally {
        running[kind] = null;
      }
    })();
    return running[kind];
  }

  // A file from the repo, as text.
  async function fetchFile(kind) {
    const { token, login } = await account();
    const stored = await chrome.storage.local.get(SYNC_KEYS[kind]);
    const opts = syncOptions(kind, stored[SYNC_KEYS[kind]]);
    const path = kind === "config" ? CONFIG_FILE : "bookmarks.html";
    try {
      return await gh(token, "GET", `/repos/${login}/${opts.repo}/contents/${encodeURIComponent(path)}`, null, true);
    } catch (e) {
      if (e.status === 404) throw new Error(`No ${path} in ${login}/${opts.repo} yet — back up first`);
      throw e;
    }
  }

  // ---- Sign in with GitHub (device flow) ---------------------------------

  async function clientId() {
    const r = await chrome.storage.local.get(CLIENT_ID_KEY);
    const id = typeof r[CLIENT_ID_KEY] === "string" ? r[CLIENT_ID_KEY].trim() : "";
    return id || APP_CLIENT_ID;
  }
  async function appSlug() {
    const r = await chrome.storage.local.get(APP_SLUG_KEY);
    const slug = typeof r[APP_SLUG_KEY] === "string" ? r[APP_SLUG_KEY].trim() : "";
    return slug || APP_SLUG;
  }
  // Where you pick which repos the app can reach (GitHub sends you to its
  // settings instead if it's installed already).
  const installUrl = (slug) => (slug ? `https://github.com/apps/${encodeURIComponent(slug)}/installations/new` : "");
  // A GitHub App's Client ID starts Iv; an OAuth app's (Ov23…) would sign
  // in with access to every repo, which Vimscope no longer asks for.
  const isAppClientId = (id) => /^Iv[A-Za-z0-9._-]{6,62}$/.test(id);

  async function postForm(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`GitHub answered ${res.status} — ${text.slice(0, 120)}`);
    }
  }

  // → { device_code, user_code, verification_uri, expires_in, interval }
  async function deviceStart() {
    const id = await clientId();
    if (!id) {
      const err = new Error("Sign in with GitHub needs vimscope's GitHub app Client ID first");
      err.code = "no-client-id";
      throw err;
    }
    if (!isAppClientId(id)) {
      const err = new Error("That Client ID isn't a GitHub App's (they start Iv) — an OAuth app's would get every repo you have. Set up the GitHub App instead");
      err.code = "no-client-id";
      throw err;
    }
    // No scope: a GitHub App's reach is what it's installed on, with the
    // permissions it was registered with (Contents: read and write).
    const data = await postForm("https://github.com/login/device/code", { client_id: id });
    if (data.error) {
      throw new Error(
        data.error === "device_flow_disabled"
          ? "That GitHub app doesn't have device flow turned on (its settings: Enable Device Flow)"
          : data.error_description || data.error
      );
    }
    return data;
  }

  // One check: → { pending, interval? } | { ok, login } | { ok: false, error }.
  async function devicePoll(deviceCode) {
    const id = await clientId();
    const data = await postForm("https://github.com/login/oauth/access_token", {
      client_id: id,
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code"
    });
    if (data.access_token) {
      const login = await whoAmI(data.access_token);
      await vaultSet(CRED, credFrom(data, id));
      await chrome.storage.local.set({ [LOGIN_KEY]: login, [LINKED_BY_KEY]: "app" });
      return { ok: true, login };
    }
    if (data.error === "authorization_pending") return { pending: true };
    if (data.error === "slow_down") return { pending: true, interval: data.interval };
    const why = {
      expired_token: "The code expired — sign in again",
      access_denied: "Cancelled on GitHub",
      incorrect_device_code: "That sign-in went stale — sign in again"
    };
    return { ok: false, error: why[data.error] || data.error_description || data.error || "Sign-in failed" };
  }

  // ---- Schedules (background.js) ----------------------------------------

  const ALARM = { config: "vimscope-gh-config", bookmarks: "vimscope-gh-bookmarks" };
  const CHANGE_ALARM = { config: "vimscope-gh-config-change", bookmarks: "vimscope-gh-bookmarks-change" };

  // The next midnight (weekly: the next one going into weekday, 0 = Sunday).
  function nextMidnight(schedule, weekday, from = Date.now()) {
    const d = new Date(from);
    d.setHours(24, 0, 0, 0);
    if (schedule === "weekly") while (d.getDay() !== weekday) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  // The last one that has passed.
  function lastMidnight(schedule, weekday, from = Date.now()) {
    const d = new Date(from);
    d.setHours(0, 0, 0, 0);
    if (schedule === "weekly") while (d.getDay() !== weekday) d.setDate(d.getDate() - 1);
    return d.getTime();
  }

  async function reschedule() {
    if (!chrome.alarms) return;
    const all = await chrome.storage.local.get([LOGIN_KEY, STATE_KEY, CHANGE_DUE_KEY, SYNC_KEYS.config, SYNC_KEYS.bookmarks]);
    for (const kind of ["config", "bookmarks"]) {
      const opts = syncOptions(kind, all[SYNC_KEYS[kind]]);
      // A waiting "on every change" backup: dropped if that's no longer the
      // schedule, set again if the browser restarted and lost its alarm.
      const due = all[CHANGE_DUE_KEY]?.[kind];
      if (!all[LOGIN_KEY] || opts.schedule !== "change") {
        await chrome.alarms.clear(CHANGE_ALARM[kind]);
        if (due) await setChangeDue(kind, null);
      } else if (due && !(await chrome.alarms.get(CHANGE_ALARM[kind]))) {
        await chrome.alarms.create(CHANGE_ALARM[kind], { when: Math.max(due, Date.now() + 1000) });
      }
      if (!all[LOGIN_KEY] || (opts.schedule !== "daily" && opts.schedule !== "weekly")) {
        await chrome.alarms.clear(ALARM[kind]);
        continue;
      }
      // Missed one (the browser was closed at midnight): catch up now.
      const last = all[STATE_KEY]?.[kind]?.at || 0;
      if (last && last < lastMidnight(opts.schedule, opts.weekday)) sync(kind, opts.schedule);
      await chrome.alarms.create(ALARM[kind], { when: nextMidnight(opts.schedule, opts.weekday) });
    }
  }

  // "On every change" / bookmarks' "On every save": the chosen wait (half a
  // minute to a day) after the last change, so a burst of them (dragging a
  // slider, moving ten bookmarks outside bookmarks mode) is one commit.
  const savedAt = {};
  async function setChangeDue(kind, when) {
    const r = await chrome.storage.local.get(CHANGE_DUE_KEY);
    const due = { ...(r[CHANGE_DUE_KEY] || {}) };
    if (when) due[kind] = when;
    else delete due[kind];
    await chrome.storage.local.set({ [CHANGE_DUE_KEY]: due });
  }
  async function changed(kind) {
    if (!chrome.alarms) return;
    // The bookmark events a save itself sets off: that save is backed up already.
    if (Date.now() - (savedAt[kind] || 0) < 5000) return;
    const all = await chrome.storage.local.get([LOGIN_KEY, SYNC_KEYS[kind]]);
    const opts = syncOptions(kind, all[SYNC_KEYS[kind]]);
    if (!all[LOGIN_KEY] || opts.schedule !== "change") return;
    await chrome.alarms.create(CHANGE_ALARM[kind], { delayInMinutes: opts.wait });
    await setChangeDue(kind, Date.now() + opts.wait * 60000);
  }

  // A save in bookmarks mode (:w, :wq, Save in the unsaved-changes box, the
  // save on quitting): backed up at once, one commit for the whole save.
  async function saved(kind) {
    if (!chrome.alarms) return;
    const all = await chrome.storage.local.get([LOGIN_KEY, SYNC_KEYS[kind]]);
    if (!all[LOGIN_KEY] || syncOptions(kind, all[SYNC_KEYS[kind]]).schedule !== "change") return;
    savedAt[kind] = Date.now();
    await chrome.alarms.clear(CHANGE_ALARM[kind]);
    await setChangeDue(kind, null);
    // One already running read the bookmarks before this save: again after it.
    if (running[kind]) running[kind].finally(() => sync(kind, "on save"));
    else sync(kind, "on save");
  }

  // GitHub backup on the options page, in front: a tab already open on the
  // options page is used, and its window raised (a click on a notification
  // doesn't bring the browser forward by itself — on i3, it may be on
  // another workspace).
  async function openBackupPage() {
    const base = chrome.runtime.getURL("options.html");
    const url = base + "#github-backup";
    const [open] = await chrome.tabs.query({ url: base + "*" }).catch(() => []);
    const tab = open ? await chrome.tabs.update(open.id, { url, active: true }) : await chrome.tabs.create({ url, active: true });
    if (tab && tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true, drawAttention: true }).catch(() => {});
  }

  // The failure notification: clicked (button -1), Open GitHub backup (0)
  // or Try again (1). → what it did, or null if it wasn't ours.
  function noteAction(id, button) {
    const kind = id === FAIL_NOTE.config ? "config" : id === FAIL_NOTE.bookmarks ? "bookmarks" : id === FAIL_NOTE.test ? "test" : null;
    if (!kind) return null;
    chrome.notifications.clear(id);
    if (button === 1 && kind === "test") return "test"; // nothing to try again
    if (button === 1) {
      sync(kind, "retry"); // fails again: a new notification
      return "retry";
    }
    openBackupPage();
    return "open";
  }

  function initBackground() {
    if (!chrome.alarms) return;
    chrome.alarms.onAlarm.addListener((alarm) => {
      for (const kind of ["config", "bookmarks"]) {
        if (alarm.name === CHANGE_ALARM[kind]) setChangeDue(kind, null).finally(() => sync(kind, "on change"));
        if (alarm.name === ALARM[kind]) {
          chrome.storage.local.get(SYNC_KEYS[kind]).then((r) => {
            const opts = syncOptions(kind, r[SYNC_KEYS[kind]]);
            sync(kind, opts.schedule).finally(reschedule);
          });
        }
      }
    });
    const configKeys = new Set([...SETTING_KEYS, PICKER_KEYMAP_KEY, PAGE_KEYMAP_KEY, LEGACY_ALL_WINDOWS_KEY]);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      const keys = Object.keys(changes);
      if (keys.some((k) => k === LOGIN_KEY || k === SYNC_KEYS.config || k === SYNC_KEYS.bookmarks)) reschedule();
      if (keys.some((k) => configKeys.has(k))) changed("config");
    });
    if (chrome.bookmarks) {
      const bump = () => changed("bookmarks");
      for (const ev of ["onCreated", "onRemoved", "onChanged", "onMoved", "onChildrenReordered", "onImportEnded"]) chrome.bookmarks[ev]?.addListener(bump);
    }
    chrome.notifications?.onClicked.addListener((id) => noteAction(id, -1));
    chrome.notifications?.onButtonClicked.addListener((id, button) => noteAction(id, button));
    // An old token in chrome.storage.local goes into the vault first.
    moveOldToken().catch(() => {}).finally(reschedule);
  }

  globalThis.VimscopeGithubSync = {
    LOGIN_KEY,
    LINKED_BY_KEY,
    CLIENT_ID_KEY,
    APP_SLUG_KEY,
    APP_CLIENT_ID,
    APP_SLUG,
    NEVER_IN_FILE,
    FAIL_NOTIFY_KEY,
    noteAction,
    testNotification,
    isFineGrained,
    saved,
    PER_SITE_KEYS,
    appSlug,
    installUrl,
    newRepoUrl,
    REPO_DESCRIPTION,
    isAppClientId,
    linkToken,
    moveOldToken,
    unlink,
    deviceStart,
    devicePoll,
    STATE_KEY,
    SYNC_KEYS,
    RETENTION_DAYS_KEY,
    DEFAULT_RETENTION_DAYS,
    SCHEDULES,
    MIN_WAIT,
    MAX_WAIT,
    changeWait,
    DEFAULT_SYNC,
    SETTING_KEYS,
    settingKeys,
    CONFIG_FILE,
    syncOptions,
    scheduleDays,
    buildConfig,
    configText,
    planImport,
    applyImport,
    bookmarksHtml,
    bookmarksMarkdown,
    parseBookmarksHtml,
    importBookmarks,
    whoAmI,
    sync,
    fetchFile,
    nextMidnight,
    lastMidnight,
    reschedule,
    initBackground
  };
})();
