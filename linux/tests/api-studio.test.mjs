import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fixture, until } from "./support.mjs";

async function provider(t, answer) {
  const calls = [];
  const s = http.createServer(async (req, res) => {
    if (req.url.endsWith("/models")) {
      res.end(
        JSON.stringify({
          data: [{ id: "model-local" }, { id: "model-second" }],
        }),
      );
      return;
    }
    const chunks = [];
    for await (const b of req) chunks.push(b);
    const body = JSON.parse(Buffer.concat(chunks));
    const call = {
      path: req.url,
      headers: req.headers,
      model: body.model,
      input: body.messages[0].content,
    };
    calls.push(call);
    const text = await answer(call, calls.length);
    if (!text) {
      res.writeHead(503);
      res.end();
      return;
    }
    res.end(
      JSON.stringify(
        req.url.endsWith("/messages")
          ? { content: [{ type: "text", text }] }
          : { choices: [{ message: { content: text } }] },
      ),
    );
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  return { base: `http://127.0.0.1:${s.address().port}/v1`, calls };
}
const agent = (base, name, protocol = "chat") => ({
  base,
  name,
  type: "api",
  role: "审阅",
  model: name,
  protocol,
  apiKey: `secret-token-for-${encodeURIComponent(name)}`,
});
const task = { mode: "api", task: "核对本次发布计划", rounds: 1 };
const status = async (f, target) =>
  until(async () => {
    const r = (await f.state()).runs[0];
    return r?.status === target && r;
  });

test("agents using the same model get their own persisted assignment on every turn", async (t) => {
  const f = await fixture(t),
    { base, calls } = await provider(t, () => "ok");
  const plan = "列出实现步骤。\n定义交付内容。",
    review = "检查回归风险。";
  const a = { ...agent(base, "规划"), model: "shared", responsibilities: plan };
  const b = {
    ...agent(base, "审阅", "anthropic"),
    model: "shared",
    responsibilities: review,
  };
  await f.post("agent", a);
  await f.post("agent", b);
  const { id } = (await f.state()).agents.find((v) => v.name === a.name);
  const edit = { ...a, id, apiKey: "" };
  for (const invalid of [42, "x".repeat(2001)])
    await assert.rejects(
      f.post("agent", { ...edit, responsibilities: invalid }),
      /负责的工作/,
    );
  await f.post("start", { ...task, rounds: 2 });
  const r = await status(f, "done");
  assert.deepEqual(
    r.members.map((m) => m.responsibilities),
    [plan, review],
  );
  for (let i = 0; i < 4; i++) {
    assert.ok(calls[i].input.includes(i % 2 ? review : plan));
    assert.ok(!calls[i].input.includes(i % 2 ? plan : review));
  }
  const configOnly = { ...edit };
  delete configOnly.responsibilities;
  await f.post("agent", configOnly);
  assert.equal(
    (await f.state()).agents.find((v) => v.id === id).responsibilities,
    plan,
  );
  const long = "逐项检查交付物。".repeat(30);
  await f.post("agent", { ...edit, responsibilities: long });
  assert.equal(
    (await f.state()).agents.find((v) => v.id === id).responsibilities,
    long,
  );
  await f.post("agent", { ...edit, responsibilities: "" });
  assert.equal(
    (await f.state()).agents.find((v) => v.id === id).responsibilities,
    "",
  );
  assert.equal((await f.state()).runs[0].members[0].responsibilities, plan);
});

test("earlier service: edit, reopen and clear work assignments without resupplying a key", async (t) => {
  const f = await fixture(t),
    { base, calls } = await provider(t, () => "ok");
  const a = agent(base, "已有模型");
  await f.post("agent", a);
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const page = await b.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("**/api/state*", async (route) => {
    const res = await route.fetch();
    const state = await res.json();
    delete state.modelResponsibilities;
    await route.fulfill({ json: state });
  });
  await page.goto(f.base);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const work = page.getByLabel("负责的工作", { exact: true });
  await button("编辑 已有模型").click();
  assert.equal(await work.inputValue(), "");
  await work.fill("长".repeat(130));
  await button("保存模型").click();
  await page
    .getByRole("alert")
    .filter({ hasText: /超过 120/ })
    .waitFor();
  const duty = "先核对需求。\n再编写验收用例。";
  await work.fill(duty);
  await button("保存模型").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.ok(
    (await f.state()).agents.find((v) => v.name === a.name).role.includes(duty),
  );
  await page.reload();
  await button("编辑 已有模型").click();
  assert.equal(await work.inputValue(), duty);
  assert.equal(await page.getByLabel("协作角色").inputValue(), a.role);
  await button("取消").click();
  await f.post("start", task);
  await status(f, "done");
  assert.ok(calls[0].input.includes(duty));
  await button("编辑 已有模型").click();
  await work.fill("");
  await button("保存模型").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(
    (await f.state()).agents.find((v) => v.name === a.name).role,
    a.role,
  );
});

test("API conversations require every key, hand off each answer, use distinct auth protocols and store project-scoped memories", async (t) => {
  const f = await fixture(t),
    { base, calls } = await provider(t, (c, i) =>
      c.input.startsWith("请把以下") ? "记忆标识：待核对接口。" : `answer-${i}`,
    );
  const a = agent(base, "alpha"),
    b = agent(base, "beta", "anthropic");
  await f.post("agent", a);
  await f.post("agent", { ...b, apiKey: "" });
  await assert.rejects(f.post("start", task), /beta.*API Key/);
  assert.equal(calls.length, 0);
  const beta = (await f.state()).agents.find((a) => a.name === "beta");
  await f.post("agent", { ...b, id: beta.id });
  await f.post("start", { ...task, rounds: 2 });
  const r = await status(f, "done");
  assert.deepEqual(
    calls.map((c) => c.model),
    ["alpha", "beta", "alpha", "beta", "beta"],
  );
  assert.equal(calls[0].headers.authorization, `Bearer ${a.apiKey}`);
  assert.equal(calls[1].path, "/v1/messages");
  assert.equal(calls[1].headers["x-api-key"], b.apiKey);
  assert.equal(calls[1].headers.authorization, undefined);
  for (let i = 1; i < 5; i++) assert.ok(calls[i].input.includes(`answer-${i}`));
  assert.deepEqual(
    r.messages.map((m) => m.round),
    [1, 1, 2, 2],
  );
  assert.match(r.memoryPath, /^relay-memory\/[\d-]+-[\da-f-]+\.md$/);
  const note = fs.readFileSync(path.join(f.tmp, r.memoryPath), "utf8");
  assert.match(note, /待核对接口/);
  assert.doesNotMatch(note, /answer-1/);
  const stored = [
    JSON.stringify(await f.state()),
    fs.readFileSync(path.join(f.tmp, ".state/state.json"), "utf8"),
    note,
    ...calls.map((c) => c.input),
  ].join("");
  assert.ok(!stored.includes(a.apiKey) && !stored.includes(b.apiKey));
  await f.post("start", task);
  const recent = await status(f, "done");
  assert.doesNotMatch(calls[5].input, /记忆标识/);
  fs.writeFileSync(path.join(f.tmp, recent.memoryPath), "未勾选的结论");
  await f.post("start", { ...task, memoryIds: [r.id] });
  assert.deepEqual((await status(f, "done")).memoryIds, [r.id]);
  for (const c of calls.slice(8, 10)) {
    assert.match(c.input, /记忆标识/);
    assert.doesNotMatch(c.input, /未勾选的结论/);
  }
  fs.unlinkSync(path.join(f.tmp, recent.memoryPath));
  await assert.rejects(
    f.post("start", { ...task, memoryIds: [recent.id] }),
    /无法读取所选记忆/,
  );
  await assert.rejects(
    f.post("start", { ...task, memoryIds: [r.id, r.id] }),
    /不同的工作区记忆/,
  );
  const other = path.join(f.tmp, "other");
  fs.mkdirSync(other);
  const { id } = await f.post("project", { cwd: other });
  await f.post("agent", { ...a, project: id });
  await assert.rejects(
    f.post("start", { ...task, project: id, memoryIds: [r.id] }),
    /不属于当前工作区/,
  );
  assert.equal(calls.length, 11);
  await f.post("start", { ...task, project: id });
  await until(() => fs.existsSync(path.join(other, "relay-memory")));
  assert.doesNotMatch(calls[11].input, /记忆标识/);
  await f.post("agent", {
    ...b,
    id: beta.id,
    base: base + "/different",
    apiKey: "",
  });
  assert.equal(
    (await f.state()).agents.find((a) => a.id === beta.id).hasKey,
    false,
  );
  await assert.rejects(f.post("start", task), /beta.*API Key/);
});

test("failed summary retries no dialogue; failed disk write keeps summary and never follows links", async (t) => {
  const f = await fixture(t),
    { base, calls } = await provider(t, (_c, i) =>
      i === 2 ? "" : `reply-${i}`,
    );
  const dir = path.join(f.tmp, "relay-memory"),
    outside = path.join(f.tmp, "elsewhere");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, dir);
  await f.post("agent", agent(base, "single"));
  await f.post("start", task);
  const r = await status(f, "failed");
  assert.match(r.error, /记忆未保存.*503/);
  assert.equal(r.messages.length, 1);
  await f.post("retry", { run: r.id });
  const w = await status(f, "failed");
  assert.ok(!w.memoryPath);
  assert.equal(calls.length, 3);
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(dir);
  await f.post("retry", { run: r.id });
  const done = await status(f, "done");
  assert.equal(calls.length, 3);
  assert.match(
    fs.readFileSync(path.join(f.tmp, done.memoryPath), "utf8"),
    /reply-3/,
  );
});

test("stopped summary cannot store a late response", async (t) => {
  let release;
  const f = await fixture(t),
    { base, calls } = await provider(t, (_c, i) =>
      i === 2 ? new Promise((ok) => (release = ok)) : "reply",
    );
  await f.post("agent", agent(base, "single"));
  const { id } = await f.post("start", task);
  await until(() => calls.length === 2);
  await f.post("stop", { run: id });
  release("late");
  await status(f, "stopped");
  assert.ok(!fs.existsSync(path.join(f.tmp, "relay-memory")));
});

test("default UI: choose workspace, require API keys, fetch models, display both answers and reopen saved memory", async (t) => {
  const f = await fixture(t),
    { base, calls } = await provider(t, (c, i) =>
      i === 3 ? "整理出的结论" : "页面回复 " + i,
    );
  const dest = path.join(f.tmp, "selected-workspace");
  fs.mkdirSync(dest);
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const page = await b.newPage({ viewport: { width: 1280, height: 850 } }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(f.base);
  await btn("选择工作文件夹").click();
  await btn("selected-workspace").click();
  await btn("使用此文件夹").click();
  await page.getByText(dest, { exact: true }).waitFor();
  for (const [name, preset] of [
    ["分析", "DeepSeek"],
    ["审查", "Claude"],
  ]) {
    await btn("添加模型").click();
    const dlg = page.locator("dialog");
    await dlg.getByLabel("服务商").selectOption(preset);
    await dlg.getByLabel("名称", { exact: true }).fill(name);
    await dlg
      .getByLabel("负责的工作", { exact: true })
      .fill(name === "分析" ? "列出实现步骤。" : "核实方案的依据。");
    await dlg.getByLabel("API 地址").fill(base);
    await dlg.getByLabel("模型 ID").fill("placeholder");
    await btn("保存模型").click();
    assert.ok(await dlg.isVisible());
    await dlg.getByLabel("API Key").fill("example-key-1234");
    await dlg.getByLabel("模型 ID").fill("");
    await btn("获取可用模型").click();
    const selected = name === "分析" ? "model-second" : "model-local";
    await dlg.getByRole("radio", { name: selected, exact: true }).check();
    assert.equal(
      await dlg.getByLabel("模型 ID", { exact: true }).inputValue(),
      selected,
    );
    await btn("保存模型").click();
    await dlg.waitFor({ state: "detached" });
  }
  await page.getByRole("textbox", { name: "协作任务" }).fill("请协作审查");
  await btn("开始协作").click();
  await btn("查看记忆").waitFor();
  assert.deepEqual(
    calls.map((c) => c.model),
    ["model-second", "model-local", "model-local"],
  );
  assert.match(calls[1].input, /页面回复 1/);
  assert.match(calls[0].input, /列出实现步骤。/);
  assert.match(calls[1].input, /核实方案的依据。/);
  for (const s of ["请协作审查", "页面回复 1", "页面回复 2"])
    await page.getByText(s, { exact: true }).waitFor();
  await btn("查看记忆").click();
  assert.match(await page.locator("dialog pre").innerText(), /整理出的结论/);
  await btn("关闭").click();
  await page.reload();
  await btn("工作区记忆").click();
  await page.getByRole("button", { name: /请协作审查/ }).click();
  await page.locator("dialog pre").waitFor();
  await btn("关闭").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await btn("协作对话").click();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.equal(fs.readdirSync(path.join(dest, "relay-memory")).length, 1);
  const picker = page.locator(".apiRecall");
  await picker.locator("summary").click();
  const memory = picker.getByRole("checkbox", { name: /请协作审查/ });
  assert.equal(await memory.isChecked(), false);
  await picker.getByRole("button", { name: /预览记忆/ }).click();
  await page.locator("dialog pre").waitFor();
  await btn("关闭").click();
  assert.equal(await memory.isChecked(), false);
  // Test the installed, already-running backend as well as the updated contract.
  for (const legacy of [false, true]) {
    if (legacy) {
      await page.route("**/api/state*", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        delete body.memorySelection;
        await route.fulfill({ json: body });
      });
      await page.reload();
      await picker.locator("summary").click();
    }
    await memory.check();
    const offset = calls.length;
    await page.getByRole("textbox", { name: "协作任务" }).fill("继续核对");
    const sent = page.waitForRequest((req) => req.url().endsWith("/api/start"));
    await btn("开始协作").click();
    const payload = (await sent).postDataJSON();
    assert.equal(payload.useMemory, false);
    assert.equal(payload.memoryIds.length, legacy ? 0 : 1);
    await until(() => calls.length === offset + 3);
    for (const c of calls.slice(offset, offset + 2))
      assert.match(c.input, /整理出的结论/);
    await page.waitForFunction(
      () => !document.querySelector(".apiRecall input:checked"),
    );
    await page.waitForFunction(
      () =>
        document.querySelector(".apiProgress strong")?.textContent === "已完成",
    );
  }
  assert.ok(!fs.existsSync(path.join(f.tmp, "relay-memory")));
  assert.deepEqual(errors, []);
});
