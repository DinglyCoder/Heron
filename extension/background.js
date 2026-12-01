chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage({ type: "heron:detect-post" }).catch(() => {});
});
