// Options → Configs: a dropdown of them (built in, then yours), and for the
// one picked there: Use, and for yours Rename, Description, Delete. The
// work is the background's (configs.js, "vimscope:configs").
(function () {
  const $ = (id) => document.getElementById(id);
  const select = $("config-select");
  const status = (text) => ($("config-status").textContent = text || "");
  const ask = (op, extra = {}) => chrome.runtime.sendMessage({ type: "vimscope:configs", op, ...extra });
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let configs = [];

  function draw(r, pick) {
    if (!r || !r.ok) return status((r && r.error) || "Vimscope didn't answer");
    configs = r.configs;
    const opt = (c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.recommended ? " (recommended)" : ""}${c.active ? " — in use" : ""}</option>`;
    const builtin = configs.filter((c) => c.builtin), yours = configs.filter((c) => !c.builtin);
    select.innerHTML = `<optgroup label="Built in">${builtin.map(opt).join("")}</optgroup><optgroup label="Yours">${yours.map(opt).join("")}</optgroup>`;
    const want = pick && configs.some((c) => c.id === pick) ? pick : r.active;
    select.value = want;
    show();
  }
  // The picked one: its badges, description and buttons.
  function show() {
    const c = configs.find((x) => x.id === select.value);
    if (!c) return;
    const mine = !c.builtin && c.id !== "mine";
    $("config-badges").innerHTML =
      (c.recommended ? '<span class="badge rec">Recommended</span>' : "") + (c.builtin ? '<span class="badge">Built in</span>' : "") + (c.active ? '<span class="badge on">In use</span>' : "");
    $("config-actions").innerHTML =
      (c.active ? "" : '<button type="button" data-op="use">Use this config</button>') +
      (mine ? '<button type="button" data-op="rename">Rename…</button><button type="button" data-op="describe">Description…</button><button type="button" data-op="delete">Delete</button>' : "");
    $("config-label").textContent = c.label || "";
  }
  const refresh = (pick) => ask("list").then((r) => draw(r, pick));

  select.addEventListener("change", show);
  $("config-actions").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-op]");
    if (!b) return;
    const c = configs.find((x) => x.id === select.value);
    if (!c) return;
    const op = b.dataset.op;
    let r;
    if (op === "use") {
      status("Switching…");
      r = await ask("use", { id: c.id });
      // Every setting on this page changed: shown afresh.
      if (r && r.ok) return location.reload();
    } else if (op === "rename") {
      const n = prompt("New name:", c.name);
      if (n == null) return;
      r = await ask("edit", { id: c.id, name: n });
    } else if (op === "describe") {
      const d = prompt("Description:", c.label || "");
      if (d == null) return;
      r = await ask("edit", { id: c.id, label: d });
    } else if (op === "delete") {
      if (!confirm(`Delete the config "${c.name}"? (If it's in use, its settings stay, as My config.)`)) return;
      r = await ask("delete", { id: c.id });
    }
    status(r && r.ok ? "" : (r && r.error) || "Vimscope didn't answer");
    draw(r, op === "delete" ? null : c.id);
  });

  $("config-save-as").addEventListener("click", async () => {
    const name = prompt("Name for the new config:");
    if (!name) return;
    const label = prompt("A description (optional):", "") || "";
    const r = await ask("saveAs", { name, label });
    status(r && r.ok ? `Saved as "${name.trim()}", now in use.` : (r && r.error) || "Vimscope didn't answer");
    draw(r);
  });

  // Saved from elsewhere (:config, the ? panel, another options tab).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.vimscopeConfigs) refresh(select.value);
  });
  refresh();
})();
