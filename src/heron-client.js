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
  if (!response.ok)
    throw new Error(data.error || "Heron could not complete this request.");
  return data;
}

const steps = ["Passkey", "Personhood", "Prepare", "Publish on X", "Certify"];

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
  app.innerHTML = `${progress}<${titleTag}></${titleTag}>${markup}<p role="status"></p>`;
  find(titleTag).textContent = title;
}

function say(message, tone = "") {
  const status = find('[role="status"]');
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
  render(
    "Prepare a post proof",
    `<p>${demo ? "Write a sample in the local demo feed or compose a post on X." : "Write your post on X."} Add the reference on its own final line, publish, then select <strong>Certify this post</strong> in Heron.</p>
    <button id="prepare">Prepare proof</button><div id="reference" hidden>
    <pre id="marker"></pre><button id="copy" class="secondary">Copy reference</button></div>
    ${demo ? '<p><a href="/demo" target="_blank" rel="noopener">Open the local demo feed</a></p>' : ""}`,
    2,
  );
  if (demo) say("Test credential active.", "success");
  action("#prepare", async () => {
    const { proofId } = await api("/prepare", {});
    find("#marker").textContent = `heron:${proofId}`;
    find("#reference").hidden = false;
    find("#prepare").textContent = "Prepare another proof";
    find("#prepare").classList.add("secondary");
    setStep(3);
    say("The reference is reserved for 30 minutes.");
  });
  action("#copy", async () => {
    await navigator.clipboard.writeText(find("#marker").textContent);
    say("Copied proof reference.", "success");
  });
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
  const { receipt, signature, active } = await api(`/proof/${proofId}`);
  const title =
    receipt.assurance === "demo" ? "Heron demo proof" : "Heron post proof";
  render(
    title,
    `<p id="result" class="verdict"></p><dl class="meta"><dt>X post ID</dt><dd><code id="post-id"></code></dd><dt>Certified</dt><dd id="issued"></dd><dt>Credential</dt><dd id="assurance"></dd></dl>
    <p><a id="x-link" rel="noopener noreferrer" target="_blank">Open post on X</a> <a id="chain-link" rel="noopener noreferrer" target="_blank" hidden>View personhood attestation</a></p>
    <details><summary>Signed receipt</summary><pre id="receipt"></pre><a id="json" rel="noopener" target="_blank">Open proof JSON</a></details>
    <h2>Check the published text</h2><label for="permalink">X post URL</label><input id="permalink" type="url">
    <label for="published">Full published text, including the proof reference</label><textarea id="published" rows="4"></textarea>
    <button id="compare">Compare with receipt</button>`,
  );
  find("#result").textContent = active
    ? "Receipt signature is valid and the credential is active."
    : "Receipt signature is valid. The credential is inactive.";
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
  action("#compare", async () => {
    const pasted = splitPostProof(find("#published").value);
    const postId = getXPostId(find("#permalink").value);
    const match =
      pasted &&
      receiptMatches(receipt, {
        ...pasted,
        postId,
        bodyHash: await hashPostBody(pasted.body),
      });
    say(
      match && active
        ? "The reference, post ID, and text match this active receipt."
        : "The supplied post does not match an active receipt.",
      match && active ? "success" : "error",
    );
  });
}

function demoFeed() {
  render(
    "Local demo feed",
    `<p>Publish a sample here to exercise Heron without X. Include your proof reference on the final line.</p>
    <label for="sample">Sample post</label><textarea id="sample" rows="4">I signed this sample with Heron.</textarea>
    <button id="publish">Publish sample</button><div id="posts"></div>`,
  );
  action("#publish", () => {
    const sample = find("#sample").value;
    if (!sample.trim()) throw new Error("Enter some text first.");
    const random = crypto.getRandomValues(new Uint32Array(2));
    const postId = (
      1800000000000000000n +
      (((BigInt(random[0]) << 32n) | BigInt(random[1])) % 100000000000000000n)
    ).toString();
    find("#posts").innerHTML =
      '<article data-testid="tweet"><div data-testid="User-Name"><strong>Demo author</strong> <a><time>Just now</time></a></div><p data-testid="tweetText"></p></article>';
    find("article a").href = `/demo?postId=${postId}`;
    find('[data-testid="tweetText"]').textContent = sample;
    history.replaceState(null, "", `/demo?postId=${postId}`);
    say(
      "Published locally. Open Heron from the toolbar to certify this post.",
      "success",
    );
  });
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
