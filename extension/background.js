importScripts("dist/public-proofs.js");

chrome.runtime.onInstalled.addListener(() => {
  // Clear the automatic panel action from previous unpacked versions.
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined) return;
  // Open during the direct toolbar click that grants activeTab access.
  void chrome.sidePanel.open({ tabId: tab.id });
});
