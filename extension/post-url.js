const xHosts = new Set([
  "x.com",
  "www.x.com",
  "twitter.com",
  "www.twitter.com",
]);

export function isXId(value) {
  return typeof value === "string" && /^[0-9]{1,19}$/.test(value);
}

export function getXPostId(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    !xHosts.has(url.hostname) ||
    url.port ||
    url.username ||
    url.password
  ) {
    return null;
  }
  const match =
    /^\/(?:[a-z0-9_]+|i\/web)\/status\/([0-9]{1,19})(?:\/(?:photo|video)\/[1-4])?\/?$/i.exec(
      url.pathname,
    );
  return match?.[1] ?? null;
}
