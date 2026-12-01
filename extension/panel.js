import { heronOrigin } from "./config.js";
import { xHosts } from "./post-url.js";

const status = document.querySelector("#status");

function say(message, tone = "") {
  status.textContent = message;
  status.dataset.tone = tone;
}

chrome.tabs.onActivated.addListener(() => say(""));
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (tab.active && change.status === "loading") say("");
});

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
      say("Chrome could not identify the active tab.", "error");
      return;
    }
    if (!tab.url) {
      say(
        "Chrome has not granted Heron access to this tab. Click Heron's toolbar icon while the X tab is active.",
        "error",
      );
      return;
    }
    const page = new URL(tab.url);
    const supported =
      (page.protocol === "https:" &&
        xHosts.includes(page.hostname) &&
        !page.port) ||
      (page.origin === heronOrigin && page.pathname === "/demo");
    if (!supported) {
      say("Open an X post or the Heron local demo feed.", "error");
      return;
    }
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["dist/post-content.js"],
    });
    await done(await chrome.tabs.sendMessage(tab.id, { kind }));
  } catch {
    say(
      "Chrome could not run Heron on this tab. Build the extension, reload it, and open it from the toolbar.",
      "error",
    );
  }
}

document.querySelector("#certify").addEventListener("click", () => {
  void onPosts("heron:select", async (post) => {
    if (!post) {
      say(
        "Open the published post with the Heron reference on its final line.",
        "error",
      );
      return;
    }
    const fragment = new URLSearchParams(post);
    await chrome.tabs.create({ url: `${heronOrigin}/certify#${fragment}` });
    say("Review the post in the Heron tab to sign it.", "success");
  });
});

document.querySelector("#verify").addEventListener("click", () => {
  say("Checking post proofs…");
  void onPosts("heron:verify", (result) => {
    if (result?.busy) return;
    if (!result || result.failed) {
      say("Heron could not complete this check. Try again.", "error");
      return;
    }
    say(
      result.checked
        ? `Matched ${result.matched} of ${result.checked} marked posts.`
        : "No rendered posts with a Heron proof reference were found.",
      result.matched ? "success" : "",
    );
  });
});
