import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { fixture, until } from "./support.mjs";
import { validWinName, localDrivePath } from "../windows-paths.mjs";

const win = process.platform === "win32";
test("drive-qualified Windows paths support Unicode without accepting devices, streams or aliases", () => {
  assert.equal(localDrivePath("D:/协作 项目/示例/"), "D:\\协作 项目\\示例");
  assert.equal(localDrivePath("C:\\"), "C:\\");
  for (const p of [
    "C:relative",
    "\\Windows",
    "//host/share/path",
    "\\\\?\\C:\\项目",
    "C:\\foo\\..\\bar",
    "D:\\.env",
    "C:/work/CON.txt",
  ])
    assert.throws(() => localDrivePath(p));
  for (const n of [
    "..",
    "x.",
    "x ",
    "a:b",
    ".git",
    "Node_Modules",
    "PRN.md",
    "LPT¹.txt",
    "CON .log",
    "AUX",
    "Work~1",
    "nul",
    "a/b",
    "a\\b",
    "a\0b",
    "com8",
    "a?b",
  ])
    assert.equal(validWinName(n), false, n);
});

test(
  "native Windows: drives, project CRUD, protected folders, file review and persisted API memory",
  { skip: !win },
  async (t) => {
    const f = await fixture(t),
      cwd = path.join(f.tmp, "本地 项目");
    fs.mkdirSync(cwd);
    const view = await f.post("folders", { cwd });
    assert.equal(view.separator, "\\");
    assert.ok(view.drives.includes(path.parse(cwd).root.toUpperCase()));
    assert.equal(
      (await f.post("folders", { cwd: path.parse(cwd).root })).selectable,
      false,
    );
    await assert.rejects(f.post("project", { cwd: path.parse(cwd).root }));
    const { id: project } = await f.post("project", { cwd });
    const post = (route, d) => f.post(route, { project, ...d });
    const files = (d) => post("files", d);
    await files({ op: "mkdir", path: "子目录" });
    const name = "子目录/计划.txt";
    await files({ op: "create", path: name, content: "first\r\n" });
    const read = await files({ op: "read", path: name });
    assert.equal(read.content, "first\r\n");
    await assert.rejects(
      files({ op: "create", path: name, content: "again" }),
      /409/,
    );
    await files({
      op: "update",
      path: name,
      content: "second",
      revision: read.revision,
    });
    await assert.rejects(
      files({ op: "delete", path: name, revision: read.revision }),
      /409/,
    );
    await files({
      op: "delete",
      path: name,
      revision: (await files({ op: "read", path: name })).revision,
    });
    const outside = path.join(f.tmp, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "file"), "outside");
    fs.symlinkSync(outside, path.join(cwd, "junction"), "junction");
    fs.linkSync(path.join(outside, "file"), path.join(cwd, "hard"));
    for (const file of [
      "junction/file",
      "hard",
      "note:stream",
      "NUL",
      ".env",
      "..\\outside",
    ])
      await assert.rejects(files({ op: "read", path: file }));
    await assert.rejects(
      files({ op: "create", path: "junction/other", content: "x" }),
    );
    assert.deepEqual(fs.readdirSync(outside), ["file"]);
    await assert.rejects(
      f.post("project", { cwd: path.join(cwd, "junction") }),
    );
    await assert.rejects(
      f.post("folders", { cwd: path.join(f.tmp, ".state") }),
    );
    let calls = 0;
    const model = http.createServer(async (req, res) => {
      for await (const chunk of req) {
      }
      const text = [
        JSON.stringify({
          relay_file: {
            op: "create",
            path: "reviewed.md",
            content: "approved",
          },
        }),
        "交接完成",
        "记忆已整理",
      ][calls++];
      res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
    });
    model.listen(0, "127.0.0.1");
    await once(model, "listening");
    t.after(() => {
      model.closeAllConnections();
      model.close();
    });
    await post("agent", {
      name: "fixture",
      role: "tester",
      model: "fixture",
      base: `http://127.0.0.1:${model.address().port}`,
      type: "api",
      apiKey: "local-fixture",
    });
    const { id: run } = await post("start", {
      mode: "api",
      task: "检查工作区",
      rounds: 1,
      fileMode: "review",
    });
    const latest = async () =>
      (
        await (
          await fetch(`${f.base}/api/state?project=${project}`, {
            headers: { "X-Relay-Client": "workspace" },
          })
        ).json()
      ).project.runs[0];
    const q = await until(async () => (await latest()).pendingFile);
    assert.ok(!fs.existsSync(path.join(cwd, "reviewed.md")));
    await post("file-review", { run, proposal: q.id, approve: true });
    await until(async () => (await latest()).status === "done");
    assert.equal(calls, 3);
    assert.match(
      fs.readFileSync(path.join(cwd, (await latest()).memoryPath), "utf8"),
      /记忆已整理/,
    );
  },
);

test(
  "Windows portable ZIP: start.cmd, repeat launch, guarded restart on the same port",
  { skip: !win || !process.env.RELAY_PORTABLE_DIR, timeout: 45000 },
  async (t) => {
    const cwd = path.resolve(process.env.RELAY_PORTABLE_DIR),
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "relay-portable-")),
      data = path.join(tmp, "state");
    const manifest = path.join(data, "instance.json"),
      children = [];
    const env = {
      ...process.env,
      RELAY_DATA: data,
      RELAY_PROJECT: cwd,
      RELAY_NO_BROWSER: "1",
      PORT: "0",
    };
    const launch = (args = "") => {
      const c = spawn(process.env.ComSpec, ["/d", "/c", `start.cmd ${args}`], {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      c.stdin.end("\n");
      c.stdout.resume();
      c.stderr.resume();
      children.push(c);
      return once(c, "exit");
    };
    const read = () => {
      try {
        return JSON.parse(fs.readFileSync(manifest, "utf8"));
      } catch {
        return null;
      }
    };
    const req = (s, command, body) =>
      fetch(`http://127.0.0.1:${s.port}/api/${command}`, {
        method: body ? "POST" : "GET",
        headers: {
          "X-Relay-Client": "workspace",
          "X-Relay-Restart": s.restartKey,
          "Content-Type": "application/json",
        },
        body: body && JSON.stringify(body),
      });
    t.after(async () => {
      const s = read();
      if (s) {
        try {
          await req(s, "restart-stop", {});
        } catch {}
      }
      for (const c of children) if (c.exitCode === null) spawnSyncTree(c.pid);
      fs.rmSync(tmp, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    });
    const firstExit = launch(),
      first = await until(read);
    assert.equal((await fetch(`http://127.0.0.1:${first.port}/`)).status, 200);
    assert.equal((await launch())[0], 0);
    const project = (await (await req(first, "state")).json()).project.id;
    const { id: run } = await (
      await req(first, "start", { project, task: "fixture", rounds: 1 })
    ).json();
    assert.equal((await req(first, "restart-stop", {})).status, 409);
    await req(first, "stop", { run, project });
    const secondExit = launch("--restart");
    await firstExit;
    const second = await until(() => {
      const next = read();
      return next && next.instance !== first.instance && next;
    });
    assert.equal(second.port, first.port);
    assert.equal(
      (await (await req(second, "state")).json()).project.runs[0].status,
      "stopped",
    );
    await req(second, "restart-stop", {});
    assert.equal((await secondExit)[0], 0);
  },
);

function spawnSyncTree(pid) {
  // Windows does not propagate a signal from cmd.exe to its child node.exe.
  return spawnSync("taskkill.exe", ["/pid", String(pid), "/t", "/f"], {
    stdio: "ignore",
  });
}
