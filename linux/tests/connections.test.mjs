import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fixture, until } from "./support.mjs";

test(
  "generic picker and dedicated site connector relay two automatic rounds across ChatGPT, DeepSeek and Doubao",
  { timeout: 100000 },
  async (t) => {
    const f = await fixture(t);
    // Headless Chrome cannot operate the native permission prompt. Load the
    // unchanged scripts with tab metadata and the two auto hosts pre-granted.
    const ext = path.join(f.tmp, "extension");
    fs.cpSync(path.resolve("extension"), ext, { recursive: true });
    const manifestFile = path.join(ext, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    manifest.host_permissions.push(
      "https://chatgpt.com/*",
      "https://chat.deepseek.com/*",
      "https://www.doubao.com/*",
      "https://doubao.com/*",
      "https://chat.doubao.com/*",
      "https://bot.doubao.com/*",
    );
    manifest.permissions.push(...manifest.optional_permissions);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    const context = await chromium.launchPersistentContext(
      path.join(f.tmp, "profile"),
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
    t.after(() => context.close());
    context.setDefaultTimeout(8000);
    const errors = [];
    context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
    function fixtureChat() {
      document.querySelector("button").onclick = () => {
        const box =
          document.querySelector('[data-testid="chat_input_input"]') ||
          document.querySelector("textarea");
        const user = document.createElement("div");
        user.className = "ds-message";
        user.dataset.messageAuthorRole = "user";
        user.textContent = box.value;
        document.body.append(user);
        const article = document.createElement("article");
        article.className = "ds-message";
        const answer = document.createElement("div");
        answer.className = "ds-markdown";
        answer.dataset.messageAuthorRole = "assistant";
        answer.textContent = "fixture reply from " + location.hostname;
        const copy = document.createElement("button");
        copy.dataset.testid = "copy-turn-action-button";
        copy.setAttribute("aria-label", "Copy");
        if (location.hostname === "www.doubao.com") {
          delete user.dataset.messageAuthorRole;
          user.dataset.testid = "send_message";
          delete answer.dataset.messageAuthorRole;
          answer.className = "flow-markdown-body";
          article.className = "message-block-container";
        }
        article.append(answer, copy);
        if (location.hostname === "chat.deepseek.com") {
          copy.remove();
          const footer = box.value.match(/RELAY-END-[a-f0-9-]{36}/)?.[0];
          const finish = document.createElement("div");
          finish.className = "ds-markdown";
          finish.textContent = "RELAY-END-wrong-token";
          article.append(finish);
          // A code-block copy control is not a completion signal for this turn.
          const code = document.createElement("pre");
          code.append(copy);
          answer.append(code);
          setTimeout(() => {
            code.remove();
            finish.textContent = footer || "missing token";
          }, 4600);
        }
        document.body.append(article);
        box.value = "";
      };
      if (location.hostname === "www.doubao.com") {
        const box = document.querySelector("textarea");
        box.removeAttribute("id");
        box.dataset.testid = "chat_input_input";
        box.placeholder = "发消息...";
        const unrelated = document.createElement("textarea");
        unrelated.value = "untouched";
        box.before(unrelated);
        const send = document.querySelector("button");
        send.removeAttribute("aria-label");
        send.removeAttribute("data-testid");
        box.onkeydown = (e) => {
          if (e.key === "Enter") send.click();
        };
      }
    }
    const markup = (title) =>
      `<title>${title}</title><textarea id="prompt-textarea"></textarea><button data-testid="send-button" aria-label="Send">Send</button><script>(${fixtureChat.toString()})()</script>`;
    await context.route("https://chatgpt.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: markup("ChatGPT fixture"),
      }),
    );
    await context.route("https://chat.deepseek.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: markup("DeepSeek fixture"),
      }),
    );
    await context.route("https://private.example/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: "<title>Unrelated private fixture</title>",
      }),
    );
    await context.route("https://www.doubao.com/**", (r) =>
      r.fulfill({
        contentType: "text/html; charset=utf-8",
        body:
          markup("豆包对话 fixture") + "<p>private conversation sentinel</p>",
      }),
    );
    for (const url of [
      "https://chatgpt.com/c/fixture",
      "https://chat.deepseek.com/a/chat/s/fixture",
      "https://www.doubao.com/chat/fixture",
      "https://private.example/",
    ]) {
      const chat = await context.newPage();
      await chat.goto(url);
    }
    const page = await context.newPage();
    await page.goto(f.base + '/?legacy=1');
    await page.waitForFunction(
      () => document.documentElement.dataset.relayTabPicker === "auto-v4.2",
    );
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        "selectors:https://www.doubao.com": {
          editor: "#obsolete-manual-calibration",
        },
      }),
    );
    await worker.evaluate(async () =>
      chrome.windows.create({
        tabId: (
          await chrome.tabs.query({ title: "Unrelated private fixture" })
        )[0].id,
        type: "normal",
        focused: false,
      }),
    );
    await page.getByRole("button", { name: "添加 Agent", exact: true }).click();
    await page.getByRole("button", { name: "豆包", exact: true }).click();
    await page.getByRole("button", { name: "加入工作台" }).click();
    for (const [name, title] of [
      ["Codex", "ChatGPT fixture"],
      ["Trae", "DeepSeek fixture"],
      ["豆包", "豆包对话 fixture"],
    ]) {
      await page
        .getByRole("button", { name: "连接 " + name, exact: true })
        .click();
      await page.getByRole("button", { name: /浏览器标签页/ }).click();
      const opened = context.waitForEvent("page");
      await page
        .getByRole("button", {
          name:
            title === "豆包对话 fixture"
              ? "连接 豆包 聊天页"
              : "选择浏览器标签页",
          exact: true,
        })
        .click();
      const picker = await opened;
      if (title === "豆包对话 fixture") {
        await picker.getByRole("button", { name: "查找 豆包 对话" }).click();
        const target = picker.getByRole("button", { name: /豆包对话 fixture/ });
        await target.waitFor();
        assert.equal(await picker.locator("#tabs button").count(), 1);
        assert.equal(await picker.getByRole("radio").count(), 0);
        await target.click();
      } else {
        await picker.getByRole("button", { name: "列出已打开的网页" }).click();
        await picker
          .getByRole("button", { name: /Unrelated private fixture/ })
          .waitFor();
        assert.equal(await picker.locator("#tabs button").count(), 4);
        await picker.getByRole("searchbox").fill("no-such-fixture");
        await picker.getByText("没有匹配的网页。请更换关键词。").waitFor();
        await picker
          .getByRole("searchbox")
          .fill(name === "豆包" ? "doubao.com" : title);
        await picker.getByRole("button", { name: new RegExp(title) }).click();
        assert.equal(await picker.locator("#tabs button").count(), 1);
        if (title === "DeepSeek fixture") {
          const chat = context
            .pages()
            .find((tab) => tab.url().startsWith("https://chat.deepseek.com/"));
          await chat.locator("textarea").evaluate((e) => {
            e.hidden = true;
          });
          await picker.getByRole("button", { name: "授权此标签页" }).click();
          await picker
            .getByRole("status")
            .filter({ hasText: "chat.deepseek.com：未识别到聊天输入框" })
            .waitFor({ timeout: 15000 });
          assert.equal(
            (await f.state()).agents.find((a) => a.name === name).connected,
            false,
          );
          await picker.getByRole("button", { name: "选择聊天输入框" }).click();
          await picker
            .locator("#options")
            .getByText(/未识别到聊天输入框/)
            .waitFor();
          assert.equal(await picker.getByRole("radio").count(), 0);
          assert.equal(await picker.locator("#connect").isDisabled(), true);
          await picker.getByRole("button", { name: "重新检测输入框" }).click();
          await chat.locator("textarea").evaluate((e) =>
            setTimeout(() => {
              e.hidden = false;
              e.removeAttribute("id");
              const other = e.cloneNode();
              other.value = "private draft sentinel";
              e.after(other);
            }, 650),
          );
          const radios = picker.getByRole("radio");
          await radios.first().waitFor();
          assert.equal(await radios.count(), 2);
          assert.equal(
            await picker
              .getByRole("button", { name: "授权此标签页" })
              .isDisabled(),
            true,
          );
          assert.doesNotMatch(
            await picker.locator("#options").innerText(),
            /private draft/,
          );
          await picker
            .locator("#options label")
            .filter({ hasText: "输入框 2" })
            .click();
          assert.equal(await radios.nth(1).isChecked(), true);
          await picker
            .locator("#options label")
            .filter({ hasText: "输入框 1" })
            .click();
          assert.equal(await radios.first().isChecked(), true);
          assert.match(
            await picker.getByRole("status").innerText(),
            /已选中：输入框 1/,
          );
        }
        await picker.getByRole("button", { name: "授权此标签页" }).click();
      }
      await picker
        .getByRole("status")
        .filter({ hasText: "已配对 " + name })
        .waitFor();
      await page
        .locator("dialog")
        .getByText("标签页在线", { exact: true })
        .waitFor();
      await page.getByRole("button", { name: "完成", exact: true }).click();
      await picker.close();
    }
    const state = await f.state();
    assert.equal(state.agents.filter((a) => a.connected).length, 3);
    const bindings = await worker.evaluate(() =>
      chrome.storage.session.get(null),
    );
    assert.equal(Object.keys(bindings).length, 3);
    assert.equal(new Set(Object.values(bindings).map((v) => v.token)).size, 3);
    assert.equal(
      await worker.evaluate(() =>
        chrome.permissions.contains({ origins: ["https://private.example/*"] }),
      ),
      false,
    );
    await page
      .getByRole("textbox", { name: "共享任务" })
      .fill("Discuss the shared fixture project");
    await page.getByLabel("协作轮数").selectOption("2");
    await page.getByRole("button", { name: "开始协作" }).click();
    await page
      .getByRole("button", { name: "查看记录" })
      .waitFor({ timeout: 70000 });
    assert.deepEqual(
      (await f.state()).runs[0].messages.map((m) => m.text),
      Array(2)
        .fill([
          "fixture reply from chatgpt.com",
          "fixture reply from chat.deepseek.com",
          "fixture reply from www.doubao.com",
        ])
        .flat(),
    );
    const deepseek = context
      .pages()
      .find((p) => p.url().startsWith("https://chat.deepseek.com"));
    assert.equal(
      await deepseek.locator("textarea").nth(1).inputValue(),
      "private draft sentinel",
    );
    assert.match(
      await deepseek
        .locator('[data-message-author-role="user"]')
        .last()
        .innerText(),
      /fixture reply from chatgpt.com/,
    );
    await page.getByRole("button", { name: "移除 Codex", exact: true }).click();
    await page.getByRole("button", { name: "确认移除" }).click();
    await until(async () => (await f.state()).agents.length === 2);
    const doubao = context
      .pages()
      .find((p) => p.url().startsWith("https://www.doubao.com/"));
    assert.equal(
      await doubao.locator("textarea").first().inputValue(),
      "untouched",
    );
    assert.match(
      await doubao.locator('[data-testid="send_message"]').last().innerText(),
      /fixture reply from chat.deepseek.com/,
    );
    assert.doesNotMatch(
      await doubao.locator('[data-testid="send_message"]').last().innerText(),
      /RELAY-END-|交接约定/,
    );
    assert.doesNotMatch(
      JSON.stringify(await f.state()),
      /private conversation sentinel|Unrelated private fixture/,
    );
    assert.deepEqual(errors, []);
  },
);

