// Service worker: alarm scheduling, missed-run detection, message routing.

import { getSettings, setSettings } from "./storage.js";
import { runCleanup, todayString } from "./cleanup.js";
import {
  createContextMenus,
  updateContextMenuForTab,
  handleContextMenuClick,
} from "./contextMenus.js";

const ALARM_NAME = "daily-cleanup";

// ── Alarm scheduling ────────────────────────────────────────────────────────

async function scheduleAlarm() {
  const { cleanupTime } = await getSettings();
  const [hours, minutes] = cleanupTime.split(":").map(Number);

  const now = new Date();
  const next = new Date();
  next.setHours(hours, minutes, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);

  await chrome.alarms.clear(ALARM_NAME);
  chrome.alarms.create(ALARM_NAME, {
    when: next.getTime(),
    periodInMinutes: 24 * 60,
  });
}

async function checkMissedRun() {
  const { lastRunDate } = await getSettings();
  const today = todayString();
  if (lastRunDate !== today) {
    await runCleanup();
  }
}

// ── Initialization ───────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(async () => {
  createContextMenus();
  await scheduleAlarm();
});

chrome.runtime.onStartup.addListener(async () => {
  await scheduleAlarm();
  await checkMissedRun();
});

// ── Alarm handler ────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await runCleanup();
  }
});

// ── Context menu state awareness ─────────────────────────────────────────────

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) await updateContextMenuForTab(tab);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete") {
    await updateContextMenuForTab(tab);
  }
});

chrome.contextMenus.onClicked.addListener(handleContextMenuClick);

// ── Message routing ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "RUN_CLEANUP") {
    runCleanup().then(sendResponse).catch((err) => sendResponse({ error: err.message }));
    return true; // keep port open for async response
  }

  if (message.type === "RESCHEDULE_ALARM") {
    scheduleAlarm().then(() => sendResponse({ ok: true })).catch((err) =>
      sendResponse({ error: err.message })
    );
    return true;
  }

  if (message.type === "GET_NEXT_ALARM") {
    chrome.alarms.get(ALARM_NAME).then((alarm) => {
      sendResponse({ scheduledTime: alarm ? alarm.scheduledTime : null });
    });
    return true;
  }
});
