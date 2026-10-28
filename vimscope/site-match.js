(function () {
  // Per-site on/off list for global-hotkeys.js's bare-key triggers, shared
  // by everything that reads or edits it: global-hotkeys.js (the content
  // script that actually gates on it), keybindings.html's "Sites" textarea,
  // and the toolbar popup's quick add/remove (action-popup.html). Loaded
  // both as a content script (manifest + background.js's executeScript
  // backstop, so it can run twice in one tab — hence the guard) and as a
  // plain <script> on those two extension pages.
  if (globalThis.VimscopeSiteMatch) return;

  // "blocklist" (default): active everywhere except the listed sites.
  // "allowlist": active only on the listed sites.
  const SITE_LIST_KEY = "vimscopeSiteList";
  // The list as the user wrote it, comments/blank lines included, so
  // keybindings.html's textarea round-trips exactly. SITE_LIST_KEY is always
  // parseSiteList() of this — every writer goes through saveSiteListRaw().
  const SITE_LIST_RAW_KEY = "vimscopeSiteListRaw";
  const SITE_LIST_MODE_KEY = "vimscopeSiteListMode";

  // A pattern is a host, optionally followed by a path: "youtube.com",
  // "*.google.com", "github.com/*/pull". Scheme is ignored if typed.
  // A bare host also matches its subdomains ("youtube.com" covers
  // "www.youtube.com" and "m.youtube.com"); "*" matches any run of
  // characters. A path part matches as a prefix of the pathname.
  function globToRegexSource(glob) {
    return glob
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
  }

  function compileSitePattern(raw) {
    const pattern = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, "");
    if (!pattern) return null;
    const slash = pattern.indexOf("/");
    const host = slash === -1 ? pattern : pattern.slice(0, slash);
    const path = slash === -1 ? "" : pattern.slice(slash);
    const hostRe = new RegExp(`^(?:.*\\.)?${globToRegexSource(host)}$`);
    const pathRe = path ? new RegExp(`^${globToRegexSource(path)}`) : null;
    return { source: raw.trim(), hostRe, pathRe };
  }

  function compileSiteList(list) {
    return (list || []).map(compileSitePattern).filter(Boolean);
  }

  function parseSiteList(raw) {
    return (raw || "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
  }

  // loc: anything with hostname/pathname — location, or a URL object.
  // Returns the compiled patterns that match, not just a boolean, so the
  // popup can show (and remove) exactly which entries cover a page.
  function matchingPatterns(compiled, loc) {
    const host = loc.hostname.toLowerCase();
    const path = loc.pathname.toLowerCase();
    return compiled.filter((p) => p.hostRe.test(host) && (!p.pathRe || p.pathRe.test(path)));
  }

  function normalizeMode(mode) {
    return mode === "allowlist" ? "allowlist" : "blocklist";
  }

  function isSiteEnabled(compiled, mode, loc) {
    const listed = matchingPatterns(compiled, loc).length > 0;
    return normalizeMode(mode) === "allowlist" ? listed : !listed;
  }

  // Reads the raw text, falling back to the parsed array for a list saved
  // before the raw key existed.
  async function loadSiteSettings() {
    const result = await chrome.storage.local.get([SITE_LIST_KEY, SITE_LIST_RAW_KEY, SITE_LIST_MODE_KEY]);
    return {
      raw: result[SITE_LIST_RAW_KEY] ?? (result[SITE_LIST_KEY] || []).join("\n"),
      mode: normalizeMode(result[SITE_LIST_MODE_KEY])
    };
  }

  function saveSiteListRaw(raw) {
    const list = parseSiteList(raw);
    return chrome.storage.local.set({ [SITE_LIST_KEY]: list, [SITE_LIST_RAW_KEY]: raw }).then(() => list);
  }

  function saveSiteListMode(mode) {
    return chrome.storage.local.set({ [SITE_LIST_MODE_KEY]: normalizeMode(mode) });
  }

  globalThis.VimscopeSiteMatch = {
    SITE_LIST_KEY,
    SITE_LIST_RAW_KEY,
    SITE_LIST_MODE_KEY,
    compileSiteList,
    parseSiteList,
    matchingPatterns,
    normalizeMode,
    isSiteEnabled,
    loadSiteSettings,
    saveSiteListRaw,
    saveSiteListMode
  };
})();
