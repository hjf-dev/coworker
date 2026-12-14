import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { liveTurn, readModelStream } from "../model-stream.mjs";
import { fixture, until } from "./support.mjs";

const frame = (obj) => `data: ${JSON.stringify(obj)}\r\n\r\n`;
const chat = (delta) => ({ choices: [{ index: 0, delta }] });
function bytes(text) {
  const b = Buffer.from(text);
  return new ReadableStream({
    start(ctl) {
      for (let i = 0; i < b.length; i += 3) ctl.enqueue(b.subarray(i, i + 3));
      ctl.close();
    },
  });
}
test("split UTF-8/CRLF streams: accept only visible text, require completion and mask split keys in previews", async () => {
  const live = liveTurn("example-token");
  live.update("writing", "你好 example-to");
  assert.equal(live.snapshot().preview, "你好 ");
  live.update("writing", "ken!");
  assert.equal(live.snapshot().preview, "你好 [密钥已隐藏]!");
  for (const native of [true, false]) {
    const trace = liveTurn("secret");
    const content = native
      ? frame({
          type: "content_block_delta",
          delta: { type: "thinking_delta", thinking: "private" },
        }) +
        frame({
          type: "content_block_delta",
          delta: { type: "text_delta", text: "公共正文" },
        }) +
        frame({ type: "message_stop" })
      : frame(chat({ reasoning_content: "private" })) +
        frame(chat({ content: "公共正文" })) +
        "data: [DONE]\r\n\r\n";
    assert.equal(
      await readModelStream(bytes(": ping\r\n\r\n" + content), native, trace),
      "公共正文",
    );
    assert.equal(trace.snapshot().preview, "公共正文");
    await assert.rejects(
      readModelStream(
        bytes(frame(chat({ content: "partial" }))),
        native,
        liveTurn("key"),
      ),
      /中断/,
    );
    await assert.rejects(
      readModelStream(
        bytes(frame({ type: "error", error: { message: "private" } })),
        native,
        liveTurn("key"),
      ),
      /模型服务报告流式请求失败/,
    );
  }
});

test("toggle or reload while streaming never resends, and incomplete streams never advance or persist previews", async (t) => {
  const f = await fixture(t),
    calls = [];
  const s = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const b of req) chunks.push(b);
    const body = JSON.parse(Buffer.concat(chunks));
    calls.push({ body, res });
    if (calls.length === 2) {
      res.end(
        JSON.stringify({ choices: [{ message: { content: "summary" } }] }),
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(frame(chat({ reasoning_content: "private thought" })));
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  await f.post("agent", {
    base: `http://127.0.0.1:${s.address().port}`,
    name: "本地测试",
    type: "api",
    role: "复核",
    model: "fixture",
    apiKey: "example-token",
  });
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const page = await b.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(f.base);
  await page.getByRole("textbox", { name: "协作任务" }).fill("测试进度");
  await page.getByRole("button", { name: "开始协作" }).click();
  await page.getByText(/服务商已返回推理阶段信号/).waitFor();
  const r = (await f.state()).runs[0];
  assert.ok(!JSON.stringify(r).includes("private thought"));
  assert.equal(calls[0].body.stream, true);
  calls[0].res.write(frame(chat({ content: "真正的前半段" })));
  await page.getByLabel("实时正文").waitFor();
  assert.equal(await page.getByLabel("实时正文").textContent(), "真正的前半段");
  assert.equal((await f.state()).runs[0].messages.length, 0);
  assert.ok(
    !fs
      .readFileSync(path.join(f.tmp, ".state/state.json"), "utf8")
      .includes("真正的前半段"),
  );
  const toggle = page.getByRole("checkbox", { name: "显示运行详情" });
  await toggle.uncheck();
  await page.reload();
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await page.getByLabel("实时正文").count(), 0);
  await toggle.check();
  await page.getByLabel("实时正文").waitFor();
  assert.equal(calls.length, 1);
  calls[0].res.end(frame(chat({ content: "，后半段" })) + "data: [DONE]\n\n");
  await page.getByRole("button", { name: "查看记忆" }).waitFor();
  assert.equal(
    (await f.state()).runs[0].messages[0].text,
    "真正的前半段，后半段",
  );
  assert.equal(calls.length, 2);
  const start = () => f.post("start", { mode: "api", rounds: 1, task: "test" });
  await start();
  await until(() => calls.length === 3);
  calls[2].res.end(frame(chat({ content: "partial" })));
  await until(async () => (await f.state()).runs[0].status === "failed");
  const bad = (await f.state()).runs[0];
  assert.equal(bad.messages.length, 0);
  assert.ok(!bad.memoryPath && !bad.apiProgress);
  await f.post("retry", { run: bad.id });
  await until(() => calls.length === 4);
  await f.post("stop", { run: bad.id });
  assert.ok(!(await f.state()).runs[0].apiProgress);
  assert.equal(calls.length, 4);
});
