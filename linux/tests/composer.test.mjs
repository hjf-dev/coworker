import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

test("DeepSeek keeps the sole focused chat textarea despite generic container hints, but not protected fields", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const p = await browser.newPage();
  await p.route("https://chat.deepseek.com/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "<main></main>" }),
  );
  await p.goto("https://chat.deepseek.com/");
  await p.addScriptTag({ path: "extension/composer.js" });
  const rows = await p.evaluate(() => {
    globalThis.__relaySite = {
      id: "deepseek",
      editors: ["#chat-input", "textarea"],
    };
    // Deterministically exercise the state reported by the chooser, even in headless Chromium.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    const c = globalThis.__relayComposer,
      rows = [];
    for (const kind of [
      "aria",
      "role",
      "hidden-password",
      "role-and-aria",
      "search-field",
      "feedback",
      "visible-password",
      "readonly",
      "ambiguous",
      "unlabelled",
    ]) {
      document.querySelector("main").innerHTML =
        '<form><textarea placeholder="给 DeepSeek 发送消息"></textarea></form>';
      const box = document.querySelector("textarea"),
        form = box.form;
      form.setAttribute("aria-hidden", "true");
      if (kind === "role" || kind === "role-and-aria")
        form.setAttribute("role", "search");
      if (kind === "role" || kind === "hidden-password")
        form.removeAttribute("aria-hidden");
      if (kind === "hidden-password" || kind === "visible-password")
        form.insertAdjacentHTML(
          "beforeend",
          kind === "hidden-password"
            ? '<input type="password" hidden>'
            : '<input type="password">',
        );
      if (kind === "search-field") box.placeholder = "搜索历史对话";
      if (kind === "feedback") box.name = "feedback";
      if (kind === "readonly") box.readOnly = true;
      if (kind === "ambiguous") form.append(document.createElement("textarea"));
      if (kind === "unlabelled") box.removeAttribute("placeholder");
      box.value = "private draft sentinel";
      box.focus();
      const report = c.diagnostics(),
        { box: detected } = c.scan();
      if (!detected) {
        rows.push({
          kind,
          ok: false,
          report,
          foregroundOnly: c.scan(null, true).box === box,
        });
        continue;
      }
      const key = c.keyFor(detected);
      box.blur();
      const afterBlur = c.scan(key).box === box;
      box.disabled = true;
      const blockedWhenDisabled = !c.scan(key).box;
      box.disabled = false;
      box.replaceWith(box.cloneNode());
      rows.push({
        kind,
        ok: detected === box,
        pinned: key.startsWith("@tab:"),
        afterBlur,
        blockedWhenDisabled,
        replaced: !c.scan(key).box,
        report,
      });
    }
    const box = document.querySelector("textarea");
    box.focus();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    const explicit = c.scan(null, true).box;
    const foregroundOk =
      explicit === box && c.keyFor(box, true).startsWith("@tab:");
    return { rows, foregroundOk };
  });
  assert.equal(rows.foregroundOk, true);
  for (const r of rows.rows) {
    assert.match(r.report, /页面=hidden，焦点=textarea/);
    assert.doesNotMatch(r.report, /private draft sentinel/);
    if (["aria", "role", "hidden-password", "role-and-aria"].includes(r.kind)) {
      assert.match(r.report, /主页面可见多行框=1，可编辑区=0，内嵌页=0/);
      assert.ok(
        r.ok && r.pinned && r.afterBlur && r.blockedWhenDisabled && r.replaced,
        r.kind,
      );
    } else {
      assert.equal(r.ok, false, r.kind);
      assert.equal(r.foregroundOnly, false, r.kind);
    }
  }
});

