// Core cleanup logic: scan tabs, match domains + scheduled URLs, bookmark, close.

import { getSettings, normalizeDomain, normalizeUrl } from "./storage.js";
import { getOrCreateDayFolder, bookmarkTab } from "./bookmarks.js";

function tabMatchesDomain(tab, domains) {
  if (!tab.url) return false;
  try {
    const url = new URL(tab.url);
    let host = url.hostname.toLowerCase().replace(/^www\./, "");
    return domains.some((d) => host === d || host.endsWith("." + d));
  } catch {
    return false;
  }
}

function tabIsExcluded(tab, excludedUrls) {
  return excludedUrls.includes(normalizeUrl(tab.url));
}

function tabIsScheduledForClose(tab, closeUrls) {
  return closeUrls.includes(normalizeUrl(tab.url));
}

export async function runCleanup() {
  const settings = await getSettings();
  const { domains, excludedUrls, closeUrls, bookmarkEnabled } = settings;

  if (domains.length === 0 && closeUrls.length === 0) {
    return { closed: 0, bookmarked: false };
  }

  const tabs = await chrome.tabs.query({});
  const targets = tabs.filter((t) => {
    // Domain-level match, unless specifically excluded
    const byDomain = tabMatchesDomain(t, domains) && !tabIsExcluded(t, excludedUrls);
    // Explicitly scheduled URL — exclusion list doesn't block this
    const byUrl = tabIsScheduledForClose(t, closeUrls);
    return byDomain || byUrl;
  });

  if (targets.length === 0) {
    return { closed: 0, bookmarked: bookmarkEnabled };
  }

  let dayFolderId = null;
  if (bookmarkEnabled) {
    dayFolderId = await getOrCreateDayFolder(new Date());
    for (const tab of targets) {
      await bookmarkTab(tab, dayFolderId);
    }
  }

  await chrome.tabs.remove(targets.map((t) => t.id));

  // Remove any closeUrls that were just closed — they're one-shot entries.
  const closedNormalized = new Set(targets.map((t) => normalizeUrl(t.url)));
  const remainingCloseUrls = closeUrls.filter((u) => !closedNormalized.has(u));

  const today = todayString();
  await chrome.storage.sync.set({ lastRunDate: today, closeUrls: remainingCloseUrls });

  return { closed: targets.length, bookmarked: bookmarkEnabled };
}

export function todayString() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
