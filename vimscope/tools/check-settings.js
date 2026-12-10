#!/usr/bin/env node
// Every setting in "Save settings to a file…" (and so in configs)?
// Finds the storage keys the settings pages use (options page, the ? panel's
// settings list, the keybindings page) and fails if one isn't in
// github-sync.js's SETTING_KEYS. Run it after adding a setting:
//   node tools/check-settings.js
// Keybindings need nothing: the file has every mode's every action.
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..");
const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "");

// Used on those pages but not settings (state, or private):
const NOT_SETTINGS = new Set([
  "vimscopeImportReport", // the last import's report
  "vimscopeTutorGoal", // the tutor's goal right now
  "vimscopeTutorSeen",
  "vimscopeTutorCached",
  "vimscopeConfigs", // the configs themselves
  "vimscopePickerKeymap", // keybindings: in the file as keybindings
  "vimscopePageNavKeymap",
  "vimscopeAllWindowsToggleKey",
  "vimscopeBranding", // a $500 supporter's own branding: goes with the key, not settings
  "vimscopeSupporter", // the supporter key (has the buyer's email): never in a file
  "vimscopeSupporterPrefs",
  "vimscopePickerInPage" // the old, less private picker: only by hand, never from a file
]);

const gs = read("github-sync.js");
const start = gs.indexOf("const SETTING_KEYS");
const listed = new Set([...gs.slice(start, gs.indexOf("];", start)).matchAll(/"(vimscope\w+)"/g)].map((m) => m[1]));
// SETTING_KEYS also names some by constant (RETENTION_DAYS_KEY, SYNC_KEYS):
for (const m of gs.matchAll(/(?:RETENTION_DAYS_KEY|config|bookmarks)\s*[:=]\s*"(vimscope\w+)"/g)) listed.add(m[1]);
// The GitHub sign-in's own keys aren't settings either:
for (const m of gs.matchAll(/(?:TOKEN_KEY|LOGIN_KEY|LINKED_BY_KEY|CLIENT_ID_KEY|APP_SLUG_KEY|STATE_KEY)\s*=\s*"(vimscope\w+)"/g)) NOT_SETTINGS.add(m[1]);

// Never in a file (github-sync.js's NEVER_IN_FILE): none of them may be in
// SETTING_KEYS.
const never = ["vimscopeSupporter", "vimscopeSupporterPrefs", "vimscopeBranding", ...[...NOT_SETTINGS].filter((k) => k.startsWith("vimscopeGithub"))];
const leaked = never.filter((k) => listed.has(k));
if (leaked.length) {
  console.log("Must never be in the settings file, but they're in SETTING_KEYS: " + leaked.join(", "));
  process.exit(1);
}

const files = ["options.js", "options-github.js", "options-configs.js", "options.html", "settings-catalog.js", "keybindings.js", "keybindings.html", "keys-panel.js"];
const missing = [];
for (const f of files)
  for (const m of read(f).matchAll(/"(vimscope[A-Z]\w+)"/g))
    if (!listed.has(m[1]) && !NOT_SETTINGS.has(m[1]) && !missing.some((x) => x[0] === m[1])) missing.push([m[1], f]);

if (missing.length) {
  console.log("Not in the settings file (add to SETTING_KEYS in github-sync.js, or to NOT_SETTINGS here if it isn't a setting):");
  for (const [k, f] of missing) console.log("  " + k + "   (" + f + ")");
  process.exit(1);
}
console.log(`OK: all ${listed.size} settings are in the settings file.`);
