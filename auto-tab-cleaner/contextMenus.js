// Context menu: grouped under "Auto Tab Cleaner" parent, all items state-aware.

import {
  getSettings,
  isUrlExcluded,
  addExcludedUrl,
  removeExcludedUrl,
  addDomain,
  removeDomain,
  normalizeDomain,
  isUrlScheduledForClose,
  addCloseUrl,
  removeCloseUrl,
} from "./storage.js";

const PARENT_ID  = "atc-parent";
const EXCLUDE_ID = "atc-exclude-toggle";
const DOMAIN_ID  = "atc-domain-toggle";
const CLOSE_ID   = "atc-close-toggle";

export function createContextMenus() {
  chrome.contextMenus.create({
    id: PARENT_ID,
    title: "Auto Tab Cleaner",
    contexts: ["page"],
  });

  chrome.contextMenus.create({
    id: EXCLUDE_ID,
    parentId: PARENT_ID,
    title: "Exclude This Page",
    contexts: ["page"],
  });

  chrome.contextMenus.create({
    id: DOMAIN_ID,
    parentId: PARENT_ID,
    title: "Add Site to Auto-Close List",
    contexts: ["page"],
  });

  chrome.contextMenus.create({
    id: CLOSE_ID,
    parentId: PARENT_ID,
    title: "Schedule This Tab for Cleanup",
    contexts: ["page"],
  });
}

// Called on tab activation and tab URL updates to keep all labels accurate.
export async function updateContextMenuForTab(tab) {
  const isHttp = tab?.url?.startsWith("http");

  chrome.contextMenus.update(PARENT_ID, { visible: !!isHttp });

  if (!isHttp) return;

  const [excluded, scheduledForClose, settings] = await Promise.all([
    isUrlExcluded(tab.url),
    isUrlScheduledForClose(tab.url),
    getSettings(),
  ]);

  const domain = normalizeDomain(tab.url);
  const inDomainList = domain ? settings.domains.includes(domain) : false;

  chrome.contextMenus.update(EXCLUDE_ID, {
    title: excluded ? "Remove Exclusion for This Page" : "Exclude This Page",
  });

  chrome.contextMenus.update(DOMAIN_ID, {
    title: inDomainList
      ? `Remove "${domain}" from Auto-Close List`
      : `Add "${domain}" to Auto-Close List`,
    enabled: !!domain,
  });

  chrome.contextMenus.update(CLOSE_ID, {
    title: scheduledForClose
      ? "Remove This Tab from Cleanup"
      : "Schedule This Tab for Cleanup",
  });
}

export async function handleContextMenuClick(info, tab) {
  if (!tab?.url) return;

  switch (info.menuItemId) {
    case EXCLUDE_ID: {
      const excluded = await isUrlExcluded(tab.url);
      if (excluded) await removeExcludedUrl(tab.url);
      else await addExcludedUrl(tab.url);
      break;
    }

    case DOMAIN_ID: {
      const domain = normalizeDomain(tab.url);
      if (!domain) return;
      const { domains } = await getSettings();
      if (domains.includes(domain)) await removeDomain(domain);
      else await addDomain(domain);
      break;
    }

    case CLOSE_ID: {
      const scheduled = await isUrlScheduledForClose(tab.url);
      if (scheduled) await removeCloseUrl(tab.url);
      else await addCloseUrl(tab.url);
      break;
    }

    default:
      return;
  }

  await updateContextMenuForTab(tab);
}
