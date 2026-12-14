import { siteById } from "./site-adapters.js";
import { bindTab, parseInvite } from "./binding.js";
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.hash.slice(1));
const site = siteById(params.get("site")),
  invite = params.get("invite") || "",
  name = params.get("name") || "Agent";
async function find() {
  $("foreground").hidden = true;
  $("find").disabled = true;
  $("tabs").replaceChildren();
  $("status").textContent = "";
  try {
    const origins = site.origins.map((s) => s + "/*");
    if (!(await chrome.permissions.request({ origins })))
      throw Error(`未授权访问 ${site.name}。请允许此网站权限后重试。`);
    const tabs = (await chrome.tabs.query({ url: origins })).filter(
      (t) => t.url && site.origins.includes(new URL(t.url).origin),
    );
    const bindings = await chrome.storage.session.get(
      tabs.map((t) => "t" + t.id),
    );
    for (const t of tabs) {
      const b = document.createElement("button");
      b.type = "button";
      const title = document.createElement("b"),
        hint = document.createElement("small");
      title.textContent = t.title || site.name;
      const old = bindings["t" + t.id];
      hint.textContent =
        new URL(t.url).host +
        (old ? ` · 当前配对 ${old.name}` : " · 连接这个对话");
      b.append(title, hint);
      $("tabs").append(b);
      const switchToChat = async () => {
        await chrome.tabs.update(t.id, { active: true });
        await chrome.windows.update(t.windowId, { focused: true });
      };
      const connect = async (foreground = false) => {
        if (old && !confirm(`此页已配对 ${old.name}，确定重新连接到 ${name}？`))
          return;
        $("find").disabled = true;
        $("tabs").inert = true;
        const show = (text) => {
          $("status").textContent = text;
        };
        const front = $("foreground");
        front.hidden = false;
        front.textContent = "切到所选对话";
        front.disabled = foreground;
        front.onclick = () => switchToChat().catch((e) => show(e.message));
        try {
          if (foreground) {
            show("正在切到已有对话，完成后可回此页查看结果。");
            await switchToChat();
          }
          await bindTab(t.id, invite, t.url, "site", null, show, foreground);
          $("tabs").replaceChildren();
          front.hidden = true;
          $("find").hidden = true;
          $("status").textContent =
            `已配对 ${name}。请保持聊天页打开，回工作台开始协作。`;
        } catch (e) {
          $("status").textContent = e.message;
          front.textContent = "在原对话前台重试";
          front.onclick = () => connect(true);
        } finally {
          front.disabled = false;
          $("find").disabled = false;
          $("tabs").inert = false;
        }
      };
      b.onclick = () => connect();
    }
    $("status").textContent = tabs.length
      ? "请选择要授权给该 Agent 的对话。"
      : `未找到 ${site.name} 标签页。请先打开网站并登录，再刷新对话列表。`;
    $("find").textContent = "刷新对话列表";
  } catch (e) {
    $("status").textContent = e.message;
  } finally {
    $("find").disabled = false;
  }
}
try {
  if (!site) throw Error("未知站点，请从工作台重新打开。");
  parseInvite(invite);
  $("name").textContent = `连接 ${site.name}`;
  $("open").textContent = `打开 ${site.name}`;
  $("open").href = site.home;
  $("info").textContent = `当前 Agent：${name}`;
  $("find").textContent = `查找 ${site.name} 对话`;
  $("find").onclick = find;
  $("find").disabled = false;
} catch (e) {
  $("status").textContent = e.message;
}
