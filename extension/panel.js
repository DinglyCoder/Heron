import { getXPostId } from "./post-url.js";

const status = document.querySelector("#status");

document.querySelector("#check").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    const postId = getXPostId(tab?.url);
    if (!postId) {
      status.textContent =
        "Open a specific X post and click the Heron toolbar icon to grant access to that tab.";
      return;
    }
    const destination = new URL("http://127.0.0.1:3210/");
    destination.searchParams.set("postId", postId);
    await chrome.tabs.create({ url: destination.href });
    status.textContent = "Opened the local test in a new tab.";
  } catch {
    status.textContent =
      "Could not open the local test. Try opening Heron from the X post again.";
  }
});
