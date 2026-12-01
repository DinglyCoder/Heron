import { heronOrigin } from "./config.js";
import { isProofId, receiptBytes } from "./proof-format.js";

function decode(value) {
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (char) => char.charCodeAt(0),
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
  const key = await crypto.subtle.importKey(
    "spki",
    decode(issuerPublicKey),
    "Ed25519",
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      "Ed25519",
      key,
      decode(signature),
      receiptBytes(receipt),
    ))
  )
    return null;
  return receipt;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.kind !== "heron:proof")
    return;
  lookup(message.proofId).then(reply, () => reply(null));
  return true;
});
