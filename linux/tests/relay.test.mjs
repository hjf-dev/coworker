import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import readline from "node:readline";
import { fixture, until } from "./support.mjs";

test("manual -> real stdio MCP -> compatible HTTP; all rounds carry the previous response", async (t) => {
  const f = await fixture(t);
  const [a, b] = f.ctx.project.agents;
  const prompts = [];
  const mock = http.createServer(async (q, r) => {
    let body = "";
    for await (const v of q) body += v;
    prompts.push(JSON.parse(body).messages[0].content);
    r.setHeader("Content-Type", "application/json");
    r.end(
      JSON.stringify({ choices: [{ message: { content: "API reviewed" } }] }),
    );
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(() => mock.close());
  await f.post("agent", { ...b, type: "mcp" });
  await f.post("agent", {
    name: "Local model",
    role: "review",
    type: "api",
    base: `http://127.0.0.1:${mock.address().port}/v1`,
    model: "fixture",
  });
  const config = await f.post("connection", { id: b.id });
  const proc = spawn(config.entry.command, config.entry.args, {
    env: { ...process.env, ...config.entry.env },
  });
  t.after(() => proc.kill());
  const lines = readline.createInterface({ input: proc.stdout });
  let n = 0;
  async function rpc(method, params = {}) {
    const reply = once(lines, "line");
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) + "\n",
    );
    return JSON.parse((await reply)[0]).result;
  }
  assert.equal(
    (await rpc("initialize", { protocolVersion: "2025-03-26" }))
      .protocolVersion,
    "2025-03-26",
  );
  assert.equal((await rpc("tools/list")).tools.length, 2);
  const call = async (name, args = {}) =>
    JSON.parse(
      (await rpc("tools/call", { name, arguments: args })).content[0].text,
    );
  const { id: run } = await f.post("start", {
    task: "Inspect project",
    rounds: 2,
  });
  await assert.rejects(
    () => f.post("start", { task: "overlap", rounds: 1 }),
    /409/,
  );
  assert.deepEqual(await call("relay_next"), { waiting: true });
  for (let i = 1; i <= 2; i++) {
    const h = await f.post("handoff", { run });
    if (i === 2) assert.match(h.prompt, /API reviewed/);
    await f.post("reply", { run, turn: h.turn, text: `manual ${i}` });
    const task = await call("relay_next");
    assert.match(task.prompt, new RegExp(`manual ${i}`));
    assert.equal(task.project, f.tmp);
    await call("relay_reply", { turn: task.turn, text: `IDE ${i}` });
    await until(
      async () => (await f.state()).runs[0].messages.length === i * 3,
    );
  }
  const p = await f.state();
  assert.equal(p.runs[0].status, "done");
  assert.deepEqual(
    p.runs[0].messages.map((m) => m.round),
    [1, 1, 1, 2, 2, 2],
  );
  assert.match(prompts[1], /IDE 2/);
  assert.equal(p.runs[0].members[0].id, a.id);
  assert.ok(!JSON.stringify(p).includes(config.entry.env.RELAY_TOKEN));
});
test("stopped and retried turns reject stale results; bridge needs an agent-scoped token", async (t) => {
  const f = await fixture(t);
  const p = f.ctx.project;
  await f.post("agent", { ...p.agents[0], type: "web" });
  const { invite } = await f.post("invite", { id: p.agents[0].id });
  const post = (route, d, key) =>
    fetch(f.base + route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + (key || ""),
      },
      body: JSON.stringify(d),
    });
  const { token } = await (
    await post("/pair", { code: invite.split(":")[1] })
  ).json();
  assert.ok(token);
  assert.equal(
    (await post("/pair", { code: invite.split(":")[1] })).status,
    403,
  );
  const { id: run } = await f.post("start", { task: "hello", rounds: 1 });
  assert.equal(
    (await post("/bridge", { action: "next" }, "wrong")).status,
    403,
  );
  let next = await (await post("/bridge", { action: "next" }, token)).json();
  await f.post("stop", { run });
  await f.post("retry", { run });
  assert.equal(
    (
      await post(
        "/bridge",
        { action: "reply", turn: next.turn, text: "stale" },
        token,
      )
    ).status,
    409,
  );
  next = await (await post("/bridge", { action: "next" }, token)).json();
  await post(
    "/bridge",
    { action: "reply", turn: next.turn, text: "web reply" },
    token,
  );
  assert.deepEqual(
    await (await post("/bridge", { action: "next" }, token)).json(),
    { waiting: true },
  );
  assert.equal(
    (
      await post(
        "/bridge",
        { action: "reply", turn: next.turn, text: "wrong owner" },
        token,
      )
    ).status,
    409,
  );
  assert.equal((await fetch(f.base + "/api/state")).status, 403);
  assert.equal(
    (
      await fetch(f.base + "/api/state", {
        headers: {
          "X-Relay-Client": "workspace",
          Origin: "https://elsewhere.invalid",
        },
      })
    ).status,
    403,
  );
  await f.post("stop", { run });
  await f.post("agent", {
    ...p.agents[0],
    type: "api",
    model: "fixture",
    base: "https://api.deepseek.com",
    keyEnv: "RELAY_KEY_TEST_ABSENT",
  });
  const k = await f.post("start", {
    task: "must fail before network",
    rounds: 1,
  });
  await until(
    async () =>
      (await f.state()).runs.find((x) => x.id === k.id)?.status === "failed",
  );
});

