chrome.tabs.onRemoved.addListener((id) =>
  chrome.storage.session.remove("t" + id),
);
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!sender.tab || sender.frameId !== 0) return false;
  (async () => {
    if (msg.action === "open-picker") {
      const source = new URL(sender.url);
      const code = /^(\d{1,5}):([\w-]+)$/.exec(msg.invite || "");
      if (
        source.protocol !== "http:" ||
        !["localhost", "127.0.0.1"].includes(source.hostname) ||
        !code ||
        source.port !== String(Number(code[1]))
      )
        throw Error("请从本机工作台打开标签页选择器。");
      const params = new URLSearchParams({
        invite: msg.invite,
        name: String(msg.name || "Agent").slice(0, 40),
      });
      if (msg.editors === true) params.set("pick", "editor");
      const site = ["deepseek", "doubao"].includes(msg.site) ? msg.site : null;
      if (site) params.set("site", site);
      await chrome.tabs.create({
        url:
          chrome.runtime.getURL(site ? "site.html" : "connect.html") +
          "#" +
          params,
      });
      reply({ ok: true });
      return;
    }
    const k = "t" + sender.tab.id,
      v = (await chrome.storage.session.get(k))[k];
    if (
      !v ||
      (v.documentId && v.documentId !== sender.documentId) ||
      v.mode === "manual" ||
      new URL(sender.url).origin !== v.origin
    )
      throw Error("未绑定");
    if (!["next", "claim", "progress", "reply", "fault"].includes(msg.action))
      throw Error("未知动作");
    const r = await fetch(v.base + "/bridge", {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + v.token,
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(6000),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error);
    reply(d);
  })().catch((e) => reply({ error: e.message }));
  return true;
});
