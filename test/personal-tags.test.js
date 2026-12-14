import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  accountKey,
  assignTags,
  createTag,
  deleteTag,
  initialTagState,
  loadTagState,
  removeTagFromAccount,
  saveTagState,
  TAG_STATE_KEY,
  tagsForAccount,
  updateTag,
} from "../extension/tag-store.js";

function memoryStorage() {
  const values = {};
  return {
    values,
    async get(key) {
      return { [key]: values[key] };
    },
    async set(update) {
      Object.assign(values, structuredClone(update));
    },
  };
}

test("personal tags persist in private extension storage with seeded accounts", async () => {
  const storage = memoryStorage();
  const state = await loadTagState(storage);
  assert.deepEqual(
    Object.values(state.tags).map(({ name }) => name).sort(),
    ["Finance", "Parody", "Sports"],
  );
  assert.equal(Object.keys(state.accounts).length, 3);
  assert.deepEqual(storage.values[TAG_STATE_KEY], state);

  const result = createTag(state, "Local", "#123abc", () => "fixture");
  await saveTagState(result.state, storage);
  assert.deepEqual(await loadTagState(storage), result.state);
});

test("one account can have multiple tags and handle-only assignments require confirmation", () => {
  const state = initialTagState();
  const account = { handle: "town_reporter", name: "Town Reporter" };
  assert.throws(
    () => assignTags(state, account, ["tag-sports"]),
    /Confirm this handle/,
  );
  const tagged = assignTags(
    state,
    account,
    ["tag-sports", "tag-finance"],
    { confirmHandle: true },
  );
  assert.deepEqual(
    tagsForAccount(tagged, account).map(({ name }) => name),
    ["Sports", "Finance"],
  );
});

test("a stable account ID migrates a confirmed handle assignment and survives a handle change", () => {
  const original = { handle: "old_handle", name: "Reporter" };
  let state = assignTags(initialTagState(), original, ["tag-sports"], {
    confirmHandle: true,
  });
  const stable = { id: "account-42", handle: "old_handle", name: "Reporter" };
  state = assignTags(state, stable, ["tag-sports"]);
  assert.equal(state.accounts[accountKey(original)], undefined);
  assert.equal(tagsForAccount(state, { ...stable, handle: "new_handle" })[0].name, "Sports");
});

test("renaming, recoloring, unassigning, and deleting update every lookup", () => {
  const account = { id: "account-7", handle: "birdwatch", name: "Bird Watch" };
  let state = assignTags(initialTagState(), account, ["tag-parody", "tag-sports"]);
  state = updateTag(state, "tag-sports", "Athletics", "#abcdef");
  assert.deepEqual(
    tagsForAccount(state, account).map(({ name, color }) => [name, color]),
    [
      ["Parody", "#a94f8e"],
      ["Athletics", "#abcdef"],
    ],
  );
  state = removeTagFromAccount(state, account, "tag-parody");
  assert.deepEqual(tagsForAccount(state, account).map(({ name }) => name), ["Athletics"]);
  state = deleteTag(state, "tag-sports");
  assert.deepEqual(tagsForAccount(state, account), []);
  assert.equal(state.accounts[accountKey(account)], undefined);
});

test("the manifest loads a namespaced tag script with storage access", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"),
  );
  assert.ok(manifest.permissions.includes("storage"));
  const script = manifest.content_scripts.find(({ js }) =>
    js.includes("dist/tag-content.js"),
  );
  assert.ok(script.matches.includes("https://x.com/*"));
  assert.ok(script.matches.includes("http://localhost:3211/*"));
  const content = await readFile(
    new URL("../extension/tag-content.js", import.meta.url),
    "utf8",
  );
  assert.match(content, /data-heron-personal-tag/);
  assert.doesNotMatch(content, /data-heron-proof/);
});
