import { getXPostId } from "./post-url.js";

const testOrigin = "http://127.0.0.1:3210/";
const post = document.querySelector("#post");
const check = document.querySelector("#check");
const status = document.querySelector("#status");
let postId = null;

async function detectPost() {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    postId = getXPostId(tab?.url);
  } catch {
    postId = null;
  }
  check.disabled = !postId;
  post.classList.toggle("found", Boolean(postId));
  post.textContent = postId
    ? `X post ${postId}`
    : "No X post detected. Open a specific post on X, then click the Heron toolbar icon to grant access to that tab.";
}

async function openTestPage(selectedPostId) {
  const destination = new URL(testOrigin);
  if (selectedPostId) destination.searchParams.set("postId", selectedPostId);
  try {
    await chrome.tabs.create({ url: destination.href });
    status.textContent = "Opened the local test in a new tab.";
  } catch {
    status.textContent =
      "Could not open the local test. Try opening Heron from the X post again.";
  }
}

check.addEventListener("click", async () => {
  await detectPost();
  if (postId) await openTestPage(postId);
});
document
  .querySelector("#open")
  .addEventListener("click", () => openTestPage(null));
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "heron:detect-post") detectPost();
});
chrome.tabs.onActivated.addListener(detectPost);
chrome.tabs.onUpdated.addListener((_tabId, change) => {
  if (change.url || change.status === "complete") detectPost();
});
detectPost();
