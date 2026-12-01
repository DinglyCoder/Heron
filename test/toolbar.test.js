import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

test("the toolbar click opens the panel directly for the clicked tab", async () => {
  const calls = [];
  let onInstalled;
  let onClicked;
  const chrome = {
    runtime: {
      onInstalled: { addListener: (listener) => (onInstalled = listener) },
    },
    action: {
      onClicked: { addListener: (listener) => (onClicked = listener) },
    },
    sidePanel: {
      setPanelBehavior: ({ openPanelOnActionClick }) =>
        calls.push(["setPanelBehavior", openPanelOnActionClick]),
      open: ({ tabId }) => calls.push(["open", tabId]),
    },
  };
  const worker = await readFile(
    new URL("../extension/background.js", import.meta.url),
    "utf8",
  );
  runInNewContext(worker, { chrome, importScripts() {} });

  onInstalled();
  onClicked({});
  onClicked({ id: 42 });

  // The side-panel call must happen before the action listener returns.
  assert.deepEqual(calls, [
    ["setPanelBehavior", false],
    ["open", 42],
  ]);
});
