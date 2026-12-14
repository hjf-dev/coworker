import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { fixture, until } from "./support.mjs";

test("project file CRUD preserves bytes, rejects stale revisions, links and protected paths", async (t) => {
  const f = await fixture(t),
    files = (d) => f.post("files", d);
  await files({ op: "mkdir", path: "资料" });
  const file = "资料/示例.md";
  const content = "\uFEFF原文\r\n";
  await files({ op: "create", path: file, content });
  assert.equal(fs.readFileSync(path.join(f.tmp, file), "utf8"), content);
  assert.deepEqual((await files({ op: "list", path: "" })).entries, [
    { kind: "dir", name: "资料" },
  ]);
  const old = await files({ op: "read", path: file });
  assert.equal(old.content, content);
  await assert.rejects(
    () => files({ op: "create", path: file, content: "collision" }),
    /409/,
  );
  await files({
    op: "update",
    path: file,
    revision: old.revision,
    content: "new",
  });
  await assert.rejects(
    () => files({ op: "delete", path: file, revision: old.revision }),
    /409/,
  );
  await files({
    op: "delete",
    path: file,
    revision: (await files({ op: "read", path: file })).revision,
  });
  assert.equal(fs.existsSync(path.join(f.tmp, file)), false);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "relay-outside-"));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const outside = path.join(other, "note.txt");
  fs.writeFileSync(outside, "outside");
  fs.symlinkSync(other, path.join(f.tmp, "linked"));
  fs.linkSync(outside, path.join(f.tmp, "hard"));
  for (const name of [
    "../note.txt",
    "/etc/passwd",
    ".state/state.json",
    ".env",
    "linked/note.txt",
    "hard",
  ])
    await assert.rejects(() => files({ op: "read", path: name }));
  await assert.rejects(() =>
    files({ op: "create", path: "linked/new", content: "no" }),
  );
  assert.deepEqual(fs.readdirSync(other), ["note.txt"]);
  fs.writeFileSync(path.join(f.tmp, "binary"), Buffer.from([0xff]));
  await assert.rejects(() => files({ op: "read", path: "binary" }), /UTF-8/);
  await assert.rejects(
    () => files({ op: "create", path: "large", content: "a".repeat(65537) }),
    /64 KiB/,
  );
});

test("AI adapter reads in its own turn, waits for approval, then passes actual disk changes to the next participant", async (t) => {
  const f = await fixture(t),
    first = f.ctx.project.agents[0],
    file = "notes.txt";
  fs.writeFileSync(path.join(f.tmp, file), "initial value");
  let count = 0;
  const prompts = [];
  const model = http.createServer(async (req, res) => {
    let data = "";
    for await (const b of req) data += b;
    const prompt = JSON.parse(data).messages[0].content;
    prompts.push(prompt);
    const revision = prompt.match(/"revision":"([a-f0-9]{64})"/)?.[1];
    const reply = [
      { op: "list", path: "" },
      { op: "read", path: file },
      { op: "update", path: file, revision, content: "reviewed" },
    ][count++];
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: reply
                ? JSON.stringify({ relay_file: reply })
                : "请核对已保存的文件。",
            },
          },
        ],
      }),
    );
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  t.after(() => model.close());
  await f.post("agent", {
    ...first,
    type: "api",
    model: "fake",
    base: `http://127.0.0.1:${model.address().port}`,
  });
  const { id: run } = await f.post("start", {
    task: "核对并修改",
    rounds: 1,
    fileMode: "review",
  });
  const pending = await until(
    async () => (await f.state()).runs[0].pendingFile,
  );
  assert.equal(pending.before, "initial value");
  assert.equal(pending.request.content, "reviewed");
  assert.equal(count, 3);
  assert.equal(
    fs.readFileSync(path.join(f.tmp, file), "utf8"),
    "initial value",
  );
  await f.post("file-review", { run, proposal: pending.id, approve: true });
  await assert.rejects(
    () => f.post("file-review", { run, proposal: pending.id, approve: true }),
    /409/,
  );
  const h = await until(async () =>
    f.post("handoff", { run }).catch(() => false),
  );
  assert.match(h.prompt, /已应用/);
  assert.match(prompts[2], /initial value/);
  assert.equal(fs.readFileSync(path.join(f.tmp, file), "utf8"), "reviewed");
  await f.post("reply", {
    run,
    turn: h.turn,
    text: JSON.stringify({ relay_file: { op: "read", path: file } }),
  });
  const next = await f.post("handoff", { run });
  assert.match(next.prompt, /reviewed/);
  await f.post("reply", { run, turn: next.turn, text: "核对完成" });
  assert.equal((await f.state()).runs[0].status, "done");
});

