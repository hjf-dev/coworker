import { bindTab, listEditors } from "./binding.js";
import { renderEditorOptions } from "./editor-options.js";
const statusBox = document.querySelector("output");
const bind = document.querySelector("#bind");
const editors = document.querySelector("#editors"),
  options = document.querySelector("#options"),
  code = document.querySelector("#code");
let choice,
  listing = false;
code.oninput = () => {
  choice = null;
  listing = false;
  options.replaceChildren();
  bind.disabled = false;
  editors.textContent = "选择聊天输入框";
  statusBox.textContent = "";
};
editors.onclick = async () => {
  choice = null;
  listing = true;
  bind.disabled = editors.disabled = code.disabled = true;
  options.replaceChildren();
  statusBox.textContent = "正在检测输入框，等待聊天页就绪…";
  try {
    const t = await tab();
    const result = await listEditors(t.id, code.value, t.url);
    statusBox.textContent = result.options.length
      ? "请选择一个输入框。"
      : "等聊天页可以打字后，点击“重新检测输入框”。";
    renderEditorOptions(options, result, (v, label) => {
      choice = v;
      bind.disabled = false;
      statusBox.textContent = `已选中：${label}。点击“授权当前标签页”完成配对。`;
    });
  } catch (e) {
    statusBox.textContent = e.message;
  } finally {
    editors.textContent = "重新检测输入框";
    editors.disabled = code.disabled = false;
  }
};
async function tab() {
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}
bind.onclick = async () => {
  bind.disabled = editors.disabled = code.disabled = true;
  try {
    const t = await tab();
    const old = (await chrome.storage.session.get("t" + t.id))["t" + t.id];
    if (old && !window.confirm(`此标签页已配对 ${old.name}。确定重新配对？`))
      return;
    const { name } = await bindTab(
      t.id,
      code.value,
      t.url,
      choice ? "list" : "auto",
      choice,
    );
    statusBox.textContent =
      "已配对 " + name + "。请保持此页打开，回到工作台查看在线状态。";
  } catch (e) {
    statusBox.textContent = e.message;
  } finally {
    editors.disabled = code.disabled = false;
    bind.disabled = listing && !choice;
  }
};
document.querySelector("#off").onclick = async () => {
  const t = await tab();
  await chrome.storage.session.remove("t" + t.id);
  statusBox.textContent = "已解除绑定。工作台将在 35 秒内更新在线状态。";
};
tab()
  .then(async (t) => {
    const k = "t" + t.id,
      v = (await chrome.storage.session.get(k))[k];
    if (v && t.url && new URL(t.url).origin === v.origin) {
      statusBox.textContent = "已配对：" + v.name;
    }
  })
  .catch((e) => {
    statusBox.textContent = e.message;
  });
