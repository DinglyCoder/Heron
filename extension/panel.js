import { heronOrigin } from "./config.js";
import { xHosts } from "./post-url.js";
import {
  accountKey,
  assignTags,
  createTag,
  deleteTag as deleteTagDefinition,
  loadTagState,
  removeTagFromAccount,
  saveTagState,
  SEEDED_ACCOUNTS,
  tagsForAccount,
  updateTag,
} from "./tag-store.js";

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
        "Open a legacy post with a Heron reference on its final line.",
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
    const stateSummary = Object.entries(result.states ?? {})
      .filter(([, count]) => count)
      .map(([state, count]) => `${count} ${state}`)
      .join(" · ");
    say(
      result.checked
        ? `Checked ${result.checked} posts: ${stateSummary || "no proofs available"}.`
        : "No rendered posts were found.",
      result.matched === result.checked && result.checked ? "success" : "",
    );
  });
});

const tagWorkspace = document.querySelector("#tag-workspace");
const assignView = document.querySelector("#assign-view");
const manageView = document.querySelector("#manage-view");
const accountChoice = document.querySelector("#account-choice");
const checks = document.querySelector("#tag-checks");
const confirmRow = document.querySelector("#handle-confirm-row");
const confirmHandle = document.querySelector("#handle-confirm");
let tagState;
let accountChoices = [];
let chosenTagIds = new Set();

function accountLabel(account) {
  return `${account.name}${account.handle ? ` (@${account.handle})` : ""}`;
}

function showTagView(view) {
  tagWorkspace.hidden = false;
  assignView.hidden = view !== assignView;
  manageView.hidden = view !== manageView;
}

async function currentTagAccount() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url) return null;
  const page = new URL(tab.url);
  const supported =
    (page.protocol === "https:" && xHosts.includes(page.hostname) && !page.port) ||
    (page.origin === heronOrigin && page.pathname === "/demo") ||
    page.href === chrome.runtime.getURL("demo.html");
  if (!supported) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, { kind: "heron:tag:current" });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["dist/tag-content.js"],
      });
      return await chrome.tabs.sendMessage(tab.id, { kind: "heron:tag:current" });
    } catch {
      return null;
    }
  }
}

async function refreshTagBadges() {
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined)
      void chrome.tabs.sendMessage(tab.id, { kind: "heron:tag:refresh" }).catch(() => {});
  }
}

function selectedAccount() {
  return accountChoices[Number(accountChoice.value)] ?? null;
}

function renderTagChecks(reset = false) {
  const account = selectedAccount();
  if (!account) return;
  if (reset) chosenTagIds = new Set(tagsForAccount(tagState, account).map(({ id }) => id));
  checks.replaceChildren();
  for (const tag of Object.values(tagState.tags).sort((a, b) => a.name.localeCompare(b.name))) {
    const label = document.createElement("label");
    label.className = "tag-check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = chosenTagIds.has(tag.id);
    input.addEventListener("change", () => {
      if (input.checked) chosenTagIds.add(tag.id);
      else chosenTagIds.delete(tag.id);
    });
    const dot = document.createElement("span");
    dot.className = "tag-dot";
    dot.style.setProperty("--tag-color", tag.color);
    label.append(input, dot, document.createTextNode(tag.name));
    checks.append(label);
  }
  confirmRow.hidden = Boolean(account.id);
  confirmHandle.checked = Boolean(account.id);
}

