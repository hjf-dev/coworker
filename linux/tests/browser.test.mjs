import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import path from "node:path";
import { fixture } from "./support.mjs";

const launch = () =>
  chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
test("desktop and mobile workspace: add third agent, run real manual relay and reopen session", async (t) => {
  const f = await fixture(t);
  const b = await launch();
  t.after(() => b.close());
  const page = await b.newPage({ viewport: { width: 1280, height: 850 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(f.base + '/?legacy=1');
  await page.getByRole("button", { name: "添加 Agent", exact: true }).click();
  const dlg = page.locator("dialog");
  await dlg.getByRole("button", { name: "Cursor", exact: true }).click();
  await dlg.getByLabel("接入方式").selectOption("manual");
  await dlg.getByRole("button", { name: "加入工作台" }).click();
  await page.getByRole("heading", { name: "Cursor" }).waitFor();
  const cursorCard = page
    .locator("article.channel")
    .filter({ has: page.getByRole("heading", { name: "Cursor" }) });
  await cursorCard.getByRole("button", { name: "连接 Cursor" }).click();
  await page.getByRole("heading", { name: "连接 Cursor" }).waitFor();
  await page.getByRole("button", { name: /浏览器标签页/ }).waitFor();
  await page.getByRole("button", { name: "关闭" }).click();
  await page.getByRole("textbox", { name: "共享任务" }).fill("检查项目说明");
  await page.getByRole("button", { name: "开始协作" }).click();
  await page.getByRole("heading", { name: "连接 Codex" }).waitFor();
  assert.equal((await f.state()).runs.length, 0);
  await page.getByRole("button", { name: "关闭" }).click();
  await page.getByLabel("仅自动对话").uncheck();
  await page.getByRole("button", { name: "开始协作" }).click();
  for (const [i, name] of ["Codex", "Trae", "Cursor"].entries()) {
    await page.getByRole("button", { name: "交接任务" }).click();
    const input = dlg.getByLabel("发给 " + name + " 的任务");
    if (i) assert.match(await input.inputValue(), new RegExp("reply " + i));
    await dlg
      .getByPlaceholder("粘贴原软件的完整回答…")
      .fill("reply " + (i + 1));
    await dlg.getByRole("button", { name: "提交并交接" }).click();
  }
  await page.getByRole("button", { name: "查看记录" }).click();
  assert.match(await dlg.innerText(), /reply 3/);
  await dlg.getByRole("button", { name: "关闭" }).click();
  await page.reload();
  await page.getByRole("button", { name: "查看记录" }).waitFor();
  assert.equal((await f.state()).runs[0].messages.length, 3);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "打开导航" }).click();
  await page.getByRole("button", { name: "Agent 管理", exact: true }).click();
  await page.getByRole("heading", { name: "参与顺序" }).waitFor();
  await page.getByRole("button", { name: "移除 Cursor" }).click();
  await page.getByRole("button", { name: "确认移除" }).click();
  await page
    .getByText("Cursor", { exact: true })
    .waitFor({ state: "detached" });
  assert.equal(
    (await f.state()).agents.some((a) => a.name === "Cursor"),
    false,
  );
  assert.equal((await f.state()).runs[0].messages.length, 3);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  assert.deepEqual(errors, []);
});
test("web page adapter waits for a new completed reply and never returns old messages", async (t) => {
  const b = await launch();
  t.after(() => b.close());
  const p = await b.newPage();
  const out = [],
    progress = [];
  await p.route("https://chatgpt.com/**", (r) =>
    r.fulfill({
      body: '<textarea id="prompt-textarea"></textarea><button data-testid="send-button">Send</button><article><div data-message-author-role="assistant">old private message</div></article>',
      contentType: "text/html",
    }),
  );
  await p.goto("https://chatgpt.com/c/fixture");
  await p.exposeFunction("relayTransport", (m) => {
    if (m.action === "next")
      return { turn: "test:0:1", prompt: "new shared task" };
    if (m.action === "claim") return { ok: true, reportsProgress: true };
    if (m.action === "progress") progress.push(m);
    else out.push(m);
    return { ok: true };
  });
  await p.evaluate(() => {
    window.chrome = { runtime: { sendMessage: window.relayTransport } };
    document.querySelector("button").onclick = () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div data-message-author-role="user">new shared task</div>',
      );
      const a = document.createElement("article");
      a.innerHTML = '<div data-message-author-role="assistant">pending</div>';
      document.body.append(a);
      setTimeout(() => {
        a.firstChild.textContent = "new complete answer";
        a.insertAdjacentHTML(
          "beforeend",
          '<button data-testid="copy-turn-action-button">Copy</button>',
        );
      }, 1500);
    };
  });
  await p.addScriptTag({ path: "extension/composer.js" });
  await p.addScriptTag({ path: "extension/page.js" });
  await p.waitForFunction(
    () => document.querySelector("textarea").value === "new shared task",
  );
  await p.waitForTimeout(2300);
  assert.equal(out.length, 0);
  assert.equal(progress[0]?.phase, "posted");
  assert.ok(progress.some((v) => v.phase === "streaming"));
  await p.waitForTimeout(4500);
  assert.deepEqual(out, [
    { action: "reply", turn: "test:0:1", text: "new complete answer" },
  ]);
  assert.doesNotMatch(JSON.stringify(progress), /old private message/);
});

test("Chromium loads the unpacked MV3 extension and pairs its service worker over loopback", async (t) => {
  const f = await fixture(t);
  const a = f.ctx.project.agents[0];
  await f.post("agent", { ...a, type: "web" });
  const { invite } = await f.post("invite", { id: a.id });
  const ext = path.resolve("extension");
  const ctx = await chromium.launchPersistentContext(
    path.join(f.tmp, "browser-profile"),
    {
      executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        "--no-sandbox",
        `--disable-extensions-except=${ext}`,
        `--load-extension=${ext}`,
      ],
    },
  );
  try {
    const w =
      ctx.serviceWorkers()[0] ||
      (await ctx.waitForEvent("serviceworker", { timeout: 5000 }));
    const result = await w.evaluate(
      async ({ base, code }) => {
        const r = await fetch(base + "/pair", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        });
        const d = await r.json();
        if (!r.ok) return d;
        const s = await fetch(base + "/bridge", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + d.token,
          },
          body: JSON.stringify({ action: "next" }),
        });
        return s.json();
      },
      { base: f.base, code: invite.split(":")[1] },
    );
    assert.deepEqual(result, { waiting: true });
  } finally {
    await ctx.close();
  }
});
