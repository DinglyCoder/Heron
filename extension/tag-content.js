import { loadTagState, TAG_STATE_KEY, tagsForAccount } from "./tag-store.js";

const badgeSelector = "[data-heron-personal-tag]";
const styleId = "heron-personal-tag-styles";
const cardSelector = 'article[data-testid="tweet"], [data-heron-account-card]';

function handleFromHref(value) {
  try {
    const url = new URL(value, location.href);
    return /^\/([A-Za-z0-9_]{1,15})(?:\/|$)/.exec(url.pathname)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

function accountFrom(root) {
  if (!root) return null;
  const metadata = root.closest?.("[data-heron-account-id], [data-heron-handle]") ?? root;
  const id = metadata.dataset?.heronAccountId || metadata.dataset?.userId || root.querySelector?.("[data-user-id]")?.dataset.userId || null;
  let handle = metadata.dataset?.heronHandle?.replace(/^@/, "").toLowerCase() ?? null;
  if (!handle) {
    for (const anchor of root.querySelectorAll?.("a[href]") ?? []) {
      const candidate = handleFromHref(anchor.href);
      if (candidate && !["home", "explore", "notifications", "messages", "i"].includes(candidate)) {
        handle = candidate;
        break;
      }
    }
  }
  if (!id && !handle) return null;
  const header = root.matches?.('[data-testid="User-Name"], [data-testid="UserName"]')
    ? root
    : root.querySelector?.('[data-testid="User-Name"], [data-testid="UserName"]') ?? root;
  const name = metadata.dataset?.heronName || header.querySelector?.("strong")?.textContent?.trim() || Array.from(header.querySelectorAll?.("span") ?? [], (span) => span.textContent?.trim()).find((text) => text && !text.startsWith("@")) || (handle ? `@${handle}` : "Account");
  return { id, handle, name };
}

function nameTarget(root) {
  const header = root.matches?.('[data-testid="User-Name"], [data-testid="UserName"]')
    ? root
    : root.querySelector?.('[data-testid="User-Name"], [data-testid="UserName"]') ?? root;
  return header.querySelector?.("strong") || header.querySelector?.("span") || null;
}

function installStyles() {
  if (document.getElementById(styleId)) return;
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = `
    .heron-personal-tags { display:inline-flex;align-items:center;flex-wrap:wrap;gap:.25rem;margin-inline-start:.35rem;vertical-align:middle }
    .heron-personal-tag { display:inline-flex;align-items:center;padding:.05rem .45rem;border:1px solid var(--heron-personal-tag-color);border-radius:.35rem;background:color-mix(in srgb,var(--heron-personal-tag-color) 12%,transparent);color:var(--heron-personal-tag-color);font:700 .68rem/1.45 system-ui,sans-serif;letter-spacing:.025em;white-space:nowrap }
  `;
  (document.head || document.documentElement).append(style);
}

function roots() {
  const candidates = [...document.querySelectorAll(cardSelector)];
  for (const profile of document.querySelectorAll('[data-testid="UserName"]'))
    if (!profile.closest(cardSelector)) candidates.push(profile);
  return candidates.filter((root) => !root.parentElement?.closest(cardSelector));
}

function render(state) {
  for (const badge of document.querySelectorAll(badgeSelector)) badge.remove();
  for (const root of roots()) {
    const account = accountFrom(root);
    const target = nameTarget(root);
    if (!account || !target) continue;
    const tags = tagsForAccount(state, account);
    if (!tags.length) continue;
    const group = document.createElement("span");
    group.className = "heron-personal-tags";
    group.dataset.heronPersonalTag = "group";
    group.setAttribute("aria-label", "Your personal account tags");
    for (const tag of tags) {
      const badge = document.createElement("span");
      badge.className = "heron-personal-tag";
      badge.dataset.heronPersonalTag = tag.id;
      badge.style.setProperty("--heron-personal-tag-color", tag.color);
      badge.textContent = tag.name;
      badge.title = `Your private “${tag.name}” account tag`;
      group.append(badge);
    }
    target.after(group);
  }
}

function accountForCurrentPage() {
  const handle = handleFromHref(location.href);
  if (handle) {
    const matching = roots().map(accountFrom).find((account) => account?.handle === handle);
    if (matching) return matching;
    if (!["home", "explore", "notifications", "messages", "i"].includes(handle))
      return { id: null, handle, name: `@${handle}` };
  }
  return roots().map(accountFrom).find(Boolean) ?? null;
}

export function installTagBadges({ storage = chrome.storage.local } = {}) {
  if (globalThis.heronPersonalTagsInstalled) return;
  globalThis.heronPersonalTagsInstalled = true;
  installStyles();
  let state;
  let queued = false;
  const refresh = async () => {
    state = await loadTagState(storage);
    render(state);
  };
  const schedule = (mutations) => {
    if (
      mutations?.length &&
      mutations.every((mutation) => {
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        return (
          mutation.type === "childList" &&
          nodes.length > 0 &&
          nodes.every(
            (node) =>
              node.nodeType === Node.ELEMENT_NODE &&
              (node.matches?.(badgeSelector) ||
                node.querySelector?.(badgeSelector)),
          )
        );
      })
    )
      return;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (state) render(state);
    });
  };
  void refresh();
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href", "data-user-id", "data-heron-account-id", "data-heron-handle"],
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[TAG_STATE_KEY]) void refresh();
  });
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.kind === "heron:tag:current") reply(accountForCurrentPage());
    if (message?.kind === "heron:tag:refresh") {
      refresh().then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }
  });
}

if (typeof chrome !== "undefined" && chrome.storage?.local) installTagBadges();
