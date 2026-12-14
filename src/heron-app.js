import {
  createPublicKey,
  randomBytes,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import * as passkeys from "@simplewebauthn/server";
import { isXId } from "../extension/post-url.js";
import { isProofId, receiptBytes } from "../extension/proof-format.js";
import { credentialCommitment } from "./heron-identity.js";

const cookieName = "heron_proof_session";
const sessionLifetime = 8 * 60 * 60_000;
const challengeLifetime = 5 * 60_000;
const pendingLifetime = 30 * 60_000;
const publishIntentLifetime = 10 * 60_000;
const maximumLookupBatch = 25;
const randomId = (size) => randomBytes(size).toString("base64url");
const isBodyHash = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createHeronApp({
  origin,
  demo,
  store,
  issuerKey,
  identity,
  now = Date.now,
  webauthn = passkeys,
}) {
  const rpID = new URL(origin).hostname;
  const secure = origin.startsWith("https:") ? "; Secure" : "";
  const sessions = new Map();
  const enrolling = new Set();
  const publicKey = createPublicKey(issuerKey);
  const issuerPublicKey = publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64url");

  function openSession(cookie, create) {
    const currentTime = now();
    for (const [id, session] of sessions)
      if (session.expiresAt <= currentTime) sessions.delete(id);
    const key = cookie?.match(
      new RegExp(`(?:^|;\\s*)${cookieName}=([A-Za-z0-9_-]+)(?:;|$)`),
    )?.[1];
    const session = sessions.get(key);
    if (session || !create) return { key, session };
    const id = randomId(32);
    const next = { expiresAt: currentTime + sessionLifetime };
    sessions.set(id, next);
    return {
      key: id,
      session: next,
      cookie: `${cookieName}=${id}; Path=/; Max-Age=${sessionLifetime / 1000}; HttpOnly; SameSite=Lax${secure}`,
    };
  }

  function accountFor(session) {
    const account = session.accountId && store.account(session.accountId);
    if (!account) throw new AppError(401, "Sign in to Heron first.");
    return account;
  }

  function takeFlow(session, kind) {
    const flow = session.flow;
    if (flow?.kind !== kind || flow.expiresAt <= now())
      throw new AppError(409, "This approval expired. Start again.");
    delete session.flow;
    return flow;
  }

  async function activeAccount(account, at) {
    if (
      account.expires_at <= at ||
      (account.revoked_at !== null && account.revoked_at <= at)
    )
      return false;
    if (demo) return account.assurance === "demo";
    return (
      account.assurance === "world-id" &&
      account.attestation &&
      (await identity.active(
        account.attestation,
        credentialCommitment(account),
        at,
      ))
    );
  }

  async function assertActive(account) {
    if (!(await activeAccount(account, now())))
      throw new AppError(
        403,
        "Verify your personhood before preparing or certifying a post.",
      );
  }

  async function authOptions(session, kind, account, payload) {
    const options = await webauthn.generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      allowCredentials: account ? [{ id: account.credential_id }] : undefined,
    });
    session.flow = {
      kind,
      challenge: options.challenge,
      payload,
      expiresAt: now() + challengeLifetime,
    };
    return options;
  }

  async function approve(response, flow, account) {
    if (!account || response?.id !== account.credential_id)
      throw new AppError(401, "Use the passkey for this Heron account.");
    let result;
    try {
      result = await webauthn.verifyAuthenticationResponse({
        response,
        expectedChallenge: flow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: account.credential_id,
          publicKey: new Uint8Array(account.public_key),
          counter: account.counter,
        },
      });
    } catch {
      throw new AppError(401, "Passkey approval failed. Start again.");
    }
    if (
      !result.verified ||
      !store.updateCounter(
        account.id,
        account.counter,
        result.authenticationInfo.newCounter,
      )
    ) {
      throw new AppError(401, "Passkey approval did not verify. Start again.");
    }
  }

  async function post(path, input, session) {
    if (path === "/api/passkey/register/options") {
      if (session.accountId)
        throw new AppError(409, "This browser is already signed in.");
      const id = randomUUID();
      const options = await webauthn.generateRegistrationOptions({
        rpName: "Heron",
        rpID,
        userID: new TextEncoder().encode(id),
        userName: `heron-${id.slice(0, 8)}`,
        attestationType: "none",
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      });
      session.flow = {
        kind: "register",
        id,
        challenge: options.challenge,
        expiresAt: now() + challengeLifetime,
      };
      return options;
    }
    if (path === "/api/passkey/register") {
      const flow = takeFlow(session, "register");
      let result;
      try {
        result = await webauthn.verifyRegistrationResponse({
          response: input,
          expectedChallenge: flow.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        throw new AppError(400, "Passkey setup failed. Start again.");
      }
      const key = result.registrationInfo?.credential;
      if (!result.verified || !key || store.credential(key.id))
        throw new AppError(400, "This passkey could not be registered.");
      store.insertAccount(flow.id, key);
      session.accountId = flow.id;
      return {};
    }
    if (path === "/api/passkey/login/options")
      return authOptions(session, "login");
    if (path === "/api/passkey/login") {
      const flow = takeFlow(session, "login");
      const account =
        typeof input?.id === "string" && store.credential(input.id);
      await approve(input, flow, account);
      session.accountId = account.id;
      return {};
    }

    const account = accountFor(session);
    if (path === "/api/identity/demo" && demo) {
      store.verifyAccount(account.id, {
        assurance: "demo",
        expiresAt: now() + 24 * 60 * 60_000,
        subject: null,
        attestation: null,
      });
      return {};
    }
    if (path === "/api/identity/world/options" && !demo) {
      if (await activeAccount(account, now()))
        throw new AppError(409, "This account is already verified.");
      const request = identity.begin(account);
      session.flow = {
        kind: "world",
        request,
        accountId: account.id,
        expiresAt: now() + challengeLifetime,
      };
      return request;
    }
    if (path === "/api/identity/world" && !demo) {
      const flow = takeFlow(session, "world");
      if (flow.accountId !== account.id)
        throw new AppError(
          401,
          "This identity request belongs to another account.",
        );
      const enrollment = await identity.verify(input, flow.request, now());
      if (!enrollment)
        throw new AppError(400, "World ID did not verify this proof.");
      const existing = store.enrolled(enrollment.subject);
      if (
        (existing && existing.id !== account.id) ||
        (account.subject && account.subject !== enrollment.subject) ||
        enrolling.has(enrollment.subject) ||
        enrolling.has(account.id)
      )
        throw new AppError(
          409,
          "This personhood credential is already in use.",
        );
      enrolling.add(account.id);
      enrolling.add(enrollment.subject);
      try {
        const current = store.account(account.id);
        if (current.subject && current.subject !== enrollment.subject)
          throw new AppError(
            409,
            "This account already has a different credential.",
          );
        const attestation = await identity.attest(
          current,
          enrollment.expiresAt,
        );
        store.verifyAccount(current.id, {
          ...enrollment,
          attestation,
          assurance: "world-id",
        });
      } finally {
        enrolling.delete(account.id);
        enrolling.delete(enrollment.subject);
      }
      return {};
    }
    if (path === "/api/prepare") {
      await assertActive(account);
      const proofId = randomId(16);
      const issued = now();
      store.reserve(proofId, account.id, issued + pendingLifetime, issued);
      return { proofId };
    }
    if (path === "/api/publish/intent/options") {
      await assertActive(account);
      const { bodyHash } = input ?? {};
      if (!isBodyHash(bodyHash))
        throw new AppError(400, "Hash the final plain-text draft first.");
      return authOptions(session, "publish-intent", account, {
        accountId: account.id,
        bodyHash,
      });
    }
    if (path === "/api/publish/intent") {
      const flow = takeFlow(session, "publish-intent");
      if (flow.payload.accountId !== account.id)
        throw new AppError(401, "This approval belongs to another account.");
      await approve(input, flow, account);
      await assertActive(account);
      const intentId = randomId(16);
      const signingSessionId = randomId(16);
      const expiresAt = now() + publishIntentLifetime;
      store.reservePublishIntent(
        intentId,
        account.id,
        signingSessionId,
        flow.payload.bodyHash,
        "passkey-signing-session",
        expiresAt,
        now(),
      );
      session.signingSessionId = signingSessionId;
      session.signingSessionExpiresAt = expiresAt;
      return { intentId, expiresAt };
    }
    if (path === "/api/publish/confirm") {
      const { intentId, platform = "x", postId, bodyHash } = input ?? {};
      if (
        !isProofId(intentId) ||
        platform !== "x" ||
        !isXId(postId) ||
        !isBodyHash(bodyHash)
      )
        throw new AppError(
          400,
          "Confirm the X post ID and hash of the published plain text.",
        );
      const intent = store.publishIntent(intentId);
      if (!intent || intent.account_id !== account.id)
        throw new AppError(409, "This publishing intent is unavailable.");
      if (intent.draft_hash !== bodyHash)
        throw new AppError(
          409,
          "The published text differs from the approved draft. Review the published version before creating a new proof.",
        );
      if (intent.completed_at !== null) {
        const existing = store.postReceipt(intent.receipt_id);
        if (
          !existing ||
          existing.platform !== platform ||
          existing.post_id !== postId ||
          existing.content_hash !== bodyHash
        )
          throw new AppError(
            409,
            "This publishing intent already created a different receipt.",
          );
        const result = await publicPostReceipt(existing);
        return {
          proofId: existing.id,
          receiptId: existing.id,
          state: result.state,
        };
      }

      if (
        intent.signing_session_id !== session.signingSessionId ||
        session.signingSessionExpiresAt <= now()
      )
        throw new AppError(
          409,
          "This signing session expired. Approve the published version again.",
        );
      if (intent.expires_at <= now())
        throw new AppError(409, "This publishing intent expired.");

      await assertActive(account);
      let receiptId;
      do receiptId = randomId(16);
      while (store.proof(receiptId) || store.postReceipt(receiptId));
      const issuedAt = now();
      const receipt = {
        version: 2,
        receiptId,
        platform,
        postId,
        contentHash: bodyHash,
        approvalMethod: intent.approval_method,
        issuedAt,
        credentialExpiresAt: account.expires_at,
        assurance: account.assurance,
        attestation: account.attestation,
        credentialBinding: credentialCommitment(account),
      };
      const signature = sign(null, receiptBytes(receipt), issuerKey).toString(
        "base64url",
      );
      const finalized = store.finalizePublishIntent(
        intentId,
        account.id,
        {
          id: receiptId,
          version: 2,
          platform,
          postId,
          contentHash: bodyHash,
          issuedAt,
          envelope: { receipt, signature },
        },
        issuedAt,
      );
      if (finalized.status === "conflict")
        throw new AppError(
          409,
          "This publishing intent already created a different receipt.",
        );
      if (finalized.status === "invalid")
        throw new AppError(409, "This publishing intent expired.");
      const saved = finalized.receipt;
      return {
        proofId: saved.id,
        receiptId: saved.id,
        state: (await publicPostReceipt(saved)).state,
      };
    }
    if (path === "/api/certify/options") {
      await assertActive(account);
      const { proofId, postId, bodyHash } = input ?? {};
      if (
        !isProofId(proofId) ||
        !isXId(postId) ||
        typeof bodyHash !== "string" ||
        !/^[a-f0-9]{64}$/.test(bodyHash)
      ) {
        throw new AppError(
          400,
          "Open a marked post and select Certify this post in Heron.",
        );
      }
      const proof = store.proof(proofId);
      if (
        !proof ||
        proof.account_id !== account.id ||
        proof.expires_at <= now() ||
        proof.receipt
      ) {
        throw new AppError(
          409,
          "This proof reference is expired, already certified, or belongs to another account.",
        );
      }
      return authOptions(session, "certify", account, {
        proofId,
        postId,
        bodyHash,
        accountId: account.id,
      });
    }
    if (path === "/api/certify") {
      const flow = takeFlow(session, "certify");
      const { proofId, postId, bodyHash, accountId } = flow.payload;
      if (accountId !== account.id)
        throw new AppError(401, "This approval belongs to another account.");
      await approve(input, flow, account);
      await assertActive(account);
      const receipt = {
        proofId,
        postId,
        bodyHash,
        issuedAt: now(),
        credentialExpiresAt: account.expires_at,
        assurance: account.assurance,
        attestation: account.attestation,
        credentialCommitment: credentialCommitment(account),
      };
      const signature = sign(null, receiptBytes(receipt), issuerKey).toString(
        "base64url",
      );
      if (!store.publish(proofId, account.id, { receipt, signature }, now()))
        throw new AppError(
          409,
          "This proof reference expired or was already certified.",
        );
      return { proofId };
    }
    throw new AppError(404, "Unknown Heron operation.");
  }

  async function publicPostReceipt(row) {
    const envelope = JSON.parse(row.envelope);
    const { receipt, signature } = envelope;
    if (
      receipt.version !== 2 ||
      receipt.receiptId !== row.id ||
      !verify(
        null,
        receiptBytes(receipt),
        publicKey,
        Buffer.from(signature, "base64url"),
      )
    )
      throw new AppError(500, "The stored proof signature did not verify.");
    const date = now();
    let state;
    if (receipt.credentialExpiresAt <= date) state = "expired";
    else {
      const account = store.account(row.account_id);
      if (!account) state = "unavailable";
      else if (account.revoked_at !== null && account.revoked_at <= date)
        state = "revoked";
      else if (demo)
        state = receipt.assurance === "demo" ? "verified" : "unavailable";
      else if (receipt.assurance !== "world-id") state = "unavailable";
      else {
        try {
          state = (await identity.active(
            receipt.attestation,
            receipt.credentialBinding,
            date,
          ))
            ? "verified"
            : "revoked";
        } catch {
          state = "unavailable";
        }
      }
    }
    return {
      ...envelope,
      issuerPublicKey,
      active: state === "verified",
      state,
    };
  }

  async function publicProof(proofId) {
    if (!isProofId(proofId))
      throw new AppError(404, "This proof has not been certified.");
    const postReceipt = store.postReceipt(proofId);
    if (postReceipt) return publicPostReceipt(postReceipt);
    const proof = store.proof(proofId);
    if (!proof?.receipt)
      throw new AppError(404, "This proof has not been certified.");
    const envelope = JSON.parse(proof.receipt);
    const { receipt, signature } = envelope;
    if (
      !verify(
        null,
        receiptBytes(receipt),
        publicKey,
        Buffer.from(signature, "base64url"),
      )
    )
      throw new AppError(500, "The stored proof signature did not verify.");
    const date = now();
    const active =
      receipt.credentialExpiresAt > date &&
      (demo
        ? receipt.assurance === "demo"
        : receipt.assurance === "world-id" &&
          (await identity.active(
            receipt.attestation,
            receipt.credentialCommitment,
            date,
          )));
    return {
      ...envelope,
      issuerPublicKey,
      active,
      state: active
        ? "verified"
        : receipt.credentialExpiresAt <= date
          ? "expired"
          : "revoked",
    };
  }

  async function publicProofLookup(input) {
    const { platform = "x", postIds } = input ?? {};
    if (
      platform !== "x" ||
      !Array.isArray(postIds) ||
      postIds.length > maximumLookupBatch ||
      postIds.some((postId) => !isXId(postId))
    )
      throw new AppError(
        400,
        `Supply at most ${maximumLookupBatch} valid X post IDs.`,
      );
    const uniqueIds = [...new Set(postIds)];
    const rows = new Map(
      store
        .postReceiptsForPosts(platform, uniqueIds)
        .map((row) => [row.post_id, row]),
    );
    return {
      results: await Promise.all(
        uniqueIds.map(async (postId) => {
          const row = rows.get(postId);
          if (!row) return { postId, state: "unavailable" };
          const result = await publicPostReceipt(row);
          return { postId, ...result };
        }),
      ),
    };
  }

  async function api(request) {
    try {
      const { pathname } = new URL(request.url, origin);
      if (request.method === "GET" && pathname.startsWith("/api/proof/")) {
        return Response.json(
          await publicProof(pathname.slice("/api/proof/".length)),
        );
      }
      if (request.method === "POST" && pathname === "/api/proofs/lookup") {
        if (
          request.headers.get("content-type")?.split(";")[0] !==
          "application/json"
        )
          throw new AppError(415, "Expected a JSON request.");
        let input;
        try {
          input = await request.json();
        } catch {
          throw new AppError(400, "Invalid JSON request.");
        }
        return Response.json(await publicProofLookup(input));
      }
      const { session } = openSession(request.headers.get("cookie"), false);
      if (request.method === "GET" && pathname === "/api/session") {
        const account = session?.accountId
          ? store.account(session.accountId)
          : null;
        return Response.json({
          demo,
          signedIn: Boolean(account),
          enrolled: account
            ? Boolean(await activeAccount(account, now()))
            : false,
        });
      }
      if (request.method !== "POST")
        throw new AppError(404, "Unknown Heron operation.");
      if (request.headers.get("origin") !== origin || !session)
        throw new AppError(403, "Open the Heron page and try again.");
      if (
        request.headers.get("content-type")?.split(";")[0] !==
        "application/json"
      )
        throw new AppError(415, "Expected a JSON request.");
      let input;
      try {
        input = await request.json();
      } catch {
        throw new AppError(400, "Invalid JSON request.");
      }
      return Response.json(await post(pathname, input, session));
    } catch (error) {
      if (error instanceof AppError)
        return Response.json(
          { error: error.message },
          { status: error.status },
        );
      return Response.json(
        {
          error:
            "Heron could not complete this request. Check the service configuration and try again.",
        },
        { status: 502 },
      );
    }
  }

  return { api, openSession };
}
