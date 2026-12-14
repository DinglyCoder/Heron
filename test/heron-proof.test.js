import assert from "node:assert/strict";
import {
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  verify,
} from "node:crypto";
import test from "node:test";
import { hashSignal } from "@worldcoin/idkit-core";
import { createHeronApp } from "../src/heron-app.js";
import { createRealIdentity } from "../src/heron-identity.js";
import { openHeronStore } from "../src/heron-store.js";
import {
  hashPostBody,
  receiptBytes,
  receiptMatches,
  splitPostProof,
} from "../extension/proof-format.js";

const origin = "http://localhost:3211";
const postId = "1800000000000000001";
const marker = "abcdefghijklmnopqrstuv";

test("the World ID verifier binds enrollment to this account and normalizes its nullifier", async () => {
  const key = `0x${randomBytes(32).toString("hex")}`;
  let requests = 0;
  const identity = createRealIdentity(
    {
      HERON_WORLD_APP_ID: "app_fixture",
      HERON_WORLD_RP_ID: "rp_fixture",
      HERON_WORLD_ACTION: "enroll",
      HERON_WORLD_SIGNING_KEY: key,
      HERON_EAS_SIGNER: key,
      HERON_EAS_SCHEMA: `0x${"01".repeat(32)}`,
      HERON_BASE_RPC_URL: "https://rpc.example",
    },
    async (url, options) => {
      requests++;
      assert.equal(url, "https://developer.world.org/api/v4/verify/rp_fixture");
      assert.equal(options.method, "POST");
      return Response.json({ success: true, environment: "production" });
    },
  );
  const flow = identity.begin({ id: "account-one" });
  const time = flow.rp_context.created_at * 1000;
  const response = {
    protocol_version: "4.0",
    environment: "production",
    action: "enroll",
    nonce: flow.rp_context.nonce,
    responses: [
      {
        identifier: "proof_of_human",
        issuer_schema_id: 1,
        expires_at_min: flow.validThrough,
        signal_hash: hashSignal("account-one"),
        nullifier: "0x002a",
      },
    ],
  };
  assert.equal(
    await identity.verify({ ...response, nonce: "mismatch" }, flow, time),
    null,
  );
  const entry = response.responses[0];
  assert.equal(
    await identity.verify(
      {
        ...response,
        responses: [{ ...entry, signal_hash: hashSignal("account-two") }],
      },
      flow,
      time,
    ),
    null,
  );
  assert.equal(
    await identity.verify(
      {
        ...response,
        responses: [{ ...entry, expires_at_min: flow.validThrough - 1 }],
      },
      flow,
      time,
    ),
    null,
  );
  assert.equal(requests, 0);
  const enrolled = await identity.verify(response, flow, time);
  const samePerson = await identity.verify(
    { ...response, responses: [{ ...entry, nullifier: "42" }] },
    flow,
    time,
  );
  assert.equal(enrolled.expiresAt, flow.validThrough * 1000);
  assert.deepEqual(enrolled, samePerson);
});

function fixture(t, { demo = true, identity } = {}) {
  const store = openHeronStore(":memory:");
  t.after(() => store.close());
  let time = 1_800_000_000_000;
  let challenge = 0;
  const webauthn = {
    generateRegistrationOptions: async () => ({
      challenge: `registration-${++challenge}`,
    }),
    generateAuthenticationOptions: async () => ({
      challenge: `authentication-${++challenge}`,
    }),
    verifyRegistrationResponse: async ({
      response,
      expectedChallenge,
      expectedOrigin,
      requireUserVerification,
    }) => {
      assert.equal(expectedOrigin, origin);
      assert.equal(requireUserVerification, true);
      return {
        verified: response.challenge === expectedChallenge,
        registrationInfo: {
          credential: {
            id: response.id,
            publicKey: new Uint8Array([1, 2, 3]),
            counter: 0,
          },
        },
      };
    },
    verifyAuthenticationResponse: async ({
      response,
      expectedChallenge,
      expectedOrigin,
      requireUserVerification,
      credential,
    }) => {
      assert.equal(expectedOrigin, origin);
      assert.equal(requireUserVerification, true);
      return {
        verified:
          response.id === credential.id &&
          response.challenge === expectedChallenge,
        authenticationInfo: { newCounter: credential.counter + 1 },
      };
    },
  };
  const app = createHeronApp({
    origin,
    demo,
    identity,
    store,
    now: () => time,
    webauthn,
    issuerKey: generateKeyPairSync("ed25519").privateKey,
  });
  async function call(path, input, cookie, requestOrigin = origin) {
    const method = input === undefined ? "GET" : "POST";
    const headers = {
      origin: requestOrigin,
      "content-type": "application/json",
    };
    if (cookie) headers.cookie = cookie;
    const response = await app.api(
      new Request(`${origin}/api${path}`, {
        method,
        headers,
        body: JSON.stringify(input),
      }),
    );
    return { status: response.status, data: await response.json() };
  }
  function browser() {
    const cookie = app.openSession("", true).cookie.split(";")[0];
    const request = (path, input, requestOrigin) =>
      call(path, input, cookie, requestOrigin);
    async function register(id) {
      const options = await request("/passkey/register/options", {});
      assert.equal(options.status, 200);
      assert.equal(
        (
          await request("/passkey/register", {
            id,
            challenge: options.data.challenge,
          })
        ).status,
        200,
      );
    }
    return { request, register };
  }
  return { browser, call, advance: (ms) => (time += ms), clock: () => time };
}

