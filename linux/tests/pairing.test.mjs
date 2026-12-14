import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fixture, until } from "./support.mjs";

test(
  "DeepSeek stalled inspection releases the UI, a late probe cannot pair, and a focused editor can retry",
  { timeout: 55000 },
  async (t) => {
    const f = await fixture(t);
    const dir = path.join(f.tmp, "ext");
    fs.cpSync("extension", dir, { recursive: true });
    const file = path.join(dir, "manifest.json"),
      manifest = JSON.parse(fs.readFileSync(file));
    manifest.host_permissions.push("https://chat.deepseek.com/*");
    fs.writeFileSync(file, JSON.stringify(manifest));
    const ctx = await chromium.launchPersistentContext(
      path.join(f.tmp, "profile"),
      {
        executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
        headless: true,
        ignoreDefaultArgs: ["--disable-extensions"],
        args: [
          "--no-sandbox",
          `--disable-extensions-except=${dir}`,
          `--load-extension=${dir}`,
        ],
      },
    );
    t.after(() => ctx.close());
    const chat = await ctx.newPage();
    await chat.route("https://chat.deepseek.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<title>DeepSeek fixture</title><div id="chat"></div>',
      }),
    );
    await chat.goto("https://chat.deepseek.com/");
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const a = (await f.state()).agents[0];
    await f.post("agent", { ...a, name: "DeepSeek", type: "web" });
    const { invite } = await f.post("invite", { id: a.id });
    const p = await ctx.newPage();
    await p.goto(
      new URL("site.html", worker.url()).href +
        "#" +
        new URLSearchParams({ invite, site: "deepseek", name: "DeepSeek" }),
    );
    await p.getByRole("button", { name: "查找 DeepSeek 对话" }).click();
    // Model an unresponsive tab: Chrome accepts the inspection but returns its result too late.
    await p.evaluate(() => {
      const real = chrome.scripting.executeScript.bind(chrome.scripting);
      chrome.scripting.executeScript = (req) => {
        chrome.scripting.executeScript = real;
        return new Promise((resolve) => {
          window.finishProbe = () => resolve(real(req));
        });
      };
    });
    const select = p.getByRole("button", { name: /DeepSeek fixture/ });
    await select.click();
    await p
      .getByRole("status")
      .filter({ hasText: "读取所选聊天页超时" })
      .waitFor({ timeout: 22000 });
    assert.equal(
      await p.getByRole("button", { name: "刷新对话列表" }).isEnabled(),
      true,
    );
    await p.evaluate(() => window.finishProbe());
    assert.equal((await f.state()).agents[0].connected, false);
    // Even on a responsive page an empty scan should explain the evidence, rather than hang.
    await select.click();
    await p
      .getByRole("status")
      .filter({ hasText: "主页面可见多行框=0" })
      .waitFor({ timeout: 18000 });
    await chat.evaluate(() => {
      const r = document.querySelector("#chat").attachShadow({ mode: "open" });
      r.innerHTML = '<textarea placeholder="给 DeepSeek 发送消息"></textarea>';
      r.firstChild.value = "private draft sentinel";
      r.firstChild.focus();
    });
    await p.getByRole("button", { name: "在原对话前台重试" }).click();
    await p
      .getByRole("status")
      .filter({ hasText: "已配对 DeepSeek" })
      .waitFor();
    await until(async () => (await f.state()).agents[0].connected);
    assert.equal((await f.state()).runs.length, 0);
    assert.equal(
      await chat.locator("textarea").inputValue(),
      "private draft sentinel",
    );

    // Reproduce the reported top-level layout: one focused textarea, no
    // contenteditables or frames. Generic ancestor rules reject this editor.
    await chat.bringToFront();
    await chat.evaluate(() => {
      document.querySelector("#chat").remove();
      const form = document.createElement("div");
      form.setAttribute("role", "search");
      form.setAttribute("aria-hidden", "true");
      form.innerHTML =
        '<textarea placeholder="给 DeepSeek 发送消息"></textarea><button aria-label="发送">Send</button>';
      document.body.append(form);
      const box = form.querySelector("textarea");
      box.focus();
      form.querySelector("button").onclick = () => {
        window.sent = (window.sent || 0) + 1;
        const user = document.createElement("div");
        user.className = "ds-message";
        user.textContent = box.value;
        const answer = document.createElement("article");
        answer.className = "ds-message";
        answer.innerHTML =
          '<div class="ds-markdown">fixture response</div><button aria-label="Copy">Copy</button>';
        document.body.append(user, answer);
        box.value = "";
      };
    });
    const fresh = await f.post("invite", { id: a.id });
    await p.goto(
      new URL("site.html", worker.url()).href +
        "#" +
        new URLSearchParams({
          invite: fresh.invite,
          site: "deepseek",
          name: "DeepSeek",
        }),
    );
    await p.reload();
    await p.bringToFront();
    p.once("dialog", (d) => d.accept());
    await p.getByRole("button", { name: "查找 DeepSeek 对话" }).click();
    await select.click();
    await p
      .getByRole("status")
      .filter({ hasText: "已配对 DeepSeek" })
      .waitFor();
    await f.post("remove", { id: (await f.state()).agents[1].id });
    await until(async () => (await f.state()).agents[0].connected);
    await f.post("start", { task: "fixture task", rounds: 1, autoOnly: true });
    for (
      let i = 0;
      i < 60 && (await f.state()).runs[0].status === "active";
      i++
    )
      await new Promise((r) => setTimeout(r, 200));
    assert.equal((await f.state()).runs[0].status, "done");
    assert.equal(await chat.evaluate(() => window.sent), 1);
    assert.equal(
      (await f.state()).runs[0].messages[0].text,
      "fixture response",
    );
  },
);
