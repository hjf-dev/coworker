// Opening the picker from a loopback workspace requires a real user click.
if (document.querySelector('meta[name="relay-workspace"][content="1"]')) {
  document.documentElement.dataset.relayTabPicker = "auto-v4.2";
  document.documentElement.dataset.relaySitePairing = "1";
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-relay-picker]");
    if (!event.isTrusted || !button || button.disabled) return;
    chrome.runtime
      .sendMessage({
        action: "open-picker",
        invite: button.dataset.relayPicker,
        name: button.dataset.relayAgent,
        editors: button.dataset.relayEditors === "1",
        site: button.dataset.relaySite,
      })
      .then((result) => {
        if (result?.error) window.alert(result.error);
      })
      .catch(() => window.alert("扩展已更新，请刷新工作台后重试。"));
  });
}
