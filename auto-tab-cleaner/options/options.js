// Options page — no page reload needed; all updates are live DOM mutations.

import { getSettings, setSettings, normalizeDomain, normalizeUrl } from "../storage.js";

// ── Toast ────────────────────────────────────────────────────────────────────

function showToast(message, type = "") {
  const container = document.getElementById("toast-container");
  const toast = document.createElement("div");
  toast.className = "toast" + (type ? " toast-" + type : "");
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3100);
}

// ── Next cleanup label ────────────────────────────────────────────────────────

async function refreshNextCleanupLabel() {
  const el = document.getElementById("next-cleanup-time");
  const response = await chrome.runtime.sendMessage({ type: "GET_NEXT_ALARM" });
  if (response?.scheduledTime) {
    const date = new Date(response.scheduledTime);
    el.textContent = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
      ", " + date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  } else {
    el.textContent = "not scheduled";
  }
}

// ── Domain list rendering ─────────────────────────────────────────────────────

function renderDomains(domains) {
  const list = document.getElementById("domain-list");
  const empty = document.getElementById("domain-empty");

  // Remove existing domain items (keep the empty state node)
  list.querySelectorAll(".domain-item").forEach((el) => el.remove());

  if (domains.length === 0) {
    empty.classList.remove("hidden");
    return;
  }

  empty.classList.add("hidden");

  for (const domain of domains) {
    const li = document.createElement("li");
    li.className = "domain-item";
    li.dataset.domain = domain;

    const label = document.createElement("span");
    label.className = "item-label";
    label.textContent = domain;

    const btn = document.createElement("button");
    btn.className = "btn btn-danger";
    btn.textContent = "Remove";
    btn.addEventListener("click", () => handleRemoveDomain(domain));

    li.appendChild(label);
    li.appendChild(btn);
    list.appendChild(li);
  }
}

// ── Scheduled close-URL list rendering ───────────────────────────────────────

function renderCloseUrls(closeUrls) {
  const list = document.getElementById("close-url-list");
  const empty = document.getElementById("close-url-empty");

  list.querySelectorAll(".close-url-item").forEach((el) => el.remove());

  if (closeUrls.length === 0) {
    empty.classList.remove("hidden");
    return;
  }

  empty.classList.add("hidden");

  for (const url of closeUrls) {
    const li = document.createElement("li");
    li.className = "close-url-item";

    const label = document.createElement("span");
    label.className = "item-label";
    label.textContent = url;
    label.title = url;

    const btn = document.createElement("button");
    btn.className = "btn btn-danger";
    btn.textContent = "Remove";
    btn.addEventListener("click", () => handleRemoveCloseUrl(url));

    li.appendChild(label);
    li.appendChild(btn);
    list.appendChild(li);
  }
}

// ── Excluded list rendering ───────────────────────────────────────────────────

function renderExcluded(excludedUrls) {
  const list = document.getElementById("excluded-list");
  const empty = document.getElementById("excluded-empty");

  list.querySelectorAll(".excluded-item").forEach((el) => el.remove());

  if (excludedUrls.length === 0) {
    empty.classList.remove("hidden");
    return;
  }

  empty.classList.add("hidden");

  for (const url of excludedUrls) {
    const li = document.createElement("li");
    li.className = "excluded-item";

    const label = document.createElement("span");
    label.className = "item-label";
    label.textContent = url;
    label.title = url;

    const btn = document.createElement("button");
    btn.className = "btn btn-danger";
    btn.textContent = "Remove";
    btn.addEventListener("click", () => handleRemoveExcluded(url));

    li.appendChild(label);
    li.appendChild(btn);
    list.appendChild(li);
  }
}

// ── Remove scheduled close URL ────────────────────────────────────────────────

async function handleRemoveCloseUrl(url) {
  const settings = await getSettings();
  settings.closeUrls = settings.closeUrls.filter((u) => u !== url);
  await setSettings({ closeUrls: settings.closeUrls });
  renderCloseUrls(settings.closeUrls);
  updateStats(settings.domains, settings.closeUrls, settings.excludedUrls);
  showToast("Page removed from cleanup schedule");
}

// ── Footer stats ──────────────────────────────────────────────────────────────

