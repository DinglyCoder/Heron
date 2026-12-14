export const MARKER_PREFIX = "heron:";

export function isProofId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);
}

export function splitPostProof(value) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").normalize("NFC");
  const line = text.lastIndexOf("\n");
  if (line < 1) return null;
  const marker = text.slice(line + 1);
  if (!marker.startsWith(MARKER_PREFIX)) return null;
  const proofId = marker.slice(MARKER_PREFIX.length);
  const body = text.slice(0, line);
  return isProofId(proofId) && body.trim() ? { proofId, body } : null;
}

export function receiptBytes(receipt) {
  if (receipt.version === 2)
    return new TextEncoder().encode(
      JSON.stringify([
        "heron:post-receipt:v2",
        receipt.receiptId,
        receipt.platform,
        receipt.postId,
        receipt.contentHash,
        receipt.approvalMethod,
        receipt.issuedAt,
        receipt.credentialExpiresAt,
        receipt.assurance,
        receipt.attestation ?? null,
        receipt.credentialBinding,
      ]),
    );
  return new TextEncoder().encode(
    JSON.stringify([
      "heron:x-text:v1",
      receipt.proofId,
      receipt.postId,
      receipt.bodyHash,
      receipt.issuedAt,
      receipt.credentialExpiresAt,
      receipt.assurance,
      receipt.attestation ?? null,
      receipt.credentialCommitment,
    ]),
  );
}

export function canonicalizePostBody(body) {
  if (typeof body !== "string")
    throw new TypeError("Post text must be a string");
  return body.replace(/\r\n?/g, "\n").normalize("NFC");
}

export async function hashPostBody(body) {
  const bytes = new TextEncoder().encode(canonicalizePostBody(body));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function receiptMatches(
  receipt,
  { proofId, platform = "x", postId, bodyHash, contentHash },
  now = Date.now(),
) {
  const hash = bodyHash ?? contentHash;
  if (receipt?.version === 2)
    return (
      isProofId(receipt.receiptId) &&
      receipt.platform === platform &&
      receipt.postId === postId &&
      receipt.contentHash === hash &&
      receipt.approvalMethod === "passkey-signing-session" &&
      Number.isSafeInteger(receipt.issuedAt) &&
      receipt.issuedAt <= now + 60_000 &&
      Number.isSafeInteger(receipt.credentialExpiresAt) &&
      receipt.credentialExpiresAt > now &&
      ["demo", "world-id"].includes(receipt.assurance)
    );
  return (
    Boolean(receipt) &&
    receipt.proofId === proofId &&
    receipt.postId === postId &&
    receipt.bodyHash === bodyHash &&
    Number.isSafeInteger(receipt.issuedAt) &&
    receipt.issuedAt <= now + 60_000 &&
    Number.isSafeInteger(receipt.credentialExpiresAt) &&
    receipt.credentialExpiresAt > now &&
    ["demo", "world-id"].includes(receipt.assurance)
  );
}
