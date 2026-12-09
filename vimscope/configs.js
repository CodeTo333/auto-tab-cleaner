// Configs: whole sets of settings and keybindings you can switch between
// (Options → Configs). Built on the settings file (github-sync.js's
// buildConfig / planImport): a config is one of those files.
//
//   Vimscope defaults   built in: every setting and key at its default.
//   Kotu's Defaults     built in, recommended: the settings Kotu uses
//                       (kotu-defaults.json, next to this file).
//   My config           yours: what you had before using configs, and
//                       what you change while it's in use.
//   named ones          as many as you like, each with a name and a
//                       description, made from the settings in use.
//
// The one in use is what's stored as the settings, as always. Changing a
// setting (options page, the ? panel, an import) saves into it, if it's
// yours; on a built-in one it becomes a new config of yours, "Kotu's
// Defaults (edited)", so nothing you had is overwritten. Using another
// config: the settings now go into the one you're leaving, then the other's
// are put in their place.
//
// Never part of a config: the GitHub backup's repos and sign-in, and the
// supporter key. Switching leaves them as they are.
//
// Stored as vimscopeConfigs: { active, mine: file | null, named: [{ id,
// name, label, file }] }. active: "default", "kotu", "mine" or a named id.
(function () {
  if (globalThis.VimscopeConfigs) return;
  const GS = globalThis.VimscopeGithubSync;
  const KEY = "vimscopeConfigs";
  const EXCLUDE = new Set([GS.SYNC_KEYS.config, GS.SYNC_KEYS.bookmarks, "vimscopeSupporter", "vimscopeSupporterPrefs", "vimscopeBranding"]);
  const KEYMAP_KEYS = ["vimscopePickerKeymap", "vimscopePageNavKeymap", "vimscopeAllWindowsToggleKey"];
  const configKeys = () => GS.settingKeys().filter((k) => !EXCLUDE.has(k)).concat(KEYMAP_KEYS);
  const BUILTIN = {
    default: { id: "default", name: "Vimscope defaults", label: "Every setting and key as Vimscope comes.", builtin: true },
    kotu: { id: "kotu", name: "Kotu's Defaults", label: "The settings Kotu, who makes Vimscope, uses every day. Start with these, then change any settings and keys you'd like: your changes are saved as your own config (Kotu's Defaults (edited)), and this one stays as it is.", builtin: true, recommended: true }
  };
  const MINE = { id: "mine", name: "My config", label: "Your own settings." };

  function snapshot(all) {
    const file = GS.buildConfig(all);
    for (const k of EXCLUDE) delete file.settings[k];
    return file;
  }
  const readState = async () => {
    const v = (await chrome.storage.local.get(KEY))[KEY];
    return {
      active: (v && v.active) || "mine",
      mine: (v && v.mine) || null,
      named: Array.isArray(v && v.named) ? v.named : []
    };
  };
  const writeState = (state) => chrome.storage.local.set({ [KEY]: state });

  async function kotuFile() {
    const r = await fetch(chrome.runtime.getURL("kotu-defaults.json"));
    return r.json();
  }
  async function fileOf(id, state) {
    if (id === "default") return snapshot({});
    if (id === "kotu") return kotuFile();
    if (id === "mine") return state.mine || snapshot(await chrome.storage.local.get(null));
    const n = state.named.find((c) => c.id === id);
    return n ? n.file : null;
  }

  // While a config is being put in place, its own writes aren't "changes".
  let quietUntil = 0;
  async function apply(file) {
    quietUntil = Date.now() + 1500;
    await chrome.storage.local.remove(configKeys());
    const plan = GS.planImport(file, {});
    await chrome.storage.local.set(plan.set);
    quietUntil = Date.now() + 800;
  }

  // The settings in use, saved into the config in use (see the top).
  async function saveCurrent() {
    const state = await readState();
    const file = snapshot(await chrome.storage.local.get(null));
    if (state.active === "mine") state.mine = file;
    else if (BUILTIN[state.active]) {
      const id = "edited-" + state.active;
      const had = state.named.find((c) => c.id === id);
      if (had) had.file = file;
      else state.named.push({ id, name: BUILTIN[state.active].name + " (edited)", label: "Made when you changed a setting while using " + BUILTIN[state.active].name + ".", file });
      state.active = id;
    } else {
      const n = state.named.find((c) => c.id === state.active);
      if (n) n.file = file;
      else {
        state.active = "mine";
        state.mine = file;
      }
    }
    await writeState(state);
  }

  async function list() {
    const state = await readState();
    const rows = [BUILTIN.kotu, BUILTIN.default, MINE, ...state.named.map(({ id, name, label }) => ({ id, name, label }))];
    return { active: state.active, configs: rows.map((c) => ({ ...c, active: c.id === state.active })) };
  }

  async function use(id) {
    const state = await readState();
    if (id === state.active) return list();
    const file = await fileOf(id, state);
    if (!file) throw new Error("No such config");
    // What's in use now goes into the one being left (if it's yours).
    const leaving = snapshot(await chrome.storage.local.get(null));
    if (state.active === "mine") state.mine = leaving;
    else {
      const n = state.named.find((c) => c.id === state.active);
      if (n) n.file = leaving;
    }
    state.active = id;
    await writeState(state);
    await apply(file);
    return list();
  }

  const clean = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
  async function saveAs(name, label) {
    name = clean(name, 60);
    if (!name) throw new Error("A config needs a name");
    const state = await readState();
    const id = "c" + Date.now().toString(36);
    state.named.push({ id, name, label: clean(label, 200), file: snapshot(await chrome.storage.local.get(null)) });
    state.active = id;
    await writeState(state);
    return list();
  }
  async function edit(id, name, label) {
    const state = await readState();
    const n = state.named.find((c) => c.id === id);
    if (!n) throw new Error("Only your named configs can be renamed");
    if (name != null) n.name = clean(name, 60) || n.name;
    if (label != null) n.label = clean(label, 200);
    await writeState(state);
    return list();
  }
  async function remove(id) {
    const state = await readState();
    if (!state.named.some((c) => c.id === id)) throw new Error("Only your named configs can be deleted");
    // Deleting the one in use: its settings stay, as My config.
    if (state.active === id) {
      state.mine = snapshot(await chrome.storage.local.get(null));
      state.active = "mine";
    }
    state.named = state.named.filter((c) => c.id !== id);
    await writeState(state);
    return list();
  }

  // Background only: changes to the settings saved into the config in use.
  function initBackground() {
    const keys = new Set(configKeys());
    let timer = null;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || Date.now() < quietUntil) return;
      if (!Object.keys(changes).some((k) => keys.has(k))) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (Date.now() >= quietUntil) saveCurrent().catch(() => {});
      }, 400);
    });
  }

  async function handle(message) {
    try {
      if (message.op === "list") return { ok: true, ...(await list()) };
      if (message.op === "use") return { ok: true, ...(await use(String(message.id))) };
      if (message.op === "saveAs") return { ok: true, ...(await saveAs(message.name, message.label)) };
      if (message.op === "edit") return { ok: true, ...(await edit(String(message.id), message.name, message.label)) };
      if (message.op === "delete") return { ok: true, ...(await remove(String(message.id))) };
      return { ok: false, error: "unknown" };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  globalThis.VimscopeConfigs = { KEY, configKeys, snapshot, handle, initBackground };
})();