async function openAssignment() {
  tagState = await loadTagState();
  const current = await currentTagAccount();
  accountChoices = [];
  if (current) accountChoices.push(current);
  for (const seed of SEEDED_ACCOUNTS)
    if (!accountChoices.some((account) => accountKey(account) === accountKey(seed)))
      accountChoices.push(seed);
  accountChoice.replaceChildren();
  accountChoices.forEach((account, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${current === account ? "Current: " : "Demo: "}${accountLabel(account)}`;
    accountChoice.append(option);
  });
  showTagView(assignView);
  renderTagChecks(true);
}

function accountListForTag(tagId) {
  return Object.entries(tagState.assignments)
    .filter(([, tagIds]) => tagIds.includes(tagId))
    .map(([key]) => tagState.accounts[key])
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function renderManagedTags() {
  const container = document.querySelector("#managed-tags");
  container.replaceChildren();
  const tags = Object.values(tagState.tags).sort((a, b) => a.name.localeCompare(b.name));
  if (!tags.length) {
    const empty = document.createElement("p");
    empty.textContent = "No personal tags yet.";
    container.append(empty);
    return;
  }
  for (const tag of tags) {
    const card = document.createElement("div");
    card.className = "managed-tag";
    const header = document.createElement("header");
    const dot = document.createElement("span");
    dot.className = "tag-dot";
    dot.style.setProperty("--tag-color", tag.color);
    const title = document.createElement("strong");
    title.textContent = tag.name;
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "secondary";
    edit.textContent = "Rename / color";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Delete";
    header.append(dot, title, edit, remove);
    const accounts = document.createElement("ul");
    accounts.className = "account-list";
    for (const account of accountListForTag(tag.id)) {
      const row = document.createElement("li");
      row.className = "account-row";
      const label = document.createElement("span");
      label.textContent = accountLabel(account);
      const unassign = document.createElement("button");
      unassign.type = "button";
      unassign.className = "secondary";
      unassign.textContent = "Remove";
      unassign.addEventListener("click", async () => {
        tagState = removeTagFromAccount(tagState, account, tag.id);
        await saveTagState(tagState);
        renderManagedTags();
        await refreshTagBadges();
      });
      row.append(label, unassign);
      accounts.append(row);
    }
    if (!accounts.childElementCount) {
      const row = document.createElement("li");
      row.className = "account-row";
      row.textContent = "Not assigned to an account.";
      accounts.append(row);
    }
    edit.addEventListener("click", () => {
      const form = document.createElement("form");
      form.className = "inline-fields";
      const name = document.createElement("input");
      name.type = "text";
      name.maxLength = 24;
      name.value = tag.name;
      name.setAttribute("aria-label", "Tag name");
      const color = document.createElement("input");
      color.type = "color";
      color.value = tag.color;
      color.setAttribute("aria-label", "Tag color");
      const save = document.createElement("button");
      save.textContent = "Save";
      form.append(name, color, save);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
          tagState = updateTag(tagState, tag.id, name.value, color.value);
          await saveTagState(tagState);
          renderManagedTags();
          await refreshTagBadges();
          say("Tag updated everywhere.", "success");
        } catch (error) {
          say(error.message, "error");
        }
      });
      card.insertBefore(form, accounts);
      name.focus();
      edit.disabled = true;
    });
    remove.addEventListener("click", async () => {
      tagState = deleteTagDefinition(tagState, tag.id);
      await saveTagState(tagState);
      renderManagedTags();
      await refreshTagBadges();
      say("Tag deleted and its badges removed.", "success");
    });
    card.append(header, accounts);
    container.append(card);
  }
}

document.querySelector("#tag-account").addEventListener("click", () => {
  openAssignment().catch((error) => say(error.message, "error"));
});

document.querySelector("#manage-tags").addEventListener("click", async () => {
  tagState = await loadTagState();
  showTagView(manageView);
  renderManagedTags();
});

accountChoice.addEventListener("change", () => renderTagChecks(true));

document.querySelector("#create-tag").addEventListener("click", async () => {
  try {
    const result = createTag(
      tagState,
      document.querySelector("#new-tag-name").value,
      document.querySelector("#new-tag-color").value,
    );
    tagState = result.state;
    chosenTagIds.add(result.tag.id);
    await saveTagState(tagState);
    document.querySelector("#new-tag-name").value = "";
    renderTagChecks();
    say("Tag created. Save the account tags to apply it.", "success");
  } catch (error) {
    say(error.message, "error");
  }
});

document.querySelector("#save-account-tags").addEventListener("click", async () => {
  try {
    const account = selectedAccount();
    tagState = assignTags(tagState, account, [...chosenTagIds], {
      confirmHandle: confirmHandle.checked,
    });
    await saveTagState(tagState);
    await refreshTagBadges();
    say(`Personal tags saved for ${accountLabel(account)}.`, "success");
  } catch (error) {
    say(error.message, "error");
  }
});