function updateStats(domains, closeUrls, excludedUrls) {
  document.getElementById("stat-domains").textContent =
    `${domains.length} managed domain${domains.length !== 1 ? "s" : ""}`;
  document.getElementById("stat-scheduled").textContent =
    `${closeUrls.length} scheduled page${closeUrls.length !== 1 ? "s" : ""}`;
  document.getElementById("stat-excluded").textContent =
    `${excludedUrls.length} excluded page${excludedUrls.length !== 1 ? "s" : ""}`;
}

// ── Load all settings into UI ─────────────────────────────────────────────────

async function loadSettings() {
  const settings = await getSettings();
  document.getElementById("cleanup-time").value = settings.cleanupTime;
  document.getElementById("bookmark-enabled").checked = settings.bookmarkEnabled;
  renderDomains(settings.domains);
  renderCloseUrls(settings.closeUrls);
  renderExcluded(settings.excludedUrls);
  updateStats(settings.domains, settings.closeUrls, settings.excludedUrls);
}

// ── Add domain ────────────────────────────────────────────────────────────────

async function handleAddDomain() {
  const input = document.getElementById("domain-input");
  const error = document.getElementById("domain-error");
  const raw = input.value.trim();

  error.textContent = "";
  error.classList.add("hidden");

  if (!raw) return;

  const normalized = normalizeDomain(raw);
  if (!normalized) {
    error.textContent = "That doesn't look like a valid domain.";
    error.classList.remove("hidden");
    return;
  }

  const settings = await getSettings();
  if (settings.domains.includes(normalized)) {
    error.textContent = `"${normalized}" is already in the list.`;
    error.classList.remove("hidden");
    return;
  }

  settings.domains.push(normalized);
  await setSettings({ domains: settings.domains });

  renderDomains(settings.domains);
  updateStats(settings.domains, settings.closeUrls, settings.excludedUrls);
  showToast(`Added "${normalized}"`, "success");

  input.value = "";
  input.focus();
}

// ── Remove domain ─────────────────────────────────────────────────────────────

async function handleRemoveDomain(domain) {
  const settings = await getSettings();
  settings.domains = settings.domains.filter((d) => d !== domain);
  await setSettings({ domains: settings.domains });
  renderDomains(settings.domains);
  updateStats(settings.domains, settings.closeUrls, settings.excludedUrls);
  showToast(`Removed "${domain}"`);
}

// ── Remove excluded URL ───────────────────────────────────────────────────────

async function handleRemoveExcluded(url) {
  const settings = await getSettings();
  settings.excludedUrls = settings.excludedUrls.filter((u) => u !== url);
  await setSettings({ excludedUrls: settings.excludedUrls });
  renderExcluded(settings.excludedUrls);
  updateStats(settings.domains, settings.closeUrls, settings.excludedUrls);
  showToast("Exclusion removed");
}

// ── Save settings ─────────────────────────────────────────────────────────────

async function handleSave() {
  const cleanupTime = document.getElementById("cleanup-time").value;
  const bookmarkEnabled = document.getElementById("bookmark-enabled").checked;

  await setSettings({ cleanupTime, bookmarkEnabled });
  await chrome.runtime.sendMessage({ type: "RESCHEDULE_ALARM" });
  await refreshNextCleanupLabel();
  showToast("Settings saved", "success");
}

// ── Run cleanup now ───────────────────────────────────────────────────────────

async function handleRunNow() {
  const btn = document.getElementById("run-now-btn");
  btn.disabled = true;
  btn.textContent = "Running…";

  try {
    const result = await chrome.runtime.sendMessage({ type: "RUN_CLEANUP" });
    if (result?.error) {
      showToast("Error: " + result.error, "error");
    } else {
      const bookmarkNote = result.bookmarked ? "Bookmarked: Yes" : "Bookmarked: No";
      showToast(`Cleanup complete. Closed: ${result.closed} tab${result.closed !== 1 ? "s" : ""}. ${bookmarkNote}.`, "success");
    }
  } catch (err) {
    showToast("Cleanup failed: " + err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Run Cleanup Now";
  }
}

// ── Storage change listener (sync across open tabs) ───────────────────────────

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "sync") loadSettings();
});

// ── Wire up events ────────────────────────────────────────────────────────────

document.getElementById("add-domain-btn").addEventListener("click", handleAddDomain);

document.getElementById("domain-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleAddDomain();
});

document.getElementById("save-btn").addEventListener("click", handleSave);
document.getElementById("run-now-btn").addEventListener("click", handleRunNow);

// ── Init ──────────────────────────────────────────────────────────────────────

await loadSettings();
await refreshNextCleanupLabel();
