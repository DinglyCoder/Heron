const mismatchCodes = new Set([
  "content_mismatch",
  "published_text_mismatch",
  "text_mismatch",
]);

function requireFunction(owner, name) {
  if (typeof owner?.[name] !== "function")
    throw new TypeError(`Publishing ${name} must be a function.`);
}

function cleanDraft(draft) {
  if (!draft || typeof draft.text !== "string" || !draft.text.trim())
    throw new TypeError("Enter some text before publishing.");
  if (draft.replyTo !== undefined && typeof draft.replyTo !== "string")
    throw new TypeError("A reply target must be a post ID.");
  return { text: draft.text, replyTo: draft.replyTo };
}

function outcomeFor(error) {
  return mismatchCodes.has(error?.code) ? "mismatch" : "pending";
}

/**
 * Coordinates one approved draft with one platform publication. Proof retries
 * only observe and confirm; they can never submit the post a second time.
 */
export function createPublishFlow({ approve, adapter, confirm }) {
  requireFunction({ approve }, "approve");
  requireFunction(adapter, "publish");
  requireFunction(adapter, "observe");
  requireFunction({ confirm }, "confirm");

  let intent;
  let draft;
  let publication;
  let receipt;
  let confirmation;

  async function finish() {
    if (!intent || !publication)
      throw new Error("Publish the approved draft before confirming it.");
    if (confirmation) return confirmation;
    try {
      const observed = await adapter.observe(publication);
      receipt = await confirm({ intent, publication, observed });
      confirmation = { status: "verified", publication, receipt };
    } catch (error) {
      confirmation = {
        status: outcomeFor(error),
        publication,
        error,
      };
    }
    return confirmation;
  }

  return {
    async publish(nextDraft) {
      if (publication)
        throw new Error("This draft has already been published.");
      draft = cleanDraft(nextDraft);
      intent = await approve(draft);
      publication = await adapter.publish(draft);
      return finish();
    },

    async retryProof() {
      if (!publication)
        throw new Error("There is no published post to confirm yet.");
      if (confirmation?.status === "verified") return confirmation;
      confirmation = undefined;
      return finish();
    },

    snapshot() {
      return {
        draft,
        intent,
        publication,
        receipt,
        status: confirmation?.status ?? (publication ? "pending" : "draft"),
      };
    },
  };
}
