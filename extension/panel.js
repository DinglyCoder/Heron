import { heronOrigin } from "./config.js";
import { xHosts } from "./post-url.js";

const status = document.querySelector("#status");

document.querySelector("#demo").addEventListener("click", () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL("demo.html") });
});

document.querySelector("#prepare").addEventListener("click", () => {
  void chrome.tabs.create({ url: `${heronOrigin}/` });
});

async function onPosts(kind, done) {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (tab?.id === undefined) {
      status.textContent = "Chrome could not identify the active tab.";
      return;
    }
    if (!tab.url) {
      status.textContent =
        "Chrome has not granted Heron access to this tab. Click Heron's toolbar icon while the X tab is active.";
      return;
    }
    const page = new URL(tab.url);
    const supported =
      (page.protocol === "https:" &&
        xHosts.includes(page.hostname) &&
        !page.port) ||
      (page.origin === heronOrigin && page.pathname === "/demo");
    if (!supported) {
      status.textContent = "Open an X post or the Heron local demo feed.";
      return;
    }
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["dist/post-content.js"],
    });
    await done(await chrome.tabs.sendMessage(tab.id, { kind }));
  } catch {
    status.textContent =
      "Chrome could not run Heron on this tab. Build the extension, reload it, and open it from the toolbar.";
  }
}

document.querySelector("#certify").addEventListener("click", () => {
  void onPosts("heron:select", async (post) => {
    if (!post) {
      status.textContent =
        "Open the published post with the Heron reference on its final line.";
      return;
    }
    const fragment = new URLSearchParams(post);
    await chrome.tabs.create({ url: `${heronOrigin}/certify#${fragment}` });
    status.textContent = "Review the post in the Heron tab to sign it.";
  });
});

document.querySelector("#verify").addEventListener("click", () => {
  status.textContent = "Checking post proofs…";
  void onPosts("heron:verify", (result) => {
    if (result?.busy) return;
    if (!result || result.failed) {
      status.textContent = "Heron could not complete this check. Try again.";
      return;
    }
    status.textContent = result.checked
      ? `Matched ${result.matched} of ${result.checked} marked posts.`
      : "No rendered posts with a Heron proof reference were found.";
  });
});