test("read-only and rejected proposals never write; conflicting approvals preserve external edits", async (t) => {
  const f = await fixture(t);
  const file = "note.txt";
  fs.writeFileSync(path.join(f.tmp, file), "v1");
  const start = async (fileMode) =>
    (await f.post("start", { task: "test", rounds: 1, fileMode })).id;
  const op = async (run, req) => {
    const h = await f.post("handoff", { run });
    await f.post("reply", {
      run,
      turn: h.turn,
      text: JSON.stringify({ relay_file: req }),
    });
  };
  const create = { op: "create", path: "new.txt", content: "x" };
  let run = await start("read");
  await op(run, create);
  assert.match((await f.post("handoff", { run })).prompt, /本次任务仅授权读取/);
  await f.post("stop", { run });
  run = await start("review");
  await op(run, create);
  let q = (await f.state()).runs[0].pendingFile;
  await f.post("file-review", { run, proposal: q.id, approve: false });
  assert.equal(fs.existsSync(path.join(f.tmp, create.path)), false);
  const { revision } = await f.post("files", { op: "read", path: file });
  await op(run, { op: "delete", path: file, revision });
  q = (await f.state()).runs[0].pendingFile;
  fs.writeFileSync(path.join(f.tmp, file), "v2");
  assert.equal(
    (await f.post("file-review", { run, proposal: q.id, approve: true }))
      .status,
    "未执行",
  );
  assert.equal(fs.readFileSync(path.join(f.tmp, file), "utf8"), "v2");
  await op(run, create);
  q = (await f.state()).runs[0].pendingFile;
  await f.post("stop", { run });
  await assert.rejects(
    () => f.post("file-review", { run, proposal: q.id, approve: true }),
    /409/,
  );
  assert.equal(fs.existsSync(path.join(f.tmp, create.path)), false);
});

test("file view edits real files and task UI can approve a manual Agent change", async (t) => {
  const f = await fixture(t),
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1200, height: 850 },
  });
  await page.goto(f.base + '/?legacy=1');
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("项目文件").click();
  await btn("新建文件").click();
  await page.getByLabel("文件名称").fill("review.md");
  await page.getByLabel("文件内容").fill("first");
  await btn("保存文件").click();
  await btn("review.md").waitFor();
  assert.equal(fs.readFileSync(path.join(f.tmp, "review.md"), "utf8"), "first");
  await page.getByLabel("文件内容").fill("second");
  await btn("保存文件").click();
  await until(
    () => fs.readFileSync(path.join(f.tmp, "review.md"), "utf8") === "second",
  );
  await btn("协作工作台").click();
  await page.getByLabel("项目文件权限").selectOption("review");
  await page.getByRole("textbox", { name: "共享任务" }).fill("创建交接记录");
  await page.getByLabel("仅自动对话").uncheck();
  await btn("开始协作").click();
  await btn("交接任务").click();
  await page.getByPlaceholder("粘贴原软件的完整回答…").fill(
    JSON.stringify({
      relay_file: { op: "create", path: "handoff.txt", content: "已检查" },
    }),
  );
  await btn("提交并交接").click();
  await btn("批准并应用").click();
  await until(() => fs.existsSync(path.join(f.tmp, "handoff.txt")));
  assert.equal(
    fs.readFileSync(path.join(f.tmp, "handoff.txt"), "utf8"),
    "已检查",
  );
  await btn("项目文件").click();
  await btn("handoff.txt").click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  page.once("dialog", (d) => d.accept());
  await btn("删除当前文件").click();
  await until(() => !fs.existsSync(path.join(f.tmp, "handoff.txt")));
});
