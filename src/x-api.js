import { createHash } from "node:crypto";
import { isXId } from "../extension/post-url.js";

const apiOrigin = "https://api.x.com";

export class XApiError extends Error {
  constructor(status) {
    super(
      status
        ? `X returned HTTP ${status}.`
        : "X returned an invalid response or could not be reached.",
    );
    this.status = status;
  }
}

export function createXClient({
  clientId,
  clientSecret,
  redirectUri,
  fetcher = fetch,
  authorizeUrl = "https://x.com/i/oauth2/authorize",
}) {
  async function request(path, options) {
    const response = await fetcher(new URL(path, apiOrigin), {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new XApiError();
    });
    if (!response.ok) throw new XApiError(response.status);
    return response.json().catch(() => {
      throw new XApiError();
    });
  }

  function authorizationUrl(state, verifier) {
    const url = new URL(authorizeUrl);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "tweet.read users.read",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    return url.href;
  }

  async function authenticate(code, verifier) {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    if (clientSecret) {
      headers.authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
    } else {
      body.set("client_id", clientId);
    }

    const token = await request("/2/oauth2/token", {
      method: "POST",
      headers,
      body,
    });
    if (
      typeof token?.access_token !== "string" ||
      !token.access_token ||
      !Number.isFinite(token.expires_in) ||
      token.expires_in <= 0
    ) {
      throw new XApiError();
    }
    const expiresAt = Date.now() + Math.min(token.expires_in, 7200) * 1000;
    const account = await request("/2/users/me", {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    if (!isXId(account?.data?.id))
      throw new XApiError(account?.errors?.length ? 404 : undefined);
    return {
      accountId: account.data.id,
      accessToken: token.access_token,
      expiresAt,
    };
  }

  async function inspectPost(postId, { accountId, accessToken }) {
    if (!isXId(postId)) throw new TypeError("Invalid X post ID.");
    const fields = new URLSearchParams({
      "tweet.fields": "author_id,created_at",
    });
    const response = await request(`/2/tweets/${postId}?${fields}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const post = response?.data;
    if (!post && response?.errors?.length) throw new XApiError(404);
    const versions =
      post?.edit_history_tweet_ids ?? post?.edit_history_post_ids;
    if (
      !isXId(post?.id) ||
      !isXId(post.author_id) ||
      typeof post.text !== "string" ||
      typeof post.created_at !== "string" ||
      !Number.isFinite(Date.parse(post.created_at)) ||
      !Array.isArray(versions) ||
      !versions.every(isXId) ||
      !versions.includes(post.id) ||
      !versions.includes(postId)
    ) {
      throw new XApiError();
    }
    return {
      requestedPostId: postId,
      returnedPostId: post.id,
      versionIds: versions,
      signedInAccountId: accountId,
      authorId: post.author_id,
      authorMatches: post.author_id === accountId,
      exactVersionReturned: post.id === postId,
      createdAt: post.created_at,
      textSha256: createHash("sha256").update(post.text).digest("hex"),
    };
  }

  return { authorizationUrl, authenticate, inspectPost };
}
