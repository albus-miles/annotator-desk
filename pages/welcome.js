document.querySelector("#startButton").addEventListener("click", async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id) {
    await chrome.tabs.remove(tab.id);
  } else {
    window.close();
  }
});
