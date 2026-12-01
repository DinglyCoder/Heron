import { createHash } from "node:crypto";
import { isXId } from "../extension/post-url.js";

const apiOrigin = "https://api.x.com";
const tokenExchange = "OAuth token exchange (POST /2/oauth2/token)";
const accountLookup = "account lookup (GET /2/users/me)";
const postLookup = "post lookup (GET /2/tweets/:id)";

async function getForbiddenCode(response) {
  const problem = await response.json().catch(() => null);
  if (typeof problem?.type !== "string") return undefined;
  const match =
    /^https:\/\/api\.(?:x|twitter)\.com\/2\/problems\/([a-z][a-z-]{0,63})$/.exec(
      problem.type,
    );
  const type = match?.[1];
  if (type === "client-forbidden" && problem.reason === "client-not-enrolled") {
    return "client-not-enrolled";
  }
  if (
    type === "not-authorized-for-resource" &&
    typeof problem.detail === "string" &&
    /^client IP not allowed(?::|$)/i.test(problem.detail)
  ) {
    return "client-ip-not-allowed";
  }
  return type;
}

export class XApiError extends Error {
  constructor(operation, status, code) {
    const message = status
      ? `X returned HTTP ${status} during ${operation}.`
      : `X could not be reached or returned an invalid response during ${operation}.`;
    super(code ? `${message} X reported ${code}.` : message);
    this.status = status;
  }
}

export function createXClient({
  clientId,
  clientSecret,
  redirectUri,
  fetcher = fetch,
}) {
  async function request(operation, path, options) {
    const response = await fetcher(new URL(path, apiOrigin), {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new XApiError(operation);
    });
    if (!response.ok) {
      const code =
        response.status === 403 ? await getForbiddenCode(response) : undefined;
      throw new XApiError(operation, response.status, code);
    }
    return response.json().catch(() => {
      throw new XApiError(operation);
    });
  }

  function authorizationUrl(state, verifier) {
    const url = new URL("https://x.com/i/oauth2/authorize");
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

    const token = await request(tokenExchange, "/2/oauth2/token", {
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
      throw new XApiError(tokenExchange);
    }
    const expiresAt = Date.now() + Math.min(token.expires_in, 7200) * 1000;
    const account = await request(accountLookup, "/2/users/me", {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    if (!isXId(account?.data?.id))
      throw new XApiError(
        accountLookup,
        account?.errors?.length ? 404 : undefined,
      );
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
    const response = await request(
      postLookup,
      `/2/tweets/${postId}?${fields}`,
      {
        headers: { authorization: `Bearer ${accessToken}` },
      },
    );
    const post = response?.data;
    if (!post && response?.errors?.length) throw new XApiError(postLookup, 404);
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
      throw new XApiError(postLookup);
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
