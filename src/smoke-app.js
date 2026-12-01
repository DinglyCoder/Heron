import { randomBytes } from "node:crypto";
import { getXPostId, isXId } from "../extension/post-url.js";
import { mockAuthorizePath, mockPosts } from "./mock-x.js";
import { escapeHtml, page } from "./ui.js";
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

function redirect(location, cookies = []) {
  return {
    status: 303,
    headers: { location, "set-cookie": cookies },
    body: "",
  };
}

const yesNo = (value) =>
  value ? '<span class="yes">Yes</span>' : '<span class="no">No</span>';

function resultView(result) {
  const verdict = !result.authorMatches
    ? "bad"
    : result.exactVersionReturned
      ? "ok"
      : "warn";
  const heading = result.authorMatches
    ? "Author matches the connected account"
    : "Author does not match the connected account";
  const summary = result.authorMatches
    ? "The connected X account wrote this post."
    : `This post was written by account <code>${result.authorId}</code>, not the connected account.`;
  const version = result.exactVersionReturned
    ? "X returned the requested version."
    : "X returned a different version in the same edit history.";
  return `
    <section class="card verdict ${verdict}" aria-live="polite">
      <h2>${heading}</h2>
      <p>${summary}</p>
      <p class="version">${version}</p>
    </section>
    <section class="card">
      <dl>
        <dt>Author matches</dt><dd>${yesNo(result.authorMatches)}</dd>
        <dt>Exact version returned</dt><dd>${yesNo(result.exactVersionReturned)}</dd>
        <dt>Connected account</dt><dd><code>${result.signedInAccountId}</code></dd>
        <dt>Post author</dt><dd><code>${result.authorId}</code></dd>
        <dt>Requested post</dt><dd><code>${result.requestedPostId}</code></dd>
        <dt>Returned post</dt><dd><code>${result.returnedPostId}</code></dd>
        <dt>Edit history</dt><dd>${result.versionIds.map((id) => `<code>${id}</code>`).join(" → ")}</dd>
        <dt>Created</dt><dd>${escapeHtml(result.createdAt)}</dd>
        <dt>Text SHA-256</dt><dd><code>${result.textSha256}</code></dd>
      </dl>
      <details>
        <summary>Raw result JSON</summary>
        <pre>${escapeHtml(JSON.stringify(result, null, 2))}</pre>
      </details>
    </section>`;
}

function step(number, done, title, body) {
  return `
    <section class="card step${done ? " done" : ""}">
      <span class="step-number" aria-hidden="true">${done ? "✓" : number}</span>
      <h2>${title}</h2>
      <div class="step-body">${body}</div>
    </section>`;
}

export function createSmokeTest({
  origin,
  clientId,
  clientSecret,
  fetcher,
  mock,
}) {
  const badge = mock ? "Mock X" : "";
  const render = (status, body, headers) =>
    page(status, body, headers, { badge });

  function message(status, description, cookies = []) {
    return render(
      status,
      `<section class="card error" role="alert">
        <h2>Something went wrong</h2>
        <p>${escapeHtml(description)}</p>
        <p><a class="button secondary" href="/">Return to Heron</a></p>
      </section>`,
      { "set-cookie": cookies },
    );
  }

  function home(postId, session, result = "") {
    const query = postId ? `?postId=${postId}` : "";
    const samples = mock
      ? `<ul class="samples" aria-label="Mock posts">${mockPosts
          .map(
            (post) =>
              `<li><a href="/?postId=${post.id}">${escapeHtml(post.label)}</a></li>`,
          )
          .join("")}</ul>`
      : "";
    return render(
      200,
      `
      ${step(
        1,
        Boolean(session),
        "Connect your X account",
        session
          ? `<p>Connected to X account <code>${session.accountId}</code>.</p>
             <form method="post" action="/disconnect${query}"><button type="submit" class="secondary">Disconnect X</button></form>`
          : `<p>Connect an X account to compare it with a post's author. Heron only requests read access.</p>
             <form method="post" action="/oauth/start${query}"><button type="submit">Connect X (read only)</button></form>`,
      )}
      ${step(
        2,
        Boolean(postId),
        "Choose a post",
        `<p>${postId ? `Selected post <code>${postId}</code>.` : "Paste an X post link or ID."}</p>
         <form method="get" action="/" class="row">
           <label for="postId" class="muted">X post ID or link</label>
           <input id="postId" name="postId" required inputmode="url" placeholder="https://x.com/user/status/1234…" value="${postId}" />
           <button type="submit" class="secondary">Select post</button>
         </form>
         ${samples}`,
      )}
      ${step(
        3,
        Boolean(result),
        "Run the lookup",
        `<p>Heron asks X for the post's author and edit history and compares them with your account.</p>
         <form method="post" action="/inspect${query}">
           <button type="submit"${session && postId ? "" : " disabled"}>Run post lookup</button>
         </form>`,
      )}
      ${result}
    `,
    );
  }

  const redirectUri = `${origin}/oauth/callback`;
  const host = new URL(origin).host;
  const x = createXClient({
    clientId,
    clientSecret,
    redirectUri,
    fetcher: mock?.fetcher ?? fetcher,
    authorizeUrl: mock?.authorizeUrl,
  });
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
    const postId = url.searchParams.get("postId")?.trim() ?? "";
    if (method === "GET" && url.pathname === "/" && postId && !isXId(postId)) {
      const linkedId = getXPostId(postId);
      if (linkedId) return redirect(`/?postId=${linkedId}`);
    }
    if (postId && !isXId(postId))
      return message(
        400,
        "Enter an X post link or an X post ID with up to 19 digits.",
      );
    const homeUrl = postId ? `/?postId=${postId}` : "/";

    if (method === "GET" && url.pathname === "/") return home(postId, session);

    if (mock && method === "GET" && url.pathname === mockAuthorizePath)
      return mock.authorize(url);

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
        return home(postId, session, resultView(result));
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
