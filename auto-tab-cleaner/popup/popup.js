import { getSettings } from "../storage.js";

async function init() {
  const settings = await getSettings();
  document.getElementById("domain-count").textContent = settings.domains.length;

  const alarmResp = await chrome.runtime.sendMessage({ type: "GET_NEXT_ALARM" });
  const nextEl = document.getElementById("next-time");
  if (alarmResp?.scheduledTime) {
    const d = new Date(alarmResp.scheduledTime);
    nextEl.textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } else {
    nextEl.textContent = "—";
  }
}

function showStatus(message, type) {
  const el = document.getElementById("status-msg");
  el.textContent = message;
  el.className = "status-msg " + type;
  el.classList.remove("hidden");
}

document.getElementById("run-now-btn").addEventListener("click", async () => {
  const btn = document.getElementById("run-now-btn");
  btn.disabled = true;
  btn.textContent = "Running…";

  try {
    const result = await chrome.runtime.sendMessage({ type: "RUN_CLEANUP" });
    if (result?.error) {
      showStatus("Error: " + result.error, "error");
    } else {
      const bookmarkNote = result.bookmarked ? " Bookmarked: Yes." : " Bookmarked: No.";
      showStatus(
        `Done. Closed ${result.closed} tab${result.closed !== 1 ? "s" : ""}.${bookmarkNote}`,
        "success"
      );
    }
  } catch (err) {
    showStatus("Failed: " + err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Run Cleanup Now";
  }
});

document.getElementById("options-btn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

await init();
