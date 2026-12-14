import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { webTurnMonitor } from "../web-turns.mjs";
import { fixture } from "./support.mjs";

test("wall-clock deadlines fire even when the browser vanishes; ordinary polling cannot extend a turn", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const expired = [];
  const web = webTurnMonitor((r, k, e) => expired.push([k, e]));
  const run = {};
  web.begin(run, "a");
  web.pickup(run);
  t.mock.timers.tick(59999);
  web.pickup(run);
  t.mock.timers.tick(1);
  assert.match(expired[0][1], /未及时申请发送/);
  web.begin(run, "b");
  web.claim(run, true);
  t.mock.timers.tick(45000);
  assert.match(expired[1][1], /未能确认原网页显示/);
  web.begin(run, "c");
  web.claim(run, true);
  web.progress(run, { turn: "c", phase: "posted" });
  t.mock.timers.tick(89999);
  web.progress(run, { turn: "c", phase: "posted" });
  t.mock.timers.tick(1);
  assert.match(expired[2][1], /未识别到对应的新回答/);
  web.begin(run, "d");
  web.claim(run, false);
  t.mock.timers.tick(300000);
  assert.match(expired[3][1], /未收到最终回复/);
  web.begin(run, "e");
  web.claim(run, true);
  t.mock.timers.tick(10000);
  assert.ok(
    web.progress(run, {
      turn: "e",
      phase: "streaming",
      preview: "first",
      chars: 5,
    }),
  );
  t.mock.timers.tick(289999);
  web.progress(run, {
    turn: "e",
    phase: "streaming",
    preview: "updated",
    chars: 7,
  });
  t.mock.timers.tick(1);
  assert.match(expired[4][1], /未能确认回答完成/);
  assert.equal(web.snapshot(run), undefined);
  web.begin(run, "f");
  web.clear(run);
  t.mock.timers.tick(300000);
  assert.equal(expired.length, 5);
});

test("user can confirm a full DeepSeek reply once on a failed run and Doubao receives it without resending to DeepSeek", async (t) => {
  const f = await fixture(t);
  const [a, b] = f.ctx.project.agents;
  async function pair(agent, name) {
    await f.post("agent", { ...agent, name, type: "web" });
    const { invite } = await f.post("invite", { id: agent.id });
    const { token } = await (
      await fetch(f.base + "/pair", {
        method: "POST",
        body: JSON.stringify({ code: invite.split(":")[1] }),
      })
    ).json();
    return (d) =>
      fetch(f.base + "/bridge", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify(d),
      });
  }
  const ds = await pair(a, "DeepSeek"),
    db = await pair(b, "豆包");
  await ds({ action: "next" });
  await db({ action: "next" });
  const { id: run } = await f.post("start", {
    task: "fixture task",
    rounds: 1,
    autoOnly: true,
    fileMode: "review",
  });
  const { turn } = await (await ds({ action: "next" })).json();
  const submit = (text, key = turn) =>
    f.post("confirm-web-reply", { run, text, turn: key });
  await ds({ action: "claim", turn, reportsProgress: true });
  await assert.rejects(submit("not during an active turn"), /409/);
  await ds({
    action: "progress",
    turn,
    phase: "streaming",
    preview: "truncated tail",
    chars: 4500,
  });
  await ds({ action: "fault", turn, text: "no completion evidence" });
  await assert.rejects(submit("stale", turn + "x"), /409/);
  await assert.rejects(
    submit('{"relay_file":{"op":"delete","path":"x.txt"}}'),
    /文件操作/,
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(f.base + '/?legacy=1');
  await page.getByRole("button", { name: "沿用原回复" }).click();
  const full = page.getByLabel("原网页的完整回复");
  assert.equal(await full.inputValue(), "");
  await full.fill("confirmed full answer");
  await page.getByRole("button", { name: "确认并交给 豆包" }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.deepEqual(await (await ds({ action: "next" })).json(), {
    waiting: true,
  });
  const next = await (await db({ action: "next" })).json();
  assert.match(next.prompt, /confirmed full answer/);
  assert.doesNotMatch(next.prompt, /truncated tail/);
  assert.equal(
    (await ds({ action: "reply", turn, text: "late reply" })).status,
    409,
  );
  await assert.rejects(submit("duplicate"), /409/);
  await db({ action: "reply", turn: next.turn, text: "reviewed" });
  const r = (await f.state()).runs[0];
  assert.equal(r.status, "done");
  assert.equal(r.messages.length, 2);
  assert.equal(r.messages[0].source, "user-confirmed");
});

test("verified in-flight preview appears on the board only; stop/retry discard it and reject stale updates", async (t) => {
  const f = await fixture(t);
  const a = f.ctx.project.agents[0];
  await f.post("agent", { ...a, type: "web" });
  const { invite } = await f.post("invite", { id: a.id });
  const { token } = await (
    await fetch(f.base + "/pair", {
      method: "POST",
      body: JSON.stringify({ code: invite.split(":")[1] }),
    })
  ).json();
  const bridge = (d) =>
    fetch(f.base + "/bridge", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: JSON.stringify(d),
    });
  const { id: run } = await f.post("start", {
    task: "fixture task",
    rounds: 1,
  });
  const { turn } = await (await bridge({ action: "next" })).json();
  const partial = {
    action: "progress",
    turn,
    phase: "streaming",
    preview: "temporary preview sentinel",
    chars: 26,
  };
  assert.equal((await bridge(partial)).status, 409);
  assert.equal(
    (
      await (
        await bridge({ action: "claim", turn, reportsProgress: true })
      ).json()
    ).reportsProgress,
    true,
  );
  assert.equal(
    (await bridge({ action: "progress", turn, phase: "posted" })).status,
    200,
  );
  assert.equal((await bridge(partial)).status, 200);
  const r = (await f.state()).runs[0];
  assert.equal(r.webProgress.phase, "streaming");
  assert.equal(r.messages.length, 0);
  assert.equal(r.step, 0);
  assert.doesNotMatch(
    fs.readFileSync(path.join(f.tmp, ".state/state.json"), "utf8"),
    /temporary preview sentinel/,
  );
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const p = await b.newPage();
  await p.goto(f.base + '/?legacy=1');
  await p.getByText("temporary preview sentinel", { exact: true }).waitFor();
  await p.getByText(/本轮预览 · 未交接/).waitFor();
  await p.getByRole("button", { name: "停止协作" }).click();
  await p
    .getByText("temporary preview sentinel", { exact: true })
    .waitFor({ state: "detached" });
  assert.equal((await bridge(partial)).status, 409);
  await f.post("retry", { run });
  assert.equal(
    (await bridge({ action: "reply", turn, text: "stale" })).status,
    409,
  );
  const next = await (await bridge({ action: "next" })).json();
  assert.notEqual(next.turn, turn);
  await bridge({ action: "claim", turn: next.turn, reportsProgress: true });
  await bridge({ action: "reply", turn: next.turn, text: "final reply" });
  const handoff = await f.post("handoff", { run });
  assert.match(handoff.prompt, /final reply/);
  assert.doesNotMatch(handoff.prompt, /temporary preview sentinel/);
  assert.equal((await f.state()).runs[0].webProgress, undefined);
});
