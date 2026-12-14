import { siteForUrl } from "./site-adapters.js";
export function pageMode(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  return siteForUrl(address) || url.origin === "https://chatgpt.com"
    ? "auto"
    : "generic";
}
export function parseInvite(invite) {
  const m = /^(\d{1,5}):([\w-]+)$/.exec(invite.trim());
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 65535)
    throw Error("请输入工作台提供的完整配对码。");
  return { base: `http://127.0.0.1:${Number(m[1])}`, code: m[2] };
}
// Keep this clock in the extension page: a background chat can suspend its timers.
function budget(ms, message) {
  const end = Date.now() + ms;
  return async function run(operation) {
    const left = end - Date.now();
    if (left <= 0) throw Error(message);
    let timer;
    try {
      const out = await Promise.race([
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error(message)), left);
        }),
        operation(),
      ]);
      if (Date.now() >= end) throw Error(message);
      return out;
    } finally {
      clearTimeout(timer);
    }
  };
}
const readBudget = () =>
  budget(
    15000,
    "读取所选聊天页超时（15 秒），未配对。请切回原对话，点击打字框，再回到这里重试。",
  );
async function prepare(tabId, invite, expectedUrl, read) {
  const t = await read(() => chrome.tabs.get(tabId));
  const supported = pageMode(t.url);
  if (!supported) throw Error("请选择普通 HTTP 或 HTTPS 网页。");
  const mode = supported;
  if (t.url !== expectedUrl || (t.pendingUrl && t.pendingUrl !== t.url))
    throw Error("标签页已跳转，请重新选择。");
  const url = new URL(t.url);
  if (
    siteForUrl(t.url)?.id === "deepseek" &&
    /^\/(sign_in|sign_up)(\/|$)/.test(url.pathname)
  )
    throw Error(
      "当前是 DeepSeek 登录页，请先在原标签页进入对话，再刷新对话列表。",
    );
  if (t.discarded || t.frozen)
    throw Error(
      "浏览器已暂停这个标签页。请先切回原对话，点击聊天输入框，再重新连接。",
    );
  const { base, code } = parseInvite(invite);
  if ([base, base.replace("127.0.0.1", "localhost")].includes(url.origin))
    throw Error("请选择聊天页，不要选择工作台本身。");
  // Check injection permission before consuming the one-time code.
  const target = { tabId };
  const [probe] = await read(() =>
    chrome.scripting.executeScript({
      target,
      injectImmediately: true,
      func: () => location.href,
    }),
  );
  if (probe?.result !== expectedUrl) throw Error("标签页已跳转，请重新选择。");
  const documentTarget = { tabId, documentIds: [probe.documentId] };
  await read(() =>
    chrome.scripting.executeScript({
      target: documentTarget,
      injectImmediately: true,
      func: (site) => {
        globalThis.__relaySite = site;
      },
      args: [siteForUrl(expectedUrl) ?? null],
    }),
  );
  await read(() =>
    chrome.scripting.executeScript({
      target: documentTarget,
      injectImmediately: true,
      files: ["composer.js"],
    }),
  );
  return { t, mode, url, base, code, documentTarget };
}
export async function listEditors(tabId, invite, expectedUrl) {
  const read = readBudget();
  const { documentTarget } = await prepare(tabId, invite, expectedUrl, read);
  // Hydration can mount the composer after the first scan. Keep the document
  // pinned and stop as soon as choices exist so a later scan cannot reset a pick.
  let result;
  for (const delay of [0, 250, 500, 1000, 1500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const [r] = await read(() =>
      chrome.scripting.executeScript({
        target: documentTarget,
        injectImmediately: true,
        func: () => {
          const c = globalThis.__relayComposer,
            r = c.list();
          if (!r.options.length) r.error += "\n检测信息：" + c.diagnostics();
          return r;
        },
      }),
    );
    if (!r?.result) throw Error("无法读取输入框列表。请刷新聊天页后重试。");
    result = { ...r.result, documentId: r.documentId };
    if (result.options.length) break;
  }
  return result;
}
export async function bindTab(
  tabId,
  invite,
  expectedUrl,
  method = "auto",
  choice = null,
  progress = () => {},
  confirmFocus = false,
) {
  let read = readBudget();
  progress("正在读取所选标签页（检查限时 15 秒）…");
  const { t, mode, url, base, code, documentTarget } = await prepare(
    tabId,
    invite,
    expectedUrl,
    read,
  );
  const profileKey = "selectors:" + url.origin;
  let selectors =
    method === "site"
      ? null
      : (await read(() => chrome.storage.local.get(profileKey)))[profileKey] ||
        null;
  if (method === "list") {
    if (
      !choice ||
      choice.documentId !== documentTarget.documentIds[0] ||
      !choice.key?.startsWith("@tab:")
    )
      throw Error("标签页已更新，请重新选择聊天输入框。");
    const [r] = await read(() =>
      chrome.scripting.executeScript({
        target: documentTarget,
        injectImmediately: true,
        func: (key) => {
          const c = globalThis.__relayComposer;
          const { box } = c.scan(key);
          return box ? c.keyFor(box) : null;
        },
        args: [choice.key],
      }),
    );
    if (!r?.result) throw Error("所选输入框已变化，请刷新输入框列表。");
    selectors = { ...selectors, editor: r.result };
  }
  if (method === "editor" || method === "calibrate") {
    progress("请在所选聊天页中指认控件。");
    await chrome.windows.update(t.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    await chrome.scripting.executeScript({
      target: documentTarget,
      func: (only) => {
        globalThis.__relayEditorOnly = only;
      },
      args: [method === "editor"],
    });
    const [picked] = await chrome.scripting.executeScript({
      target: documentTarget,
      files: ["calibrate.js"],
    });
    if (!picked?.result) throw Error("标定已取消，未更改配对。");
    selectors =
      method === "editor"
        ? { ...selectors, editor: picked.result.editor }
        : picked.result;
    read = readBudget();
  }
  progress("已读取标签页，正在识别聊天输入框…");
  let check;
  for (const delay of [0, 300, 600, 1000, 1500, 2000, 2500, 3000]) {
    if (delay) await read(() => new Promise((r) => setTimeout(r, delay)));
    const [probe] = await read(() =>
      chrome.scripting.executeScript({
        target: documentTarget,
        injectImmediately: true,
        func: (saved, focusedRetry) => {
          const c = globalThis.__relayComposer,
            { box, error, login } = c.scan(saved, focusedRetry);
          return box
            ? { ready: true, editor: c.keyFor(box, focusedRetry) }
            : { ready: false, error, login: !!login, info: c.diagnostics() };
        },
        args: [selectors?.editor ?? null, method === "site" && confirmFocus],
      }),
    );
    check = probe?.result;
    if (!check || check.ready || check.login) break;
  }
  if (!check?.ready)
    throw Error(
      check
        ? check.error + "\n检测信息：" + check.info
        : "网页未返回输入框检查结果。请切回原对话再重试。",
    );
  if (method === "site") selectors = { editor: check.editor };
  if ((await read(() => chrome.tabs.get(tabId))).url !== expectedUrl)
    throw Error("聊天页已跳转，请重新选择。");
  progress("已找到输入框，正在与本机工作台配对…");
  const r = await fetch(base + "/pair", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(6000),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  if (!["auto", "site"].includes(method)) {
    const persistent = { ...selectors };
    if (persistent.editor?.startsWith("@tab:")) delete persistent.editor;
    await chrome.storage.local.set({ [profileKey]: persistent });
  }
  const key = "t" + tabId;
  await chrome.storage.session.set({
    [key]: {
      base,
      token: d.token,
      origin: url.origin,
      name: d.name,
      mode,
      documentId: documentTarget.documentIds[0],
    },
  });
  progress("本机已接受配对，正在启用聊天页…");
  const activate = budget(
    8000,
    "启用聊天页超时，本次连接未完成。请在工作台重新生成配对码。",
  );
  try {
    const now = await activate(() => chrome.tabs.get(tabId));
    if (now.url !== t.url)
      throw Error("标签页已经跳转，请重新生成配对码再连接。");
    await activate(() =>
      chrome.scripting.executeScript({
        target: documentTarget,
        injectImmediately: true,
        func: (profile) => {
          globalThis.__relaySelectors = profile;
        },
        args: [selectors],
      }),
    );
    await activate(() =>
      chrome.scripting.executeScript({
        target: documentTarget,
        injectImmediately: true,
        files: ["page.js"],
      }),
    );
  } catch (e) {
    await chrome.storage.session.remove(key);
    throw Error(e.message + " 请回到工作台重新生成配对码。");
  }
  return { name: d.name, mode };
}
