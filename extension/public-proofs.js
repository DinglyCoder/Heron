import { heronOrigin } from "./config.js";
import { isProofId, receiptBytes } from "./proof-format.js";

function decode(value) {
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (char) => char.charCodeAt(0),
  );
}

async function verifyEnvelope({ receipt, signature, issuerPublicKey }) {
  if (
    !receipt ||
    typeof signature !== "string" ||
    typeof issuerPublicKey !== "string"
  )
    return false;
  const key = await crypto.subtle.importKey(
    "spki",
    decode(issuerPublicKey),
    "Ed25519",
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "Ed25519",
    key,
    decode(signature),
    receiptBytes(receipt),
  );
}

async function lookup(proofId) {
  if (!isProofId(proofId)) return null;
  const response = await fetch(`${heronOrigin}/api/proof/${proofId}`, {
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return null;
  const { active, receipt, signature, issuerPublicKey } = await response.json();
  if (active !== true || receipt?.proofId !== proofId) return null;
  if (!(await verifyEnvelope({ receipt, signature, issuerPublicKey })))
    return null;
  return receipt;
}

async function lookupPosts(platform, postIds) {
  if (
    platform !== "x" ||
    !Array.isArray(postIds) ||
    postIds.length > 25 ||
    postIds.some((postId) => typeof postId !== "string")
  )
    return [];
  const response = await fetch(`${heronOrigin}/api/proofs/lookup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ platform, postIds }),
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return [];
  const { results } = await response.json();
  if (!Array.isArray(results)) return [];
  return Promise.all(
    results.map(async (result) => {
      if (
        !result ||
        typeof result.postId !== "string" ||
        !["verified", "expired", "revoked", "unavailable"].includes(
          result.state,
        )
      )
        return null;
      if (result.state === "unavailable" && !result.receipt) return result;
      if (
        result.receipt?.version !== 2 ||
        result.receipt.platform !== platform ||
        result.receipt.postId !== result.postId ||
        !(await verifyEnvelope(result))
      )
        return null;
      return result;
    }),
  ).then((items) => items.filter(Boolean));
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.kind === "heron:proof")
    lookup(message.proofId).then(reply, () => reply(null));
  else if (message?.kind === "heron:proofs")
    lookupPosts(message.platform, message.postIds).then(reply, () => reply([]));
  else return;
  return true;
});