test("a terminal marker keeps all body characters except defined line ending and Unicode normalization", () => {
  assert.deepEqual(splitPostProof(`Cafe\u0301  \r\nhello\r\nheron:${marker}`), {
    proofId: marker,
    body: "Café  \nhello",
  });
  assert.equal(splitPostProof(`Hello heron:${marker}`), null);
  assert.equal(splitPostProof(`Hello\nheron:${marker}\nOther line`), null);
  assert.equal(splitPostProof(`\nheron:${marker}`), null);
});

test("a proof is public only after passkey approval and fails on copies, edits, or expiry", async (t) => {
  const f = fixture(t);
  const first = f.browser();
  const second = f.browser();
  assert.equal((await first.request("/prepare", {})).status, 401);
  await first.register("author-key");
  await second.register("other-key");
  assert.equal((await first.request("/prepare", {})).status, 403);
  assert.equal(
    (await first.request("/identity/demo", {}, "https://example.com")).status,
    403,
  );
  assert.equal((await first.request("/identity/demo", {})).status, 200);
  assert.equal((await second.request("/identity/demo", {})).status, 200);

  const {
    data: { proofId },
  } = await first.request("/prepare", {});
  assert.equal((await f.call(`/proof/${proofId}`)).status, 404);
  const bodyHash = await hashPostBody("Hello 🪶");
  const evidence = { proofId, postId, bodyHash };
  assert.equal(
    (await second.request("/certify/options", evidence)).status,
    409,
  );
  const { data: options } = await first.request("/certify/options", evidence);
  assert.equal(
    (
      await first.request("/certify", {
        id: "author-key",
        challenge: options.challenge,
        postId: "2",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await first.request("/certify", {
        id: "author-key",
        challenge: options.challenge,
      })
    ).status,
    409,
  );
  assert.equal((await first.request("/certify/options", evidence)).status, 409);

  const {
    data: { receipt, signature, issuerPublicKey, active },
  } = await f.call(`/proof/${proofId}`);
  const key = createPublicKey({
    key: Buffer.from(issuerPublicKey, "base64url"),
    type: "spki",
    format: "der",
  });
  assert.equal(active, true);
  assert.equal(receipt.assurance, "demo");
  assert.equal(
    verify(
      null,
      receiptBytes(receipt),
      key,
      Buffer.from(signature, "base64url"),
    ),
    true,
  );
  assert.equal(
    verify(
      null,
      receiptBytes({ ...receipt, postId: "2" }),
      key,
      Buffer.from(signature, "base64url"),
    ),
    false,
  );
  assert.equal(receiptMatches(receipt, evidence, f.clock()), true);
  assert.equal(
    receiptMatches(receipt, { ...evidence, postId: "2" }, f.clock()),
    false,
  );
  assert.equal(
    receiptMatches(
      receipt,
      { ...evidence, bodyHash: await hashPostBody("Edited") },
      f.clock(),
    ),
    false,
  );
  f.advance(86400_001);
  assert.equal((await f.call(`/proof/${proofId}`)).data.active, false);
});

test("a marker-free publishing intent creates one versioned receipt indexed by post ID", async (t) => {
  const f = fixture(t);
  const author = f.browser();
  await author.register("author-key");
  assert.equal((await author.request("/identity/demo", {})).status, 200);

  const bodyHash = await hashPostBody("Marker-free Café\r\nsecond line");
  const { data: options } = await author.request("/publish/intent/options", {
    bodyHash,
  });
  const {
    data: { intentId },
  } = await author.request("/publish/intent", {
    id: "author-key",
    challenge: options.challenge,
  });
  const confirmation = { intentId, platform: "x", postId, bodyHash };
  const first = await author.request("/publish/confirm", confirmation);
  assert.equal(first.status, 200);
  assert.equal(first.data.proofId, first.data.receiptId);
  assert.equal(first.data.state, "verified");

  const retry = await author.request("/publish/confirm", confirmation);
  assert.deepEqual(retry, first);
  assert.equal(
    (
      await author.request("/publish/confirm", {
        ...confirmation,
        postId: "1800000000000000002",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await author.request("/publish/confirm", {
        ...confirmation,
        bodyHash: await hashPostBody("Edited"),
      })
    ).status,
    409,
  );

  const publicResult = await f.call(`/proof/${first.data.receiptId}`);
  assert.equal(publicResult.status, 200);
  const { receipt, signature, issuerPublicKey, active, state } =
    publicResult.data;
  assert.equal(receipt.version, 2);
  assert.equal(receipt.receiptId, first.data.receiptId);
  assert.equal(receipt.platform, "x");
  assert.equal(receipt.postId, postId);
  assert.equal(receipt.contentHash, bodyHash);
  assert.equal(receipt.approvalMethod, "passkey-signing-session");
  assert.equal(Object.hasOwn(receipt, "intentId"), false);
  assert.equal(Object.hasOwn(receipt, "accountId"), false);
  assert.equal(Object.hasOwn(receipt, "text"), false);
  assert.equal(active, true);
  assert.equal(state, "verified");
  const key = createPublicKey({
    key: Buffer.from(issuerPublicKey, "base64url"),
    type: "spki",
    format: "der",
  });
  assert.equal(
    verify(
      null,
      receiptBytes(receipt),
      key,
      Buffer.from(signature, "base64url"),
    ),
    true,
  );
  assert.equal(
    receiptMatches(receipt, { platform: "x", postId, bodyHash }, f.clock()),
    true,
  );
  assert.equal(
    receiptMatches(
      receipt,
      { platform: "x", postId, bodyHash: await hashPostBody("Edited") },
      f.clock(),
    ),
    false,
  );

  const lookup = await f.call("/proofs/lookup", {
    platform: "x",
    postIds: [postId, "1800000000000000002"],
  });
  assert.equal(lookup.status, 200);
  assert.equal(lookup.data.results[0].state, "verified");
  assert.equal(lookup.data.results[0].receipt.receiptId, first.data.receiptId);
  assert.deepEqual(lookup.data.results[1], {
    postId: "1800000000000000002",
    state: "unavailable",
  });

  f.advance(86_400_001);
  const expired = await f.call(`/proof/${first.data.receiptId}`);
  assert.equal(expired.data.active, false);
  assert.equal(expired.data.state, "expired");
});

test("real-mode proofs require unique enrollment and follow live attestation revocation", async (t) => {
  let revoked = false;
  const uid = `0x${"ab".repeat(32)}`;
  const f = fixture(t, {
    demo: false,
    identity: {
      begin: () => ({ action: "verify" }),
      verify: async () => ({
        subject: "first-human",
        expiresAt: 1_800_086_400_000,
      }),
      attest: async () => uid,
      active: async (seen) => {
        assert.equal(seen, uid);
        return !revoked;
      },
    },
  });
  const author = f.browser();
  await author.register("author-key");
  assert.equal((await author.request("/identity/demo", {})).status, 404);
  assert.equal(
    (await author.request("/identity/world/options", {})).status,
    200,
  );
  assert.equal(
    (await author.request("/identity/world", { result: "fixture" })).status,
    200,
  );
  const duplicate = f.browser();
  await duplicate.register("second-key");
  assert.equal(
    (await duplicate.request("/identity/world/options", {})).status,
    200,
  );
  assert.equal(
    (await duplicate.request("/identity/world", { result: "fixture" })).status,
    409,
  );
  const {
    data: { proofId },
  } = await author.request("/prepare", {});
  const bodyHash = await hashPostBody("Hello");
  const { data: options } = await author.request("/certify/options", {
    proofId,
    postId,
    bodyHash,
  });
  assert.equal(
    (
      await author.request("/certify", {
        id: "author-key",
        challenge: options.challenge,
      })
    ).status,
    200,
  );
  assert.equal(
    (await f.call(`/proof/${proofId}`)).data.receipt.attestation,
    uid,
  );
  revoked = true;
  assert.equal((await f.call(`/proof/${proofId}`)).data.active, false);
  assert.equal((await author.request("/prepare", {})).status, 403);
});
