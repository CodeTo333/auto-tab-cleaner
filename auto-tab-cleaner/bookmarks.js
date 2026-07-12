// Bookmark management: creates Auto Closed Tabs → YYYY → Month → YYYY-MM-DD hierarchy.

const ROOT_FOLDER = "Auto Closed Tabs";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

async function findOrCreate(parentId, title) {
  const results = await chrome.bookmarks.getChildren(parentId);
  const existing = results.find((b) => b.title === title && !b.url);
  if (existing) return existing.id;
  const created = await chrome.bookmarks.create({ parentId, title });
  return created.id;
}

async function getRootFolderId() {
  const results = await chrome.bookmarks.search({ title: ROOT_FOLDER });
  const existing = results.find((b) => !b.url);
  if (existing) return existing.id;
  const created = await chrome.bookmarks.create({ title: ROOT_FOLDER });
  return created.id;
}

export async function getOrCreateDayFolder(date = new Date()) {
  const year = String(date.getFullYear());
  const month = MONTH_NAMES[date.getMonth()];
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

  const rootId = await getRootFolderId();
  const yearId = await findOrCreate(rootId, year);
  const monthId = await findOrCreate(yearId, month);
  const dayId = await findOrCreate(monthId, day);
  return dayId;
}

export async function bookmarkTab(tab, folderId) {
  await chrome.bookmarks.create({
    parentId: folderId,
    title: tab.title || tab.url,
    url: tab.url,
  });
}
