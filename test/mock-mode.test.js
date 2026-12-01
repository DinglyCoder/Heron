import assert from "node:assert/strict";
import test from "node:test";
import { createMockX, mockPosts } from "../src/mock-x.js";
import { createSmokeTest } from "../src/smoke-app.js";

const origin = "http://127.0.0.1:3210";
const [ownPost, otherPost, editedPost, currentPost] = mockPosts;

function mockApp() {
  const handle = createSmokeTest({
    origin,
    clientId: "heron-mock-client",
    mock: createMockX({ origin }),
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
  const signIn = async (account) => {
    const start = await request("POST", `/oauth/start?postId=${ownPost.id}`);
    const authorize = new URL(start.headers.location);
    assert.equal(authorize.origin, origin);
    assert.equal(authorize.pathname, "/mock-x/authorize");
    const flowCookie = start.headers["set-cookie"][0].split(";")[0];
    const consent = await request("GET", authorize.pathname + authorize.search);
    assert.equal(consent.status, 200);
    assert.match(consent.body, /Sign in as @heron_owner/);
    const state = authorize.searchParams.get("state");
    const params = account ? `code=mock-${account}` : "error=access_denied";
    const callback = await request(
      "GET",
      `/oauth/callback?state=${state}&${params}`,
      { cookie: flowCookie },
    );
    return {
      callback,
      cookie: callback.headers["set-cookie"]
        ?.find((value) => value.startsWith("heron_session="))
        ?.split(";")[0],
    };
  };
  return { request, signIn };
}

const lookup = async (request, cookie, postId) =>
  request("POST", `/inspect?postId=${postId}`, { cookie });

test("mock mode runs the full sign-in and lookup flow without network", async () => {
  const { request, signIn } = mockApp();
  const { callback, cookie } = await signIn("owner");
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.location, `/?postId=${ownPost.id}`);
  const home = await request("GET", `/?postId=${ownPost.id}`, { cookie });
  assert.match(home.body, /Connected to X account <code>111<\/code>/);
  assert.match(home.body, /Mock X/);

  const own = await lookup(request, cookie, ownPost.id);
  assert.match(own.body, /verdict ok/);
  assert.match(own.body, /Author matches the connected account/);

  const other = await lookup(request, cookie, otherPost.id);
  assert.match(other.body, /verdict bad/);
  assert.match(other.body, /Author does not match the connected account/);

  const edited = await lookup(request, cookie, editedPost.id);
  assert.match(edited.body, /verdict warn/);
  assert.match(edited.body, /X returned a different version/);

  const current = await lookup(request, cookie, currentPost.id);
  assert.match(current.body, /verdict ok/);
  assert.match(
    current.body,
    new RegExp(
      `<code>${editedPost.id}</code> → <code>${currentPost.id}</code>`,
    ),
  );

  const missing = await lookup(request, cookie, "1");
  assert.equal(missing.status, 404);
});

test("signing in as the other mock account flips the author match", async () => {
  const { request, signIn } = mockApp();
  const { cookie } = await signIn("other");
  assert.match(
    (await lookup(request, cookie, ownPost.id)).body,
    /Author does not match/,
  );
  assert.match(
    (await lookup(request, cookie, otherPost.id)).body,
    /Author matches/,
  );
});

test("cancelling mock sign-in leaves the user disconnected", async () => {
  const { signIn } = mockApp();
  const { callback, cookie } = await signIn(null);
  assert.equal(callback.status, 400);
  assert.match(callback.body, /declined or incomplete/);
  assert.equal(cookie, undefined);
});

test("mock consent rejects foreign redirect URIs", async () => {
  const { request } = mockApp();
  const response = await request(
    "GET",
    "/mock-x/authorize?state=abc&redirect_uri=https%3A%2F%2Fevil.example%2F",
  );
  assert.equal(response.status, 400);
});

test("mock routes are unavailable outside mock mode", async () => {
  const handle = createSmokeTest({ origin, clientId: "real-client" });
  const response = await handle({
    method: "GET",
    target: `/mock-x/authorize?state=abc&redirect_uri=${encodeURIComponent(`${origin}/oauth/callback`)}`,
    headers: { host: new URL(origin).host },
  });
  assert.equal(response.status, 404);
});

test("pasting an X post link selects its post ID", async () => {
  const { request } = mockApp();
  const link = encodeURIComponent(
    `https://x.com/heron/status/${ownPost.id}?s=20`,
  );
  const response = await request("GET", `/?postId=${link}`);
  assert.equal(response.status, 303);
  assert.equal(response.headers.location, `/?postId=${ownPost.id}`);
  assert.equal(
    (
      await request(
        "GET",
        `/?postId=${encodeURIComponent("https://example.com/a/status/1")}`,
      )
    ).status,
    400,
  );
});

test("the lookup button is disabled until an account and post are selected", async () => {
  const { request, signIn } = mockApp();
  assert.match(
    (await request("GET", `/?postId=${ownPost.id}`)).body,
    /<button type="submit" disabled>Run post lookup/,
  );
  const { cookie } = await signIn("owner");
  assert.match(
    (await request("GET", "/", { cookie })).body,
    /<button type="submit" disabled>Run post lookup/,
  );
  assert.match(
    (await request("GET", `/?postId=${ownPost.id}`, { cookie })).body,
    /<button type="submit">Run post lookup/,
  );
});
