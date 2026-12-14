export const TAG_STATE_KEY = "heronPersonalTags";

export const SEEDED_ACCOUNTS = Object.freeze([
  { id: "demo-parody-01", handle: "parody_pelican", name: "The Parody Pelican", suggestedTag: "Parody" },
  { id: "demo-sports-01", handle: "sideline_wren", name: "Sideline Wren", suggestedTag: "Sports" },
  { id: "demo-finance-01", handle: "market_tern", name: "Market Tern", suggestedTag: "Finance" },
]);

const seedTags = [
  { id: "tag-parody", name: "Parody", color: "#a94f8e" },
  { id: "tag-sports", name: "Sports", color: "#2774a6" },
  { id: "tag-finance", name: "Finance", color: "#27755d" },
];

function cleanHandle(value) {
  const handle = String(value ?? "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(handle) ? handle : null;
}

function cleanAccount(account) {
  const id = typeof account?.id === "string" && account.id.trim()
    ? account.id.trim().slice(0, 128)
    : null;
  const handle = cleanHandle(account?.handle);
  if (!id && !handle) throw new TypeError("An account ID or handle is required.");
  return {
    id,
    handle,
    name: typeof account?.name === "string" && account.name.trim()
      ? account.name.trim().slice(0, 80)
      : handle ? `@${handle}` : "Account",
  };
}

export function accountKey(account) {
  const clean = cleanAccount(account);
  return clean.id ? `id:${clean.id}` : `handle:${clean.handle}`;
}

export function initialTagState() {
  const accounts = {};
  const assignments = {};
  for (const account of SEEDED_ACCOUNTS) {
    const key = accountKey(account);
    accounts[key] = { id: account.id, handle: account.handle, name: account.name };
    assignments[key] = [`tag-${account.suggestedTag.toLowerCase()}`];
  }
  return {
    version: 1,
    tags: Object.fromEntries(seedTags.map((tag) => [tag.id, { ...tag }])),
    accounts,
    assignments,
  };
}

function validColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function normalizeTagState(value) {
  const empty = { version: 1, tags: {}, accounts: {}, assignments: {} };
  if (!value || value.version !== 1) return initialTagState();
  for (const [id, candidate] of Object.entries(value.tags ?? {})) {
    const name = typeof candidate?.name === "string" && candidate.name.trim();
    if (/^[A-Za-z0-9_-]{1,80}$/.test(id) && name && name.length <= 24 && validColor(candidate.color))
      empty.tags[id] = { id, name, color: candidate.color.toLowerCase() };
  }
  for (const [key, candidate] of Object.entries(value.accounts ?? {})) {
    try {
      const account = cleanAccount(candidate);
      if (accountKey(account) === key) empty.accounts[key] = account;
    } catch {
      // Ignore malformed extension-storage entries.
    }
  }
  for (const [key, tagIds] of Object.entries(value.assignments ?? {})) {
    if (!empty.accounts[key] || !Array.isArray(tagIds)) continue;
    empty.assignments[key] = Array.from(new Set(tagIds.filter((tagId) => empty.tags[tagId])));
  }
  return empty;
}

function copyState(state) {
  return normalizeTagState(structuredClone(state));
}

function validateTag(name, color) {
  const cleanName = String(name ?? "").trim();
  if (!cleanName || cleanName.length > 24 || /[\r\n]/.test(cleanName))
    throw new TypeError("Tag names must be between 1 and 24 characters.");
  if (!validColor(color)) throw new TypeError("Choose a valid tag color.");
  return { name: cleanName, color: color.toLowerCase() };
}

export function createTag(state, name, color, makeId = () => crypto.randomUUID()) {
  const next = copyState(state);
  const tag = validateTag(name, color);
  let id;
  do id = `tag-${makeId().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)}`;
  while (!/^tag-[A-Za-z0-9_-]+$/.test(id) || next.tags[id]);
  next.tags[id] = { id, ...tag };
  return { state: next, tag: next.tags[id] };
}

export function updateTag(state, tagId, name, color) {
  const next = copyState(state);
  if (!next.tags[tagId]) throw new TypeError("That tag no longer exists.");
  next.tags[tagId] = { id: tagId, ...validateTag(name, color) };
  return next;
}

export function deleteTag(state, tagId) {
  const next = copyState(state);
  delete next.tags[tagId];
  for (const [key, tagIds] of Object.entries(next.assignments)) {
    next.assignments[key] = tagIds.filter((id) => id !== tagId);
    if (!next.assignments[key].length) {
      delete next.assignments[key];
      delete next.accounts[key];
    }
  }
  return next;
}

export function assignTags(state, accountValue, tagIds, { confirmHandle = false } = {}) {
  const next = copyState(state);
  const account = cleanAccount(accountValue);
  if (!account.id && !confirmHandle)
    throw new TypeError("Confirm this handle before assigning personal tags.");
  const selected = Array.from(new Set(tagIds)).filter((id) => next.tags[id]);
  const key = accountKey(account);
  const handleKey = account.handle && `handle:${account.handle}`;
  if (account.id && handleKey !== key && next.accounts[handleKey]) {
    next.assignments[key] = selected;
    delete next.assignments[handleKey];
    delete next.accounts[handleKey];
  } else next.assignments[key] = selected;
  if (selected.length) next.accounts[key] = account;
  else {
    delete next.assignments[key];
    delete next.accounts[key];
  }
  return next;
}

export function removeTagFromAccount(state, accountValue, tagId) {
  const account = cleanAccount(accountValue);
  const key = accountKey(account);
  return assignTags(state, account, (state.assignments?.[key] ?? []).filter((id) => id !== tagId), { confirmHandle: true });
}

export function tagsForAccount(stateValue, accountValue) {
  const state = normalizeTagState(stateValue);
  const account = cleanAccount(accountValue);
  const stableKey = account.id && `id:${account.id}`;
  const handleKey = account.handle && `handle:${account.handle}`;
  const key = (stableKey && state.assignments[stableKey] && stableKey) || handleKey;
  return (state.assignments[key] ?? []).map((id) => state.tags[id]).filter(Boolean);
}

export async function loadTagState(storage = chrome.storage.local) {
  const stored = await storage.get(TAG_STATE_KEY);
  const state = normalizeTagState(stored[TAG_STATE_KEY]);
  if (!stored[TAG_STATE_KEY]) await storage.set({ [TAG_STATE_KEY]: state });
  return state;
}

export async function saveTagState(state, storage = chrome.storage.local) {
  const clean = normalizeTagState(state);
  await storage.set({ [TAG_STATE_KEY]: clean });
  return clean;
}

export async function updateTagState(change, storage = chrome.storage.local) {
  const state = await loadTagState(storage);
  return saveTagState(await change(state), storage);
}