test("card connects a desktop window, preserves its binding when renamed, disconnects and removes", async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "relay-windows-"));
  t.after(() => fs.rmSync(bin, { force: true, recursive: true }));
  // Never enumerate or focus the user's real desktop during automated tests.
  const inventory = path.join(bin, "windows.txt");
  fs.writeFileSync(
    inventory,
    "0x0000001 0 1234 0 0 1000 700 codex.Editor host Fixture editor\n",
  );
  fs.writeFileSync(
    path.join(bin, "wmctrl"),
    '#!/bin/sh\nif [ "$1" = "-lpGx" ]; then cat "' + inventory + '"; fi\n',
    { mode: 0o700 },
  );
  const f = await fixture(t, { PATH: bin + path.delimiter + process.env.PATH });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(f.base + '/?legacy=1');
  await page.getByRole("button", { name: "连接 Codex", exact: true }).click();
  await page.getByRole("button", { name: /桌面软件窗口/ }).click();
  await page.getByRole("button", { name: /Fixture editor/ }).click();
  await page
    .locator("article.channel")
    .getByText("已关联窗口", { exact: true })
    .waitFor();
  const a = (await f.state()).agents[0];
  await f.post("agent", { ...a, name: "Renamed" });
  assert.deepEqual((await f.state()).agents[0].window, a.window);
  await page.reload();
  await page.getByRole("button", { name: "连接 Renamed", exact: true }).click();
  await page.getByRole("button", { name: "断开连接", exact: true }).click();
  await page.getByRole("button", { name: "确认断开" }).click();
  await until(async () => !(await f.state()).agents[0].window);
  await page.getByRole("button", { name: "移除 Renamed", exact: true }).click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal((await f.state()).agents.length, 2);
  await page
    .getByRole("textbox", { name: "共享任务" })
    .fill("fixture manual task");
  await page.getByLabel("仅自动对话").uncheck();
  await page.getByRole("button", { name: "开始协作" }).click();
  await page.getByRole("button", { name: "交接任务" }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "移除 Renamed", exact: true })
      .isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "连接 Renamed", exact: true }).click();
  await page
    .getByText("协作进行中，可以连接当前通道。", { exact: false })
    .waitFor();
  assert.equal(
    await page.getByRole("button", { name: /浏览器标签页/ }).isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  const run = (await f.state()).runs[0].id;
  await f.post("stop", { run });
  await page.reload();
  fs.writeFileSync(inventory, "");
  await page.getByRole("button", { name: "连接 Renamed", exact: true }).click();
  await page.getByRole("button", { name: /桌面软件窗口/ }).click();
  await page.getByText("没有找到可选择的窗口。", { exact: false }).waitFor();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "移除 Renamed", exact: true }).click();
  await page.getByRole("button", { name: "确认移除" }).click();
  await until(async () => (await f.state()).agents.length === 1);
  await page.reload();
  assert.equal(
    await page.getByRole("heading", { name: "Renamed", exact: true }).count(),
    0,
  );
});