test("disconnect and remove revoke old web credentials while keeping the agent history", async (t) => {
  const f = await fixture(t);
  const a = f.ctx.project.agents[0];
  await f.post("agent", { ...a, type: "web" });
  const first = await f.post("invite", { id: a.id });
  const pair = (code) =>
    fetch(f.base + "/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
  const { token } = await (await pair(first.invite.split(":")[1])).json();
  const bridge = (d, key = token) =>
    fetch(f.base + "/bridge", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(d),
    });
  assert.equal((await f.state()).agents[0].connected, false);
  await bridge({ action: "next" });
  assert.equal((await f.state()).agents[0].connected, true);
  const { id: run } = await f.post("start", {
    task: "keep history",
    rounds: 1,
  });
  await assert.rejects(f.post("remove", { id: a.id }), /409/);
  await assert.rejects(f.post("disconnect", { id: a.id }), /409/);
  const next = await (await bridge({ action: "next" })).json();
  assert.equal(
    (
      await bridge({
        action: "reply",
        turn: next.turn,
        text: "saved web reply",
      })
    ).status,
    200,
  );
  const handoff = await f.post("handoff", { run });
  await f.post("reply", {
    run,
    turn: handoff.turn,
    text: "saved manual reply",
  });
  const unused = await f.post("invite", { id: a.id });
  await f.post("disconnect", { id: a.id });
  assert.equal((await bridge({ action: "next" })).status, 403);
  assert.equal((await pair(unused.invite.split(":")[1])).status, 403);
  assert.equal((await f.state()).agents[0].connected, false);
  const beforeSwitch = await f.post("invite", { id: a.id });
  await f.post("agent", { ...a, type: "manual" });
  await f.post("agent", { ...a, type: "web" });
  assert.equal((await pair(beforeSwitch.invite.split(":")[1])).status, 403);
  const beforeRemove = await f.post("invite", { id: a.id });
  await f.post("remove", { id: a.id });
  assert.equal((await pair(beforeRemove.invite.split(":")[1])).status, 403);
  const state = await f.state();
  assert.equal(
    state.agents.some((v) => v.id === a.id),
    false,
  );
  assert.equal(state.runs[0].status, "done");
  assert.deepEqual(
    state.runs[0].messages.map((m) => m.text),
    ["saved web reply", "saved manual reply"],
  );
});
