import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { getXPostId } from "../extension/post-url.js";
import { createSmokeTest } from "../src/smoke-app.js";

const origin = "http://127.0.0.1:3210";
const ownPostId = "1800000000000000001";
const otherPostId = "1800000000000000002";
const editedPostId = "1800000000000000003";
const originalPostId = "1800000000000000004";
const ownerId = "111";
const otherId = "222";
const text = "X API fixture <with markup> 🪶";

function fixture({
  clientSecret,
  postStatus = 200,
  forbiddenPath,
  forbiddenProblem = { detail: "fixture private detail" },
} = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    assert.equal(url.origin, "https://api.x.com");
    calls.push({ url, ...options });
    if (url.pathname === forbiddenPath) {
      return Response.json(forbiddenProblem, { status: 403 });
    }
    if (url.pathname === "/2/oauth2/token") {
      return Response.json({ access_token: "fixture-token", expires_in: 7200 });
    }
    assert.equal(options.headers.authorization, "Bearer fixture-token");
    if (url.pathname === "/2/users/me")
      return Response.json({ data: { id: ownerId } });
    assert.match(url.pathname, /^\/2\/tweets\/\d+$/);
    assert.equal(url.searchParams.get("tweet.fields"), "author_id,created_at");
    if (postStatus === 404)
      return Response.json({ errors: [{ detail: "fixture private detail" }] });
    if (postStatus !== 200)
      return Response.json(
        { detail: "fixture private detail" },
        { status: postStatus },
      );
    const requestedId = url.pathname.split("/").at(-1);
    const data = {
      id: requestedId,
      author_id: requestedId === otherPostId ? otherId : ownerId,
      text,
      created_at: "2026-11-01T14:00:00Z",
      edit_history_tweet_ids: [requestedId],
    };
    if (requestedId === originalPostId) {
      data.id = editedPostId;
      delete data.edit_history_tweet_ids;
      data.edit_history_post_ids = [originalPostId, editedPostId];
    }
    return Response.json({ data });
  };
  const handle = createSmokeTest({
    origin,
    clientId: "fixture-client",
    clientSecret,
    fetcher,
  });
  const request = (method, target, headers = {}) =>
    handle({
      method,
      target,
      headers: {
        host: new URL(origin).host,
        ...(method === "POST" ? { origin } : {}),
        ...headers,
      },
    });
  const begin = async () => {
    const response = await request("POST", `/oauth/start?postId=${ownPostId}`);
    assert.equal(response.status, 303);
    const authorization = new URL(response.headers.location);
    const flowCookie = response.headers["set-cookie"][0].split(";")[0];
    const callback = `/oauth/callback?code=fixture-code&state=${authorization.searchParams.get("state")}`;
    return { authorization, flowCookie, callback };
  };
  const finish = async ({ callback, flowCookie }) => {
    const response = await request("GET", callback, { cookie: flowCookie });
    assert.equal(response.status, 303);
    assert.equal(response.headers.location, `/?postId=${ownPostId}`);
    assert.ok(
      response.headers["set-cookie"].some((value) =>
        /heron_oauth=;.*Max-Age=0/.test(value),
      ),
    );
    return response.headers["set-cookie"]
      .find((value) => value.startsWith("heron_session="))
      .split(";")[0];
  };

  return { request, begin, finish, calls };
}

function resultFrom(response) {
  assert.equal(response.status, 200);
  return JSON.parse(/<pre>([^]*?)<\/pre>/.exec(response.body)[1]);
}

test("the extension forwards only the post ID from supported X permalinks", () => {
  assert.equal(
    getXPostId(`https://x.com/author/status/${ownPostId}?s=20#anchor`),
    ownPostId,
  );
  assert.equal(
    getXPostId(`https://twitter.com/i/web/status/${ownPostId}`),
    ownPostId,
  );
  assert.equal(getXPostId("https://x.com/home"), null);
  assert.equal(
    getXPostId(`https://x.com.evil.example/author/status/${ownPostId}`),
    null,
  );
  assert.equal(getXPostId(`http://x.com/author/status/${ownPostId}`), null);
  assert.equal(getXPostId(`https://x.com/author/status/${ownPostId}0`), null);
  assert.equal(getXPostId(undefined), null);
});

test("read-only OAuth uses S256 PKCE and accepts only the initiating browser's callback once", async () => {
  const { begin, finish, request, calls } = fixture();
  const flow = await begin();
  const { authorization, callback } = flow;
  assert.equal(authorization.origin, "https://x.com");
  assert.equal(authorization.pathname, "/i/oauth2/authorize");
  assert.equal(
    authorization.searchParams.get("scope"),
    "tweet.read users.read",
  );
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  assert.equal(
    authorization.searchParams.get("redirect_uri"),
    `${origin}/oauth/callback`,
  );
  assert.equal((await request("GET", callback)).status, 400);
  assert.equal(calls.length, 0);
  const session = await finish(flow);
  assert.match(session, /^heron_session=/);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body.get("client_id"), "fixture-client");
  assert.equal(calls[0].body.get("code"), "fixture-code");
  const verifier = calls[0].body.get("code_verifier");
  assert.equal(
    authorization.searchParams.get("code_challenge"),
    createHash("sha256").update(verifier).digest("base64url"),
  );
  assert.equal(calls[1].url.pathname, "/2/users/me");
  assert.equal(
    (await request("GET", callback, { cookie: flow.flowCookie })).status,
    400,
  );
  assert.equal(calls.length, 2);
});

