import { randomBytes } from "node:crypto";
import { isXId } from "../extension/post-url.js";
import { createXClient, XApiError } from "./x-api.js";

const flowLifetimeSeconds = 600;
const stateCookie = "heron_oauth";
const sessionCookie = "heron_session";

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function getCookie(headers, name) {
  return (headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function page(status, body, headers = {}) {
  return {
    status,
    headers: {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://x.com; frame-ancestors 'none'; base-uri 'none'",
    },
    body: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heron · X integration test</title>
  <style>
    :root { color-scheme: light dark; }
    body { font: 1rem/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 40rem; padding: 0 1rem; }
    form { margin: 1rem 0; }
    button, input { font: inherit; padding: .35rem .55rem; }
    pre { overflow: auto; padding: 1rem; border: 1px solid; border-radius: .35rem; }
  </style>
</head>
<body>
  <main>
    <h1>Heron · X integration test</h1>
    ${body}
  </main>
</body>
</html>`,
  };
}

function redirect(location, cookies = []) {
  return {
    status: 303,
    headers: { location, "set-cookie": cookies },
    body: "",
  };
}

function message(status, description, cookies = []) {
  return page(
    status,
    `<p>${escapeHtml(description)}</p><p><a href="/">Return to Heron</a></p>`,
    {
      "set-cookie": cookies,
    },
  );
}

function home(postId, session, result = "") {
  const query = postId ? `?postId=${postId}` : "";
  return page(
    200,
    `
    <p>${session ? `Connected to X account <code>${session.accountId}</code>.` : "Connect an X account to compare it with a post's author."}</p>
    <form method="get" action="/">
      <label for="postId">X post ID</label>
      <input id="postId" name="postId" required pattern="[0-9]{1,19}" inputmode="numeric" value="${postId}" />
      <button type="submit">Select post</button>
    </form>
    ${
      session
        ? `
      ${postId ? `<form method="post" action="/inspect${query}"><button type="submit">Run post lookup</button></form>` : ""}
      <form method="post" action="/disconnect${query}"><button type="submit">Disconnect X</button></form>
    `
        : `<form method="post" action="/oauth/start${query}"><button type="submit">Connect X (read only)</button></form>`
    }
    ${result}
  `,
  );
}

export function createSmokeTest({ origin, clientId, clientSecret, fetcher }) {
  const redirectUri = `${origin}/oauth/callback`;
  const host = new URL(origin).host;
  const x = createXClient({ clientId, clientSecret, redirectUri, fetcher });
  const pending = new Map();
  const sessions = new Map();

  return async ({ method, target, headers }) => {
    if (
      headers.host !== host ||
      !target?.startsWith("/") ||
      target.startsWith("//")
    ) {
      return message(400, "Invalid request for the Heron test server.");
    }
    if (method === "POST" && headers.origin !== origin)
      return message(403, "Open the Heron test page first.");
    const url = new URL(target, origin);
    if (url.origin !== origin) return message(400, "Invalid request target.");
    const now = Date.now();
    for (const records of [pending, sessions]) {
      for (const [key, record] of records)
        if (record.expiresAt <= now) records.delete(key);
    }
    const sessionId = getCookie(headers, sessionCookie);
    const session = sessions.get(sessionId);
    const postId = url.searchParams.get("postId") ?? "";
    if (postId && !isXId(postId))
      return message(400, "Enter an X post ID with up to 19 digits.");
    const homeUrl = postId ? `/?postId=${postId}` : "/";

    if (method === "GET" && url.pathname === "/") return home(postId, session);

    if (method === "POST" && url.pathname === "/oauth/start") {
      pending.delete(getCookie(headers, stateCookie));
      const state = randomBytes(32).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      pending.set(state, {
        verifier,
        homeUrl,
        expiresAt: now + flowLifetimeSeconds * 1000,
      });
      return redirect(x.authorizationUrl(state, verifier), [
        cookie(stateCookie, state, flowLifetimeSeconds),
      ]);
    }

    if (method === "GET" && url.pathname === "/oauth/callback") {
      const state = url.searchParams.get("state");
      const flow = pending.get(state);
      if (!flow || getCookie(headers, stateCookie) !== state) {
        return message(
          400,
          "This OAuth request is expired or does not match this browser. Start again.",
        );
      }
      pending.delete(state);
      const clearFlow = cookie(stateCookie, "", 0);
      const code = url.searchParams.get("code");
      if (url.searchParams.has("error") || !code)
        return message(400, "X sign-in was declined or incomplete.", [
          clearFlow,
        ]);
      try {
        const account = await x.authenticate(code, flow.verifier);
        sessions.delete(sessionId);
        const newSessionId = randomBytes(32).toString("base64url");
        sessions.set(newSessionId, account);
        const maxAge = Math.floor((account.expiresAt - Date.now()) / 1000);
        return redirect(flow.homeUrl, [
          clearFlow,
          cookie(sessionCookie, newSessionId, maxAge),
        ]);
      } catch (error) {
        if (!(error instanceof XApiError)) throw error;
        return message(502, `Could not connect to X. ${error.message}`, [
          clearFlow,
        ]);
      }
    }

    if (method === "POST" && url.pathname === "/disconnect") {
      sessions.delete(sessionId);
      return redirect(homeUrl, [cookie(sessionCookie, "", 0)]);
    }

    if (method === "POST" && url.pathname === "/inspect") {
      if (!session)
        return message(401, "Connect your X account to run the test.");
      if (!postId) return message(400, "Select an X post first.");
      try {
        const result = await x.inspectPost(postId, session);
        const heading = result.authorMatches
          ? "Author matches the connected account"
          : "Author does not match the connected account";
        const version = result.exactVersionReturned
          ? "X returned the requested version."
          : "X returned a different version in the same edit history.";
        return home(
          postId,
          session,
          `<h2>${heading}</h2><p>${version}</p><pre>${escapeHtml(JSON.stringify(result, null, 2))}</pre>`,
        );
      } catch (error) {
        if (!(error instanceof XApiError)) throw error;
        if (error.status === 401) sessions.delete(sessionId);
        const status = [401, 403, 404, 429].includes(error.status)
          ? error.status
          : 502;
        return message(
          status,
          `Could not look up the X post. ${error.message}`,
        );
      }
    }

    return message(404, "Page not found.");
  };
}
