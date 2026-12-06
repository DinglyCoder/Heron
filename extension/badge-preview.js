// Chrome serializes this function when injecting it into an X tab.
export function installBadgePreview(hosts, postPath, demoPostId) {
  if (
    !demoPostId &&
    (location.protocol !== "https:" ||
      !hosts.includes(location.hostname) ||
      location.port)
  )
    return 0;
  if (globalThis.heronScanBadges) return globalThis.heronScanBadges();

  const postSelector = 'article[data-testid="tweet"]';
  const badgeSelector = "[data-heron-preview]";
  const permalinkPattern = new RegExp(postPath, "i");

  function postIdFromUrl(href) {
    let url;
    try {
      url = new URL(href, location.href);
    } catch {
      return null;
    }
    if (
      url.protocol !== "https:" ||
      !hosts.includes(url.hostname) ||
      url.port ||
      url.username ||
      url.password
    )
      return null;
    return permalinkPattern.exec(url.pathname)?.[1] ?? null;
  }

  function getPostLink(card, currentId) {
    const headerTime = card.querySelector(
      '[data-testid="User-Name"] a[href] time',
    );
    const headerLink = headerTime?.closest("a[href]");
    if (headerLink?.closest(postSelector) === card) {
      const id = postIdFromUrl(headerLink.href);
      if (id) return { link: headerLink, id };
    }

    // The timestamp can sit below the body on a single-post page.
    if (!currentId) return null;
    for (const time of card.querySelectorAll("a[href] time")) {
      const link = time.closest("a[href]");
      if (
        link.closest(postSelector) === card &&
        postIdFromUrl(link.href) === currentId
      ) {
        return { link, id: currentId };
      }
    }
    return null;
  }

  function scan() {
    let count = 0;
    const currentId = postIdFromUrl(location.href);
    for (const card of document.querySelectorAll(postSelector)) {
      if (card.parentElement?.closest(postSelector)) continue;
      const post = getPostLink(card, currentId);
      const existing = Array.from(card.querySelectorAll(badgeSelector)).find(
        (badge) => badge.closest(postSelector) === card,
      );
      if (!post || (demoPostId && post.id !== demoPostId)) {
        existing?.remove();
        continue;
      }
      count++;
      if (
        existing?.dataset.heronPreview === post.id &&
        existing.previousElementSibling === post.link
      )
        continue;
      existing?.remove();

      const badge = document.createElement("span");
      badge.dataset.heronPreview = post.id;
      badge.textContent = demoPostId ? "Heron demo proof" : "Heron preview";
      badge.title = "Heron badge placement demo";
      badge.style.cssText =
        "display:inline-flex;align-items:center;gap:.35em;margin-inline-start:.4rem;padding:.1em .6em .1em .3em;border-radius:999px;background:linear-gradient(180deg,#2d1827,#7c2d32);color:#f6eeec;font:600 .75rem/1.4 system-ui,sans-serif;text-decoration:none;white-space:nowrap;vertical-align:middle;box-shadow:0 1px 3px rgba(45,24,39,.35)";
      const mark = document.createElement("span");
      mark.style.cssText =
        "width:.6em;height:.6em;border-radius:50%;background:#c57b71;box-shadow:0 0 0 2px rgba(246,238,236,.25)";
      badge.prepend(mark);
      post.link.after(badge);
    }
    return count;
  }

  let frame;
  const observer = new MutationObserver(() => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      scan();
    });
  });
  const count = scan();
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href"],
  });
  globalThis.heronScanBadges = scan;
  return count;
}