test("confidential OAuth sends client credentials only to X's token endpoint", async () => {
  const { begin, finish, calls } = fixture({ clientSecret: "fixture-secret" });
  const flow = await begin();
  assert.ok(!flow.authorization.href.includes("fixture-secret"));
  await finish(flow);
  assert.equal(
    calls[0].headers.authorization,
    `Basic ${Buffer.from("fixture-client:fixture-secret").toString("base64")}`,
  );
  assert.equal(calls[0].body.has("client_id"), false);
});

for (const [path, operation] of [
  ["/2/oauth2/token", "OAuth token exchange (POST /2/oauth2/token)"],
  ["/2/users/me", "account lookup (GET /2/users/me)"],
]) {
  test(`a 403 at ${path} identifies the failing step without exposing X's response`, async () => {
    const { begin, request, calls } = fixture({ forbiddenPath: path });
    const { callback, flowCookie } = await begin();
    const response = await request("GET", callback, { cookie: flowCookie });
    assert.equal(response.status, 502);
    assert.ok(
      response.body.includes(`X returned HTTP 403 during ${operation}.`),
    );
    assert.doesNotMatch(response.body, /fixture private detail|fixture-token/);
    assert.equal(calls.at(-1).url.pathname, path);
  });
}

for (const { problem, code } of [
  {
    problem: {
      type: "https://api.x.com/2/problems/client-forbidden",
      reason: "client-not-enrolled",
      detail: "fixture private detail",
      client_id: "fixture-client",
    },
    code: "client-not-enrolled",
  },
  {
    problem: {
      type: "https://api.x.com/2/problems/not-authorized-for-resource",
      detail: "client IP not allowed: 192.0.2.1",
    },
    code: "client-ip-not-allowed",
  },
]) {
  test(`an account lookup shows the ${code} diagnostic without private details`, async () => {
    const { begin, request } = fixture({
      forbiddenPath: "/2/users/me",
      forbiddenProblem: problem,
    });
    const { callback, flowCookie } = await begin();
    const response = await request("GET", callback, { cookie: flowCookie });
    assert.equal(response.status, 502);
    assert.ok(response.body.includes(`X reported ${code}.`));
    assert.doesNotMatch(
      response.body,
      /fixture private detail|fixture-client|192\.0\.2\.1/,
    );
  });
}

test("an authenticated user can distinguish their post from another account's post", async () => {
  const { begin, finish, request } = fixture();
  const cookie = await finish(await begin());
  const own = await request("POST", `/inspect?postId=${ownPostId}`, { cookie });
  const other = await request("POST", `/inspect?postId=${otherPostId}`, {
    cookie,
  });
  const ownResult = resultFrom(own);
  assert.equal(ownResult.authorMatches, true);
  assert.equal(ownResult.exactVersionReturned, true);
  assert.deepEqual(ownResult.versionIds, [ownPostId]);
  assert.equal(
    ownResult.textSha256,
    createHash("sha256").update(text).digest("hex"),
  );
  assert.equal(resultFrom(other).authorMatches, false);
  assert.equal(resultFrom(other).authorId, otherId);
  assert.doesNotMatch(own.body, /fixture-token|with markup/);
});

test("an edited post's returned version is distinguished from the requested version", async () => {
  const { begin, finish, request } = fixture();
  const cookie = await finish(await begin());
  const result = resultFrom(
    await request("POST", `/inspect?postId=${originalPostId}`, { cookie }),
  );
  assert.equal(result.authorMatches, true);
  assert.equal(result.exactVersionReturned, false);
  assert.equal(result.returnedPostId, editedPostId);
  assert.deepEqual(result.versionIds, [originalPostId, editedPostId]);
});

test("lookups require a session and same-origin user action", async () => {
  const { begin, finish, request, calls } = fixture();
  const target = `/inspect?postId=${ownPostId}`;
  assert.equal((await request("POST", target)).status, 401);
  assert.equal(
    (await request("POST", target, { origin: "https://example.com" })).status,
    403,
  );
  assert.equal(
    (await request("GET", `/?postId=${ownPostId}`, { host: "example.com" }))
      .status,
    400,
  );
  const cookie = await finish(await begin());
  assert.equal(
    (await request("GET", `/?postId=${ownPostId}`, { cookie })).status,
    200,
  );
  assert.equal(
    (await request("POST", "/inspect?postId=bad", { cookie })).status,
    400,
  );
  assert.equal((await request("POST", "/disconnect", { cookie })).status, 303);
  assert.equal((await request("POST", target, { cookie })).status, 401);
  assert.equal(calls.length, 2);
});

for (const postStatus of [401, 403, 404, 429, 500]) {
  test(`lookup failure (${postStatus}) returns a diagnostic without X's raw response`, async () => {
    const { begin, finish, request } = fixture({ postStatus });
    const cookie = await finish(await begin());
    const response = await request("POST", `/inspect?postId=${ownPostId}`, {
      cookie,
    });
    assert.equal(response.status, postStatus === 500 ? 502 : postStatus);
    assert.match(response.body, /Could not look up the X post/);
    assert.doesNotMatch(response.body, /fixture private detail|Author matches/);
  });
}
