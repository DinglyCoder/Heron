import assert from "node:assert/strict";
import test from "node:test";
import { createDemoPublishingAdapter } from "../extension/publishing-adapter.js";
import { createPublishFlow } from "../src/publish-flow.js";

const postId = "1800000000000000042";

test("proof retry observes one published post without submitting it again", async () => {
  let submitted = 0;
  let rendered = 0;
  let confirmed = 0;
  const adapter = createDemoPublishingAdapter({
    allocatePostId() {
      submitted++;
      return postId;
    },
    renderPost() {
      rendered++;
    },
  });
  const flow = createPublishFlow({
    approve: async () => ({ intentId: "intent-one" }),
    adapter,
    confirm: async ({ observed }) => {
      confirmed++;
      assert.equal(observed.text, "What should we discuss next?");
      if (confirmed === 1) throw new Error("Temporary Heron failure");
      return { proofId: "proof-one" };
    },
  });

  assert.equal(
    (await flow.publish({ text: "What should we discuss next?" })).status,
    "pending",
  );
  assert.equal((await flow.retryProof()).status, "verified");
  assert.deepEqual(flow.snapshot().receipt, { proofId: "proof-one" });
  assert.equal(submitted, 1);
  assert.equal(rendered, 1);
  assert.equal(confirmed, 2);
});

test("a changed published version asks the author to review it", async () => {
  const adapter = {
    publish: async () => ({ platform: "x", postId, text: "Draft" }),
    observe: async () => ({ platform: "x", postId, text: "Edited" }),
  };
  const mismatch = Object.assign(new Error("Published text changed."), {
    code: "content_mismatch",
  });
  const flow = createPublishFlow({
    approve: async () => ({ intentId: "intent-two" }),
    adapter,
    confirm: async () => {
      throw mismatch;
    },
  });

  const result = await flow.publish({ text: "Draft" });
  assert.equal(result.status, "mismatch");
  assert.equal(flow.snapshot().publication.postId, postId);
});
