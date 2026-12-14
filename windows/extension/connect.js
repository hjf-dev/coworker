import { pageMode, bindTab, parseInvite, listEditors } from "./binding.js";
import { renderEditorOptions } from "./editor-options.js";
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.hash.slice(1));
const invite = params.get("invite") || "";
const name = params.get("name") || "Agent";
const direct = params.get("pick") === "editor";
if (direct) {
  $("h1").textContent = "选择聊天输入框";
  document.title = "Relay · 选择聊天输入框";
}
let base,
  selected,
  tabs = [],
  bindings = {};
let choice,
  listMode = false;
function clearChoices() {
  choice = null;
  listMode = false;
  $("#choices").hidden = true;
  $("#editors").textContent = "选择聊天输入框";
  $("#options").replaceChildren();
  $("#connect").disabled = false;
}
$("#method").onchange = clearChoices;
try {
  base = parseInvite(invite).base;
  $("#agent").textContent = `正在连接 ${name} · ${base}`;
} catch (e) {
  $("#status").textContent = e.message;
  $("#list").disabled = true;
}
function render() {
  clearChoices();
  selected = undefined;
  $("#confirmation").hidden = true;
  const query = $("#search").value.trim().toLowerCase();
  const container = $("#tabs");
  container.replaceChildren();
  for (const tab of tabs) {
    const host = new URL(tab.url).host;
    if (!(host + " " + tab.title).toLowerCase().includes(query)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    const title = document.createElement("b");
    title.textContent = tab.title || host;
    const hint = document.createElement("small");
    const old = bindings["t" + tab.id];
    const auto = pageMode(tab.url) === "auto";
    hint.textContent = [
      host,
      auto ? "自动对话 · 内置适配" : "自动对话 · 通用适配",
      old && `已配对 ${old.name}`,
    ]
      .filter(Boolean)
      .join(" · ");
    button.append(title, hint);
    button.onclick = () => {
      clearChoices();
      selected = tab;
      for (const sibling of container.children)
        sibling.setAttribute("aria-pressed", String(sibling === button));
      $("#selection").textContent =
        `将“${title.textContent}”连接到 ${name}。` +
        "授权后，扩展会在所选聊天页发送共享任务并回传新回复。无法识别时可标定控件。" +
        (old ? ` 原有的 ${old.name} 配对会被替换。` : "");
      $("#confirmation").hidden = false;
      $("#mode").hidden = false;
      $("#method").value = "auto";
      $("#confirmation").scrollIntoView({ block: "nearest" });
      if (direct) connect(true);
    };
    container.append(button);
  }
  $("#status").textContent = container.children.length
    ? ""
    : tabs.length
      ? "没有匹配的网页。请更换关键词。"
      : "没有可选的网页。请先打开聊天页，再刷新列表。";
}
$("#search").oninput = render;
$("#list").onclick = async () => {
  $("#list").disabled = true;
  tabs = [];
  render();
  try {
    if (!(await chrome.permissions.request({ permissions: ["tabs"] })))
      throw Error(
        "未授权列出标签页。也可在目标网页打开 Relay 扩展，输入工作台配对码。",
      );
    const excluded = [base, base.replace("127.0.0.1", "localhost")];
    tabs = (await chrome.tabs.query({})).filter(
      (t) => pageMode(t.url) && !excluded.includes(new URL(t.url).origin),
    );
    bindings = await chrome.storage.session.get(tabs.map((t) => "t" + t.id));
    $("#filter").hidden = false;
    $("#list").textContent = "刷新标签页列表";
    render();
  } catch (e) {
    $("#status").textContent = e.message;
  } finally {
    $("#list").disabled = false;
  }
};
async function connect(listOnly) {
  const t = selected;
  if (!t) return;
  const method = listMode && !listOnly ? "list" : $("#method").value;
  $("#method").disabled = true;
  $("#connect").disabled = $("#list").disabled = $("#search").disabled = true;
  $("#tabs").inert = true;
  $("#editors").disabled = true;
  $("#choices").disabled = true;
  let paired = false;
  try {
    if (
      !(await chrome.permissions.request({
        origins: [
          new URL(t.url).protocol + "//" + new URL(t.url).hostname + "/*",
        ],
      }))
    )
      throw Error("未授权该站点的自动接力。也可在目标标签页使用配对码。");
    if (listOnly) {
      clearChoices();
      listMode = true;
      $("#connect").disabled = true;
      $("#method").value = "auto";
      $("#choices").hidden = false;
      $("#options").textContent = "正在检测输入框，等待聊天页就绪…";
      $("#status").textContent = "";
      const result = await listEditors(t.id, invite, t.url);
      $("#editors").textContent = "重新检测输入框";
      $("#status").textContent = result.options.length
        ? "请选择一个输入框。"
        : "等聊天页可以打字后，点击“重新检测输入框”。";
      renderEditorOptions($("#options"), result, (v, label) => {
        choice = v;
        $("#connect").disabled = false;
        $("#status").textContent =
          `已选中：${label}。点击“授权此标签页”完成配对。`;
      });
      $("#choices").scrollIntoView({ block: "nearest" });
      return;
    }
    $("#status").textContent =
      method === "auto" || method === "list"
        ? "正在检查所选网页的聊天输入框…"
        : "请在所选聊天页中指认控件。";
    const binding = await bindTab(
      t.id,
      invite,
      t.url,
      method,
      choice,
      (text) => {
        $("#status").textContent = text;
      },
    );
    paired = true;
    $("#confirmation").hidden = $("#filter").hidden = true;
    $("#tabs").replaceChildren();
    $("#status").textContent =
      `已配对 ${binding.name}。请保持聊天标签页打开，回到工作台查看“标签页在线”并开始协作。`;
  } catch (e) {
    $("#status").textContent = e.message;
    if (listOnly && listMode && !choice) {
      $("#options").textContent = "未能获取输入框列表。";
      $("#editors").textContent = "重新检测输入框";
    }
  } finally {
    if (!paired) {
      $("#editors").disabled = $("#choices").disabled = false;
      $("#method").disabled = false;
      $("#connect").disabled =
        $("#list").disabled =
        $("#search").disabled =
          false;
      $("#tabs").inert = false;
      $("#connect").disabled = listMode && !choice;
    }
  }
}
$("#connect").onclick = () => connect(false);
$("#editors").onclick = () => connect(true);
