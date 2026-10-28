// Toolbar icon popup: quick add/remove of the current site on the bare-key
// site list (see site-match.js), the full list with per-entry remove, the
// blocklist/allowlist switch, and links to the settings/keybindings pages.
// Every edit goes through siteMatch.saveSiteListRaw(), so keybindings.html's
// textarea (comments included) and every open tab's global-hotkeys.js pick
// it up live via chrome.storage.onChanged.
const siteMatch = globalThis.VimscopeSiteMatch;

const statusPill = document.getElementById("status-pill");
const siteSection = document.getElementById("site-section");
const currentHostEl = document.getElementById("current-host");
const toggleButton = document.getElementById("toggle-site");
const toggleNote = document.getElementById("toggle-note");
const modeButtons = document.querySelectorAll(".segmented button");
const listEl = document.getElementById("site-list");
const emptyListEl = document.getElementById("empty-list");
const addInput = document.getElementById("add-input");
const addButton = document.getElementById("add-button");

let raw = "";
let mode = "blocklist";
// URL of the active tab, or null when it's somewhere the content script
// never runs (chrome://, brave://, the Web Store, extension pages) — the
// site list has nothing to gate there.
let pageUrl = null;

// "www." dropped so the default entry covers the whole site — a bare host
// already matches its subdomains (site-match.js).
function defaultPatternFor(url) {
  return url.hostname.replace(/^www\./, "");
}

function addPattern(pattern) {
  pattern = pattern.trim();
  if (!pattern) return;
  if (siteMatch.parseSiteList(raw).includes(pattern)) return;
  const base = raw.replace(/\s+$/, "");
  raw = base ? `${base}\n${pattern}` : pattern;
  save();
}

// Drops every line equal to one of `patterns` — exact line matches only,
// so comments and other entries in the raw text are left untouched.
function removePatterns(patterns) {
  const remove = new Set(patterns);
  raw = raw
    .split("\n")
    .filter((line) => !remove.has(line.trim()))
    .join("\n");
  save();
}

function save() {
  siteMatch.saveSiteListRaw(raw).then(render);
}

function render() {
  const list = siteMatch.parseSiteList(raw);
  const compiled = siteMatch.compileSiteList(list);
  const matches = pageUrl ? siteMatch.matchingPatterns(compiled, pageUrl).map((p) => p.source) : [];

  for (const button of modeButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }

  if (pageUrl) {
    const enabled = siteMatch.isSiteEnabled(compiled, mode, pageUrl);
    siteSection.hidden = false;
    statusPill.textContent = enabled ? "active here" : "off here";
    statusPill.className = `pill ${enabled ? "on" : "off"}`;
    currentHostEl.textContent = pageUrl.hostname;

    // Toggling always flips this page's state: either add the default
    // pattern for it, or remove every entry that currently covers it.
    const willAdd = matches.length === 0;
    toggleButton.textContent = `${enabled ? "Disable" : "Enable"} on ${pageUrl.hostname}`;
    toggleButton.className = enabled ? "disable" : "enable";
    toggleButton.onclick = () => (willAdd ? addPattern(defaultPatternFor(pageUrl)) : removePatterns(matches));
    toggleNote.textContent = willAdd
      ? `Adds ${defaultPatternFor(pageUrl)} to the ${mode}`
      : `Removes ${matches.join(", ")} from the ${mode}`;
  } else {
    siteSection.hidden = true;
    statusPill.textContent = "n/a here";
    statusPill.className = "pill";
  }

  listEl.replaceChildren(
    ...list.map((pattern) => {
      const li = document.createElement("li");
      if (matches.includes(pattern)) li.className = "current";
      const label = document.createElement("span");
      label.textContent = pattern;
      const remove = document.createElement("button");
      remove.textContent = "×";
      remove.title = `Remove ${pattern}`;
      remove.addEventListener("click", () => removePatterns([pattern]));
      li.append(label, remove);
      return li;
    })
  );
  emptyListEl.hidden = list.length > 0;
}

for (const button of modeButtons) {
  button.addEventListener("click", () => {
    mode = button.dataset.mode;
    siteMatch.saveSiteListMode(mode).then(render);
  });
}

function addFromInput() {
  addPattern(addInput.value);
  addInput.value = "";
}
addButton.addEventListener("click", addFromInput);
addInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") addFromInput();
});

document.getElementById("open-settings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
document.getElementById("open-keybindings").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("keybindings.html") });
  window.close();
});

Promise.all([chrome.tabs.query({ active: true, currentWindow: true }), siteMatch.loadSiteSettings()]).then(
  ([[tab], settings]) => {
    raw = settings.raw;
    mode = settings.mode;
    try {
      const url = tab && tab.url ? new URL(tab.url) : null;
      const isWebStore = url && (url.hostname === "chromewebstore.google.com" || url.hostname === "chrome.google.com");
      pageUrl = url && /^https?:$/.test(url.protocol) && url.hostname && !isWebStore ? url : null;
    } catch {
      pageUrl = null;
    }
    render();
  }
);