test("explicit editor choices keep identity across reordering and stop on replacement", async (t) => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const p = await b.newPage();
  await p.setContent(
    '<div id="host"></div><textarea hidden></textarea><form><input type="password"><textarea></textarea></form>',
  );
  await p.evaluate(() => {
    const r = document.querySelector("#host").attachShadow({ mode: "open" });
    r.innerHTML = "<textarea></textarea><textarea></textarea>";
    r.firstChild.value = "private draft sentinel";
  });
  await p.addScriptTag({ path: "extension/composer.js" });
  const result = await p.evaluate(() => {
    const c = window.__relayComposer;
    const { options } = c.list();
    const root = document.querySelector("#host").shadowRoot;
    const chosen = root.lastChild;
    root.prepend(chosen);
    const key = options[1].key,
      follows = c.scan(key).box === chosen;
    chosen.replaceWith(chosen.cloneNode());
    return { options, follows, missing: !c.scan(key).box };
  });
  assert.equal(result.options.length, 2);
  assert.ok(result.follows);
  assert.ok(result.missing);
  assert.doesNotMatch(JSON.stringify(result.options), /private draft sentinel/);
});

test("DeepSeek composer differentiates drafts, absent and ambiguous editors without sending", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const cases = [
    [
      "existing draft",
      '<textarea id="chat-input">private draft</textarea>',
      /已有草稿/,
    ],
    [
      "search only",
      '<textarea placeholder="搜索对话"></textarea>',
      /未识别到聊天输入框/,
    ],
    [
      "ambiguous",
      "<textarea></textarea><textarea></textarea>",
      /多个可能的聊天输入框/,
    ],
    ["read-only", "<textarea readonly></textarea>", /暂不可编辑/],
    [
      "delayed contenteditable",
      '<textarea placeholder="搜索对话"></textarea>',
      null,
    ],
    ["cleared textarea", "<textarea>previous default</textarea>", null],
    [
      "empty editable attribute",
      '<div role="textbox" contenteditable><br></div>',
      null,
    ],
    [
      "chat with search feature",
      '<textarea placeholder="给 DeepSeek 发送消息，支持联网搜索"></textarea>',
      null,
    ],
    ["login page", '<input type="password">', /当前有登录表单/],
    ["embedded frame", '<iframe title="chat"></iframe>', /内嵌页面/],
  ];
  await Promise.all(
    cases.map(async ([name, body, error]) => {
      const p = await browser.newPage();
      try {
        await p.route("https://chat.deepseek.com/**", (r) =>
          r.fulfill({
            contentType: "text/html; charset=utf-8",
            body: body + '<button aria-label="Send">Send</button>',
          }),
        );
        await p.goto("https://chat.deepseek.com/a/chat/s/fixture");
        await p.evaluate((scenario) => {
          window.calls = [];
          window.chrome = {
            runtime: {
              sendMessage: async (m) => {
                window.calls.push(m);
                return m.action === "next"
                  ? { turn: "turn", prompt: "fixture task" }
                  : { ok: true };
              },
            },
          };
          document.querySelector("button").onclick = () => {
            window.sent =
              document.querySelector('#chat-input, [role="textbox"], textarea')
                .value || document.querySelector('[role="textbox"]')?.innerText;
          };
          if (scenario === "delayed contenteditable")
            setTimeout(
              () =>
                document.body.insertAdjacentHTML(
                  "beforeend",
                  '<div contenteditable="true" role="textbox" aria-label="Message DeepSeek"><br></div>',
                ),
              750,
            );
          if (scenario === "cleared textarea")
            document.querySelector("textarea").value = "";
        }, name);
        await p.addScriptTag({ path: "extension/composer.js" });
        await p.addScriptTag({ path: "extension/page.js" });
        if (error) {
          await p.waitForFunction(() =>
            window.calls.some((c) => c.action === "fault"),
          );
          const result = await p.evaluate(() => ({
            fault: window.calls.find((c) => c.action === "fault").text,
            claimed: window.calls.some((c) => c.action === "claim"),
            draft: document.querySelector("textarea")?.value,
            sent: window.sent,
          }));
          assert.match(result.fault, error, name);
          assert.equal(result.claimed, false, name);
          assert.equal(result.sent, undefined, name);
          if (name === "existing draft")
            assert.equal(result.draft, "private draft");
        } else {
          await p.waitForFunction(() => window.sent === "fixture task");
          assert.equal(
            await p.evaluate(
              () => window.calls.filter((c) => c.action === "claim").length,
            ),
            1,
          );
        }
      } finally {
        await p.close();
      }
    }),
  );
});
