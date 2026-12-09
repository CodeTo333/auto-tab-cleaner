(function () {
  // GitHub backup: your settings file and your bookmarks, each in a repo of
  // your own, uploaded on a schedule (on every change, daily or weekly at
  // midnight) or by hand — and read back in, from GitHub or a file.
  //
  // Linking: "Sign in with GitHub" (OAuth's device flow — you approve
  // vimscope on github.com, typing in a short code it shows; no client
  // secret needed, which an extension couldn't keep), or a personal access
  // token pasted in. Either way the token is kept in chrome.storage.local,
  // sent only to GitHub, and never written into the settings file.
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

  const TOKEN_KEY = "vimscopeGithubToken";
  // Sign in with GitHub needs a GitHub OAuth app with device flow on — its
  // Client ID goes here (not a secret: it's public in every sign-in URL).
  // Until one is set, the options page asks for it (stored as
  // CLIENT_ID_KEY) and says how to make one.
  const OAUTH_CLIENT_ID = "";
  const CLIENT_ID_KEY = "vimscopeGithubClientId";
  // What a sign-in asks for: repo = make repos (private ones too) and
  // commit to them.
  const OAUTH_SCOPE = "repo";
  const LOGIN_KEY = "vimscopeGithubLogin";
  const STATE_KEY = "vimscopeGithubSyncState"; // { config: { at, error, url, result }, bookmarks: … }
  const SYNC_KEYS = { config: "vimscopeGithubConfigSync", bookmarks: "vimscopeGithubBookmarksSync" };
  // How long deleted bookmarks stay restorable (recently-deleted.html) —
  // the bookmark backup's period should match it.
  const RETENTION_DAYS_KEY = "vimscopeRecentlyDeletedDays";
  const DEFAULT_RETENTION_DAYS = 7;
  const SCHEDULES = ["off", "change", "daily", "weekly"];
  const DEFAULT_SYNC = {
    config: { repo: "vimscope-config", private: true, schedule: "off", weekday: 0 },
    bookmarks: { repo: "vimscope-bookmarks", private: true, schedule: "off", weekday: 0 }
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
    "vimscopeNameFolderWindows", "vimscopeBookmarkTabsMode", "vimscopeBookmarksSearchScope", "vimscopeBookmarksRegexNarrow", "vimscopeTabsRegexNarrow", "vimscopeMarksScope", "vimscopeElementSearchSeconds", "vimscopeQuickBookmark", "vimscopeDownloadAsk",
    "vimscopeMarksDefaultSort", "vimscopeMarksLineNumbers", "vimscopeMarksDefaultDock", "vimscopeMarksRememberDock", "vimscopeStampDefaultColor", "vimscopeStampsView", "vimscopeStampLabelColors", "vimscopeStampSectionEndNote", "vimscopeStampSectionEndPause", "vimscopeTimelineMoves", "vimscopeSlowLoad", "vimscopeEscapeAlwaysLeaves", "vimscopeDimUnloadedIcons", "vimscopeUnloadedTag", "vimscopeDimUnloadedTitles", "vimscopeSlowLoadEvery", "vimscopeSlowLoadMaxCpu", "vimscopeSlowLoadMinFreeMem", "vimscopeStampGridLayers", "vimscopeSupporter", "vimscopeSupporterPrefs", "vimscopeBookmarksPreviewPath",
    "vimscopeBookmarksConfirmUnsaved", "vimscopeFoldersOnlyPreviewBookmarks",
    "vimscopeBulkOpenConfirmThreshold", "vimscopeBulkDeleteConfirmThreshold", "vimscopeDeleteNoticeBookmarks", "vimscopeDeleteFlashBookmarks", "vimscopeDeleteNoticeTabs", "vimscopeDeleteFlashTabs", "vimscopeDeleteFlashStyle", "vimscopeBulkCloseConfirmThreshold",
    "vimscopeWidthPercent", "vimscopeHeightPercent", "vimscopeFontSizeLegacy", "vimscopeFontSizeConstant", "vimscopeFontMinSize",
    "vimscopeFontMaxSize", "vimscopeSelectionColor", "vimscopeRelativeNumbers", "vimscopeFaviconSize", "vimscopeRelativeNumberColor", "vimscopeScrolloff",
    "vimscopeJumpHintPosition", "vimscopeJumpHintPercent", "vimscopeNtpOverrideEnabled",
    "vimscopeGlobalKeyTabs", "vimscopeGlobalKeySearch", "vimscopeGlobalKeyBookmarks", "vimscopeGlobalKeyBookmarkPage", "vimscopeGlobalKeyNewTab", "vimscopeGlobalKeyNewTabTabs", "vimscopeGlobalKeyNewTabSearch", "vimscopeGlobalKeyNewTabBookmarks", "vimscopeNewTabPosition",
    "vimscopePageNavEnabled", "vimscopePageNavScrollStep", "vimscopePageNavSmoothScroll", "vimscopePageNavHintChars", "vimscopeStickyHintChars", "vimscopeHintsHideWhileMoving", "vimscopeHintsHideSites", "vimscopeHintsReturnMs", "vimscopeMarksPreviewDefault", "vimscopeStickyShiftPick", "vimscopeHintShiftPick", "vimscopeHintStyle", "vimscopeHintModes", "vimscopeHintColor", "vimscopeHintColorNewTab", "vimscopeHintColorText", "vimscopeHintColorScroll",
    "vimscopePageNavBareTabJumps", "vimscopeVisualScrolloff", "vimscopeTextLineNumbers", "vimscopeTextFindAcrossLines",
    "vimscopeSiteList", "vimscopeSiteListRaw", "vimscopeSiteListMode",
    "vimscopeElementsDefaultDock", "vimscopeElementsRememberDock", "vimscopeElementsAutoFit", "vimscopeElementsPreviews", "vimscopeElementsKinds",
    "vimscopeSiteModes", "vimscopeCustomCommands", "vimscopeMediaMenuOrder", "vimscopeMediaMenuChoiceOrder",
    // Added 2026-12-03 (they were missing, so files and configs skipped them):
    "vimscopeLiveRefreshMs", "vimscopeMoveTabWrap", "vimscopeSkipPageTransitions", "vimscopePickerFirstDraw",
    "vimscopeUndoCachedSitesOn", "vimscopeUndoCachedSites", "vimscopeUndoLoadLimitOn", "vimscopeUndoLoadLimit", "vimscopeUndoCursorToRestored",
    RETENTION_DAYS_KEY, SYNC_KEYS.config, SYNC_KEYS.bookmarks
  ];
  // SETTING_KEYS, and whatever the ? panel's settings list has that isn't
  // in it (where that's loaded): a setting added there is in the file even
  // if it's forgotten here. tools/check-settings.js checks this list.
  const settingKeys = () => {
    const extra = (globalThis.VimscopeSettings && globalThis.VimscopeSettings.STORAGE_KEYS) || [];
    return [...new Set([...SETTING_KEYS, ...extra.filter((k) => typeof k === "string" && k.startsWith("vimscope"))])];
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
      weekday: Number.isInteger(v.weekday) && v.weekday >= 0 && v.weekday <= 6 ? v.weekday : d.weekday
    };
  }

  // A schedule's period in days (for matching the restore period), or null.
  const scheduleDays = (schedule) => (schedule === "daily" ? 1 : schedule === "weekly" ? 7 : null);

  // ---- The settings file ----------------------------------------------

  const sortKeys = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));

  // all: chrome.storage.local's whole contents.
  function buildConfig(all) {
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
    for (const key of settingKeys()) if (all[key] !== undefined) settings[key] = all[key];
    const version = globalThis.chrome?.runtime?.getManifest?.()?.version || "";
    return { format: FORMAT, formatVersion: FORMAT_VERSION, vimscopeVersion: version, keybindings, settings: sortKeys(settings) };
  }

  const configText = (all) => JSON.stringify(buildConfig(all), null, 2) + "\n";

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
      // Never made public by a file: only the options page's warnings can.
      if (key === SYNC_KEYS.bookmarks && v && typeof v === "object") {
        v = { ...v, private: syncOptions("bookmarks", all[key]).private ? true : v.private !== false };
      }
      set[key] = v;
      report.settings++;
    }
    return { set, remove, report };
  }

  async function applyImport(text) {
    const all = await chrome.storage.local.get(null);
    const plan = planImport(text, all);
    if (plan.remove.length) await chrome.storage.local.remove(plan.remove);
    await chrome.storage.local.set(plan.set);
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
    const res = await fetch(API + path, {
      method,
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

  // The repo, made if it isn't there yet (with a README, so it has a
  // branch), and set private / public to match.
  async function ensureRepo(token, login, opts, description) {
    let repo = null;
    try {
      repo = await gh(token, "GET", `/repos/${login}/${opts.repo}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (!repo) {
      repo = await gh(token, "POST", "/user/repos", { name: opts.repo, private: opts.private, auto_init: true, description });
    } else if (repo.private !== opts.private) {
      repo = await gh(token, "PATCH", `/repos/${login}/${opts.repo}`, { private: opts.private });
    }
    return repo;
  }

  // One commit with every file. → "committed" | "unchanged".
  async function commitFiles(token, repo, files, message) {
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

  async function account() {
    const all = await chrome.storage.local.get([TOKEN_KEY, LOGIN_KEY]);
    const token = all[TOKEN_KEY];
    if (!token) throw new Error("No GitHub account linked — link one on the options page");
    let login = all[LOGIN_KEY];
    if (!login) {
      login = await whoAmI(token);
      await chrome.storage.local.set({ [LOGIN_KEY]: login });
    }
    return { token, login };
  }

  async function filesFor(kind) {
    if (kind === "config") {
      const all = await chrome.storage.local.get(null);
      return [{ path: CONFIG_FILE, content: configText(all) }];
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

  // Back one up now. reason: "by hand", "daily", "weekly", "on change".
  const running = {};
  function sync(kind, reason) {
    if (running[kind]) return running[kind];
    running[kind] = (async () => {
      try {
        const { token, login } = await account();
        const stored = await chrome.storage.local.get(SYNC_KEYS[kind]);
        const opts = syncOptions(kind, stored[SYNC_KEYS[kind]]);
        const repo = await ensureRepo(token, login, opts, kind === "config" ? "vimscope settings and keybindings" : "Bookmarks, backed up by vimscope");
        const files = await filesFor(kind);
        const what = kind === "config" ? "Settings and keybindings" : "Bookmarks";
        const result = await commitFiles(token, repo, files, `${what} — ${reason} backup`);
        await setState(kind, { at: Date.now(), error: "", result, url: repo.html_url });
        return { ok: true, result, url: repo.html_url };
      } catch (e) {
        await setState(kind, { error: String(e.message || e), errorAt: Date.now() });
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
    return id || OAUTH_CLIENT_ID;
  }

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
    const data = await postForm("https://github.com/login/device/code", { client_id: id, scope: OAUTH_SCOPE });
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
      await chrome.storage.local.set({ [TOKEN_KEY]: data.access_token, [LOGIN_KEY]: login });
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
    const all = await chrome.storage.local.get([TOKEN_KEY, STATE_KEY, SYNC_KEYS.config, SYNC_KEYS.bookmarks]);
    for (const kind of ["config", "bookmarks"]) {
      const opts = syncOptions(kind, all[SYNC_KEYS[kind]]);
      if (!all[TOKEN_KEY] || (opts.schedule !== "daily" && opts.schedule !== "weekly")) {
        await chrome.alarms.clear(ALARM[kind]);
        continue;
      }
      // Missed one (the browser was closed at midnight): catch up now.
      const last = all[STATE_KEY]?.[kind]?.at || 0;
      if (last && last < lastMidnight(opts.schedule, opts.weekday)) sync(kind, opts.schedule);
      await chrome.alarms.create(ALARM[kind], { when: nextMidnight(opts.schedule, opts.weekday) });
    }
  }

  // "On every change": a short wait after the last change, so a burst of
  // them (dragging a slider, moving ten bookmarks) is one commit.
  async function changed(kind) {
    if (!chrome.alarms) return;
    const all = await chrome.storage.local.get([TOKEN_KEY, SYNC_KEYS[kind]]);
    if (!all[TOKEN_KEY] || syncOptions(kind, all[SYNC_KEYS[kind]]).schedule !== "change") return;
    await chrome.alarms.create(CHANGE_ALARM[kind], { delayInMinutes: 0.5 });
  }

  function initBackground() {
    if (!chrome.alarms) return;
    chrome.alarms.onAlarm.addListener((alarm) => {
      for (const kind of ["config", "bookmarks"]) {
        if (alarm.name === CHANGE_ALARM[kind]) sync(kind, "on change");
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
      if (keys.some((k) => k === TOKEN_KEY || k === SYNC_KEYS.config || k === SYNC_KEYS.bookmarks)) reschedule();
      if (keys.some((k) => configKeys.has(k))) changed("config");
    });
    if (chrome.bookmarks) {
      const bump = () => changed("bookmarks");
      for (const ev of ["onCreated", "onRemoved", "onChanged", "onMoved", "onChildrenReordered", "onImportEnded"]) chrome.bookmarks[ev]?.addListener(bump);
    }
    reschedule();
  }

  globalThis.VimscopeGithubSync = {
    TOKEN_KEY,
    LOGIN_KEY,
    CLIENT_ID_KEY,
    OAUTH_CLIENT_ID,
    OAUTH_SCOPE,
    deviceStart,
    devicePoll,
    STATE_KEY,
    SYNC_KEYS,
    RETENTION_DAYS_KEY,
    DEFAULT_RETENTION_DAYS,
    SCHEDULES,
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
