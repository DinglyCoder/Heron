import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { CredentialRequest, IDKit } from "@worldcoin/idkit-core";
import {
  hashPostBody,
  isProofId,
  receiptMatches,
  splitPostProof,
} from "../extension/proof-format.js";
import { getXPostId, isXId } from "../extension/post-url.js";
import { createDemoPublishingAdapter } from "../extension/publishing-adapter.js";
import { createPublishFlow } from "./publish-flow.js";

const app = document.querySelector("#app");
const demo = document.body.dataset.demo === "true";
const titleTag = location.pathname === "/" ? "h2" : "h1";
const fragment = new URLSearchParams(location.hash.slice(1));
if (location.hash)
  history.replaceState(null, "", location.pathname + location.search);
const find = (selector) => app.querySelector(selector);

async function api(path, input) {
  const response = await fetch(
    `/api${path}`,
    input === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        },
  );
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(
      data.error || "Heron could not complete this request.",
    );
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

const steps = ["Passkey", "Personhood", "Write", "Publish", "Verified"];

function setStep(step) {
  document.querySelectorAll(".steps li").forEach((item, index) => {
    item.classList.toggle("done", index < step);
    item.classList.toggle("current", index === step);
    if (index === step) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
}

function render(title, markup, step) {
  const progress =
    step === undefined
      ? ""
      : `<ol class="steps" aria-label="Progress">${steps
          .map(
            (name, index) =>
              `<li data-step="${index + 1}" class="${index < step ? "done" : index === step ? "current" : ""}"${index === step ? ' aria-current="step"' : ""}>${name}</li>`,
          )
          .join("")}</ol>`;
  app.innerHTML = `${progress}<${titleTag}></${titleTag}>${markup}<p id="app-status" role="status"></p>`;
  find(titleTag).textContent = title;
}

function say(message, tone = "") {
  const status = find("#app-status");
  status.textContent = message;
  status.dataset.tone = tone;
}

function action(selector, perform) {
  const button = find(selector);
  button?.addEventListener("click", async () => {
    button.disabled = true;
    say("");
    try {
      await perform();
    } catch (error) {
      say(error.message || "Try again.", "error");
    } finally {
      button.disabled = false;
    }
  });
}

async function authenticate(path) {
  const optionsJSON = await api(`${path}/options`, {});
  return api(path, await startAuthentication({ optionsJSON }));
}

function showSignIn(after) {
  render(
    "Set up Heron",
    `<p>Use a passkey to approve proofs for your posts.</p>
    <button id="register">Create passkey</button><button id="login" class="secondary">Sign in</button>`,
    0,
  );
  action("#register", async () => {
    const optionsJSON = await api("/passkey/register/options", {});
    await api("/passkey/register", await startRegistration({ optionsJSON }));
    await after();
  });
  action("#login", async () => {
    await authenticate("/passkey/login");
    await after();
  });
}

async function enroll() {
  if (demo) return api("/identity/demo", {});
  const { signal, validThrough, ...configuration } = await api(
    "/identity/world/options",
    {},
  );
  const request = await IDKit.requestWithInviteCode({
    ...configuration,
    environment: "production",
    allow_legacy_proofs: false,
  }).constraints(
    CredentialRequest("proof_of_human", {
      signal,
      expires_at_min: validThrough,
    }),
  );
  const link = find("#world-link");
  link.href = request.connectorURI;
  link.hidden = false;
  say(
    "Open the World ID verification link and follow the instructions in World App.",
  );
  const completion = await request.pollUntilCompletion({ timeout: 240_000 });
  if (!completion.success)
    throw new Error("World ID did not complete. Please retry.");
  say("Waiting for the personhood attestation on Base Sepolia…");
  return api("/identity/world", completion.result);
}

function allocateDemoPostId() {
  const random = crypto.getRandomValues(new Uint32Array(2));
  return (
    1800000000000000000n +
    (((BigInt(random[0]) << 32n) | BigInt(random[1])) % 100000000000000000n)
  ).toString();
}

function renderDemoPost(post) {
  const article = document.createElement("article");
  article.dataset.testid = "tweet";
  const heading = document.createElement("div");
  heading.dataset.testid = "User-Name";
  const author = document.createElement("strong");
  author.textContent = "Demo author";
  const link = document.createElement("a");
  link.href = `/demo?postId=${post.postId}`;
  const time = document.createElement("time");
  time.textContent = "Just now";
  link.append(time);
  heading.append(author, " ", link);
  const text = document.createElement("p");
  text.dataset.testid = "tweetText";
  text.textContent = post.text;
  article.append(heading, text);
  find("#posts").replaceChildren(article);
  history.replaceState(null, "", `/demo?postId=${post.postId}`);
}

async function approveDraft(draft) {
  const bodyHash = await hashPostBody(draft.text);
  const optionsJSON = await api("/publish/intent/options", { bodyHash });
  const approval = await startAuthentication({ optionsJSON });
  return {
    ...(await api("/publish/intent", approval)),
    bodyHash,
  };
}

async function confirmPublication({ intent, publication, observed }) {
  const bodyHash = await hashPostBody(observed.text);
  if (bodyHash !== intent.bodyHash) {
    const error = new Error(
      "The published text differs from the approved draft. Review the published version.",
    );
    error.code = "content_mismatch";
    throw error;
  }
  const result = await api("/publish/confirm", {
    intentId: intent.intentId,
    platform: publication.platform,
    postId: publication.postId,
    bodyHash,
  });
  if (result.state !== "verified") {
    const error = new Error(`The credential is ${result.state}.`);
    error.code = `credential_${result.state}`;
    throw error;
  }
  return result;
}

function showComposerOutcome(result, flow) {
  const retry = find("#retry-proof");
  const proof = find("#proof-result");
  retry.hidden = true;
  proof.hidden = true;
  setStep(result.status === "verified" ? 4 : 3);
  if (result.status === "verified") {
    const receiptId = result.receipt.receiptId ?? result.receipt.proofId;
    proof.href = `/proof/${receiptId}`;
    proof.hidden = false;
    say("Heron verified", "success");
    return;
  }
  if (result.status === "mismatch") {
    say(
      "Posted · review the published version before creating its proof.",
      "error",
    );
    return;
  }
  retry.hidden = false;
  say("Posted · proof pending", "error");
  retry.onclick = async () => {
    retry.disabled = true;
    try {
      showComposerOutcome(await flow.retryProof(), flow);
    } finally {
      retry.disabled = false;
    }
  };
}

function demoComposer() {
  render(
    "Post with Heron",
    `<p>Write and publish normally. Heron approves this draft with your passkey and binds the resulting post without adding a public marker.</p>
    <label for="sample">Post text</label><textarea id="sample" rows="5">What should we talk about next?</textarea>
    <label for="reply-to">Reply to post ID <span class="optional">(optional)</span></label><input id="reply-to" inputmode="numeric" pattern="[0-9]{1,19}">
    <button id="publish">Post with Heron</button>
    <button id="retry-proof" class="secondary" hidden>Retry proof</button>
    <a id="proof-result" class="proof-result" target="_blank" rel="noopener" hidden>Open receipt</a>
    <div id="posts" class="demo-posts"></div>`,
    2,
  );
  say("Test credential active.", "success");
  const adapter = createDemoPublishingAdapter({
    allocatePostId: allocateDemoPostId,
    renderPost: renderDemoPost,
  });
  const flow = createPublishFlow({
    approve: approveDraft,
    adapter,
    confirm: confirmPublication,
  });
  const publish = find("#publish");
  publish.addEventListener("click", async () => {
    publish.disabled = true;
    say("");
    try {
      const replyTo = find("#reply-to").value.trim() || undefined;
      if (replyTo && !isXId(replyTo))
        throw new Error("Enter a valid X post ID for the reply.");
      const result = await flow.publish({
        text: find("#sample").value,
        replyTo,
      });
      find("#sample").disabled = true;
      find("#reply-to").disabled = true;
      showComposerOutcome(result, flow);
    } catch (error) {
      say(error.message || "Try again.", "error");
      if (!flow.snapshot().publication) publish.disabled = false;
    }
  });
}

async function home() {
  const session = await api("/session");
  if (!session.signedIn) return showSignIn(home);
  if (!session.enrolled) {
    render(
      "Verify your personhood",
      demo
        ? '<p>Use a test credential for the local flow. Its badges will be labeled as demos.</p><button id="enroll">Enable test credential</button>'
        : '<p>Verify through World ID to activate your Heron credential.</p><button id="enroll">Start verification</button> <a id="world-link" target="_blank" rel="noopener noreferrer" hidden>Open World ID verification</a>',
      1,
    );
    action("#enroll", async () => {
      await enroll();
      await home();
    });
    return;
  }
  if (demo) return demoComposer();
  render(
    "Post with Heron",
    `<p>Open the X composer and choose <strong>Post with Heron</strong>. Heron will approve the final plain-text draft with your passkey, observe the published post, and save its receipt without adding text to your post.</p>
    <p class="info-note">The browser adapter supports plain-text posts and replies in this prototype. Edits require a new approval.</p>`,
    2,
  );
}

async function certify() {
  const postId = fragment.get("postId");
  const post = splitPostProof(fragment.get("text"));
  if (!post || !isXId(postId)) {
    render(
      "Open a marked post",
      "<p>On the published post, open Heron and choose <strong>Certify this post</strong>.</p>",
      3,
    );
    return;
  }
  const session = await api("/session");
  if (!session.signedIn) return showSignIn(certify);
  render(
    "Approve this post",
    `<p>Review the exact text that will be bound to the proof.</p><pre id="body"></pre>
    <p>X post ID <code id="post-id"></code></p><button id="approve">Approve with passkey</button>`,
    4,
  );
  find("#body").textContent = post.body;
  find("#post-id").textContent = postId;
  action("#approve", async () => {
    const bodyHash = await hashPostBody(post.body);
    const optionsJSON = await api("/certify/options", {
      postId,
      proofId: post.proofId,
      bodyHash,
    });
    const approval = await startAuthentication({ optionsJSON });
    const { proofId } = await api("/certify", approval);
    location.assign(`/proof/${proofId}`);
  });
}

async function publicProof(proofId) {
  if (!isProofId(proofId)) throw new Error("Invalid proof reference.");
  const { receipt, signature, active, state } = await api(`/proof/${proofId}`);
  const markerFree = receipt.version === 2;
  const proofState =
    state ?? (active ? "verified" : "unavailable");
  const stateMessage = {
    verified: "Receipt signature is valid and the credential is active.",
    expired: "Receipt signature is valid. The credential has expired.",
    revoked: "Receipt signature is valid. The credential was revoked.",
    unavailable:
      "Receipt signature is valid. Credential status is currently unavailable.",
  }[proofState];
  const title =
    receipt.assurance === "demo" ? "Heron demo proof" : "Heron post proof";
  render(
    title,
    `<p id="result" class="verdict"></p><dl class="meta"><dt>X post ID</dt><dd><code id="post-id"></code></dd><dt>Certified</dt><dd id="issued"></dd><dt>Credential</dt><dd id="assurance"></dd>${markerFree ? '<dt>Approval</dt><dd>Passkey signing session</dd>' : ""}</dl>
    <p><a id="x-link" rel="noopener noreferrer" target="_blank">Open post on X</a> <a id="chain-link" rel="noopener noreferrer" target="_blank" hidden>View personhood attestation</a></p>
    <label for="proof-link">Share this proof</label>
    <div class="proof-share"><input id="proof-link" type="url" readonly><button id="copy-proof-link" type="button">Copy proof link</button></div>
    <p id="copy-proof-status" role="status"></p>
    <details><summary>Signed receipt</summary><pre id="receipt"></pre><a id="json" rel="noopener" target="_blank">Open proof JSON</a></details>
    <h2>Check the published text</h2><label for="permalink">X post URL</label><input id="permalink" type="url">
    <label for="published">${markerFree ? "Full published text" : "Full published text, including the proof reference"}</label><textarea id="published" rows="4"></textarea>
    <button id="compare">Compare with receipt</button>`,
  );
  find("#result").textContent = stateMessage;
  find("#result").classList.add(active ? "ok" : "warn");
  find("#post-id").textContent = receipt.postId;
  find("#issued").textContent = new Date(receipt.issuedAt).toLocaleString();
  find("#assurance").textContent =
    receipt.assurance === "demo" ? "Local test credential" : "World ID";
  find("#receipt").textContent = JSON.stringify(
    { receipt, signature },
    null,
    2,
  );
  find("#json").href = `/api/proof/${proofId}`;
  find("#x-link").href = `https://x.com/i/web/status/${receipt.postId}`;
  if (receipt.assurance === "demo")
    find("#x-link").textContent = "Look up this post ID on X";
  if (receipt.attestation) {
    find("#chain-link").href =
      `https://base-sepolia.easscan.org/attestation/view/${receipt.attestation}`;
    find("#chain-link").hidden = false;
  }
  const proofLink = find("#proof-link");
  const copyStatus = find("#copy-proof-status");
  proofLink.value = new URL(`/proof/${proofId}`, location.origin).href;
  find("#copy-proof-link").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(proofLink.value);
      copyStatus.textContent = "Proof link copied.";
      copyStatus.dataset.tone = "success";
    } catch {
      proofLink.focus();
      proofLink.select();
      copyStatus.textContent =
        "Clipboard unavailable. Copy the selected link manually.";
      copyStatus.dataset.tone = "error";
    }
  });
  action("#compare", async () => {
    const postId = getXPostId(find("#permalink").value);
    const text = find("#published").value;
    const pasted = markerFree ? null : splitPostProof(text);
    const bodyHash = await hashPostBody(markerFree ? text : pasted?.body ?? "");
    const postMatches = receipt.postId === postId;
    const textMatches = markerFree
      ? receipt.contentHash === bodyHash
      : Boolean(pasted) &&
        receipt.proofId === pasted.proofId &&
        receipt.bodyHash === bodyHash;
    const match = receiptMatches(
      receipt,
      markerFree
        ? { postId, contentHash: bodyHash }
        : { ...pasted, postId, bodyHash },
    );
    if (!postMatches) say("This is a different post ID.", "error");
    else if (!textMatches)
      say("The published text differs from the signed version.", "error");
    else if (!active)
      say(`The post matches, but its credential is ${proofState}.`, "error");
    else
      say(
        `${markerFree ? "The post ID and text" : "The reference, post ID, and text"} match this active receipt.`,
        match ? "success" : "error",
      );
  });
}

async function demoFeed() {
  const session = await api("/session");
  if (!session.signedIn) return showSignIn(demoFeed);
  if (!session.enrolled) {
    render(
      "Verify your personhood",
      '<p>Use a test credential for the local flow. Its badges will be labeled as demos.</p><button id="enroll">Enable test credential</button>',
      1,
    );
    action("#enroll", async () => {
      await enroll();
      await demoFeed();
    });
    return;
  }
  return demoComposer();
}

async function load() {
  if (location.pathname === "/certify") return certify();
  if (location.pathname.startsWith("/proof/"))
    return publicProof(location.pathname.slice("/proof/".length));
  if (demo && location.pathname === "/demo") return demoFeed();
  return home();
}

load().catch((error) => {
  render("Heron", '<p><a href="/">Return to Heron</a></p>');
  say(error.message, "error");
});
