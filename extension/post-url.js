export const xHosts = ["x.com", "www.x.com", "twitter.com", "www.twitter.com"];
export const xPostPath = /^\/(?:[a-z0-9_]+|i\/web)\/status\/([0-9]{1,19})\/?$/i;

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
    !xHosts.includes(url.hostname) ||
    url.port ||
    url.username ||
    url.password
  ) {
    return null;
  }
  const match = xPostPath.exec(url.pathname);
  return match?.[1] ?? null;
}
