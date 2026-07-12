// Storage abstraction with defaults — always returns fully-populated objects.

const DEFAULTS = {
  cleanupTime: "23:30",
  domains: [],
  excludedUrls: [],
  closeUrls: [],
  bookmarkEnabled: true,
  lastRunDate: null,
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(partial) {
  await chrome.storage.sync.set(partial);
}

export async function addDomain(domain) {
  const settings = await getSettings();
  const normalized = normalizeDomain(domain);
  if (!normalized) throw new Error("Invalid domain");
  if (settings.domains.includes(normalized)) throw new Error("Domain already exists");
  settings.domains.push(normalized);
  await setSettings({ domains: settings.domains });
  return normalized;
}

export async function removeDomain(domain) {
  const settings = await getSettings();
  const normalized = normalizeDomain(domain);
  settings.domains = settings.domains.filter((d) => d !== normalized);
  await setSettings({ domains: settings.domains });
}

export async function addExcludedUrl(url) {
  const settings = await getSettings();
  const normalized = normalizeUrl(url);
  if (!settings.excludedUrls.includes(normalized)) {
    settings.excludedUrls.push(normalized);
    await setSettings({ excludedUrls: settings.excludedUrls });
  }
}

export async function removeExcludedUrl(url) {
  const settings = await getSettings();
  const normalized = normalizeUrl(url);
  settings.excludedUrls = settings.excludedUrls.filter((u) => u !== normalized);
  await setSettings({ excludedUrls: settings.excludedUrls });
}

export async function isUrlExcluded(url) {
  const settings = await getSettings();
  const normalized = normalizeUrl(url);
  return settings.excludedUrls.includes(normalized);
}

export async function addCloseUrl(url) {
  const settings = await getSettings();
  const normalized = normalizeUrl(url);
  if (!settings.closeUrls.includes(normalized)) {
    settings.closeUrls.push(normalized);
    await setSettings({ closeUrls: settings.closeUrls });
  }
}

export async function removeCloseUrl(url) {
  const settings = await getSettings();
  const normalized = normalizeUrl(url);
  settings.closeUrls = settings.closeUrls.filter((u) => u !== normalized);
  await setSettings({ closeUrls: settings.closeUrls });
}

export async function isUrlScheduledForClose(url) {
  const settings = await getSettings();
  const normalized = normalizeUrl(url);
  return settings.closeUrls.includes(normalized);
}

// Strip protocol, www, trailing slash, and common tracking params.
export function normalizeDomain(input) {
  if (!input || typeof input !== "string") return null;
  try {
    let s = input.trim();
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    const url = new URL(s);
    let host = url.hostname.toLowerCase();
    host = host.replace(/^www\./, "");
    if (!host.includes(".")) return null;
    return host;
  } catch {
    return null;
  }
}

const TRACKING_PARAMS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "fbclid", "gclid", "msclkid", "mc_cid", "mc_eid",
]);

export function normalizeUrl(input) {
  if (!input || typeof input !== "string") return input;
  try {
    const url = new URL(input);
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key)) url.searchParams.delete(key);
    }
    let result = url.origin + url.pathname.replace(/\/$/, "");
    const qs = url.searchParams.toString();
    if (qs) result += "?" + qs;
    return result;
  } catch {
    return input;
  }
}
