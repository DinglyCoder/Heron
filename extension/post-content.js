import { heronOrigin } from "./config.js";
import { getXPostId, isXId } from "./post-url.js";
import {
  hashPostBody,
  receiptMatches,
  splitPostProof,
} from "./proof-format.js";

const cardSelector = 'article[data-testid="tweet"]';
const onDemo = location.origin === heronOrigin && location.pathname === "/demo";

function idFromUrl(href) {
  if (!onDemo) return getXPostId(href);
  const url = new URL(href, location.href);
  const id = url.searchParams.get("postId");
  return url.origin === heronOrigin && url.pathname === "/demo" && isXId(id)
    ? id
    : null;
}

function getCardPost(card, selectedId) {
  const headerTime = card.querySelector(
    '[data-testid="User-Name"] a[href] time',
  );
  let link = headerTime?.closest("a[href]");
  let postId =
    link?.closest(cardSelector) === card ? idFromUrl(link.href) : null;
  if (!postId && selectedId) {
    for (const time of card.querySelectorAll("a[href] time")) {
      const candidate = time.closest("a[href]");
      if (
        candidate.closest(cardSelector) === card &&
        idFromUrl(candidate.href) === selectedId
      ) {
        link = candidate;
        postId = selectedId;
        break;
      }
    }
  }
  const textNode = card.querySelector('[data-testid="tweetText"]');
  if (!postId || textNode?.closest(cardSelector) !== card) return null;
  const text = textNode.innerText;
  const marked = splitPostProof(text);
  return {
    card,
    link,
    postId,
    text,
    body: marked?.body ?? text,
    ...(marked ? { proofId: marked.proofId } : {}),
  };
}

function install() {
  const displayed = new Map();
  let verifying = false;
  let expiryTimer;

  function visiblePosts() {
    const selected = idFromUrl(location.href);
    return Array.from(document.querySelectorAll(cardSelector))
      .filter((card) => !card.parentElement?.closest(cardSelector))
      .map((card) => getCardPost(card, selected))
      .filter(Boolean);
  }

  function removeInvalid() {
    const selected = idFromUrl(location.href);
    for (const [card, badge] of displayed) {
      const current = card.isConnected && getCardPost(card, selected);
      if (
        !current ||
        !badge.element.isConnected ||
        current.text !== badge.text ||
        current.postId !== badge.postId ||
        badge.expiresAt <= Date.now()
      ) {
        badge.element.remove();
        displayed.delete(card);
      }
    }
  }

  function scheduleExpiry() {
    clearTimeout(expiryTimer);
    if (!displayed.size) return;
    const first = Math.min(
      ...Array.from(displayed.values(), (badge) => badge.expiresAt),
    );
    const delay = Math.min(Math.max(0, first - Date.now()), 2_147_483_647);
    expiryTimer = setTimeout(() => {
      removeInvalid();
      scheduleExpiry();
    }, delay);
  }

  async function verifyPosts() {
    if (verifying) return { busy: true };
    verifying = true;
    try {
      removeInvalid();
      const posts = visiblePosts().slice(0, 25);
      for (const badge of displayed.values()) badge.element.remove();
      displayed.clear();
      const states = {
        verified: 0,
        edited: 0,
        expired: 0,
        revoked: 0,
        unavailable: 0,
      };
      const markerReceipts = new Map();
      const lookedUp = await chrome.runtime
        .sendMessage({
          kind: "heron:proofs",
          platform: "x",
          postIds: posts.map(({ postId }) => postId),
        })
        .catch(() => []);
      const byPostId = new Map(
        (Array.isArray(lookedUp) ? lookedUp : []).map((result) => [
          result.postId,
          result,
        ]),
      );
      await Promise.all(
        posts.map(async (post) => {
          let result = byPostId.get(post.postId);
          if (!result?.receipt && post.proofId) {
            if (!markerReceipts.has(post.proofId))
              markerReceipts.set(
                post.proofId,
                chrome.runtime
                  .sendMessage({ kind: "heron:proof", proofId: post.proofId })
                  .catch(() => null),
              );
            const receipt = await markerReceipts.get(post.proofId);
            if (receipt) result = { state: "verified", receipt };
          }
          if (!result?.receipt) {
            states[result?.state ?? "unavailable"]++;
            return;
          }
          if (result.state !== "verified") {
            states[result.state]++;
            return;
          }
          const bodyHash = await hashPostBody(post.body);
          if (!receiptMatches(result.receipt, { ...post, bodyHash })) {
            states.edited++;
            return;
          }
          const current =
            post.card.isConnected &&
            getCardPost(post.card, idFromUrl(location.href));
          if (
            !current ||
            current.text !== post.text ||
            current.postId !== post.postId
          )
            return;
          const badge = document.createElement("a");
          const receiptId = result.receipt.receiptId ?? post.proofId;
          badge.href = `${heronOrigin}/proof/${receiptId}`;
          badge.target = "_blank";
          badge.rel = "noopener noreferrer";
          badge.dataset.heronProof = receiptId;
          badge.textContent =
            result.receipt.assurance === "demo"
              ? "Heron demo proof"
              : "Heron · Human approved";
          badge.title = "View Heron proof for this text";
          badge.style.cssText =
            "display:inline-flex;align-items:center;gap:.35em;margin-inline-start:.4rem;padding:.1em .6em .1em .3em;border-radius:999px;background:#173d4a;color:#fbfcf8;font:600 .75rem/1.4 system-ui,sans-serif;text-decoration:none;white-space:nowrap;vertical-align:middle;box-shadow:0 1px 3px rgba(9,26,36,.3)";
          const mark = document.createElement("span");
          mark.style.cssText =
            "width:.6em;height:.6em;border-radius:50%;background:#87b1ad;box-shadow:0 0 0 2px rgba(255,255,255,.3)";
          badge.prepend(mark);
          current.link.after(badge);
          displayed.set(post.card, {
            element: badge,
            text: post.text,
            postId: post.postId,
            expiresAt: result.receipt.credentialExpiresAt,
          });
          states.verified++;
        }),
      );
      return { checked: posts.length, matched: displayed.size, states };
    } finally {
      scheduleExpiry();
      verifying = false;
    }
  }

  new MutationObserver(removeInvalid).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["href"],
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.kind === "heron:select") {
      const selected = idFromUrl(location.href);
      const post =
        selected &&
        visiblePosts().find(
          ({ postId, proofId }) => postId === selected && proofId,
        );
      reply(post ? { postId: post.postId, text: post.text } : null);
    }
    if (message?.kind === "heron:verify") {
      verifyPosts().then(reply, () => reply({ failed: true }));
      return true;
    }
  });
}

if (!globalThis.heronProofOverlay) {
  globalThis.heronProofOverlay = true;
  install();
}
