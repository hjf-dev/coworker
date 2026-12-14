import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

export async function fixture(t, extra = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "relay-test-"));
  const srv = spawn(process.execPath, ["server.mjs"], {
    env: {
      ...process.env,
      RELAY_DATA: path.join(tmp, ".state"),
      RELAY_PROJECT: tmp,
      PORT: "0",
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exit = once(srv, "exit");
  t.after(async () => {
    srv.kill();
    await exit;
    fs.rmSync(tmp, { force: true, recursive: true });
  });
  const base = await Promise.race([
    once(srv.stdout, "data").then(([b]) => String(b).trim().split(" ").at(-1)),
    exit.then(() => {
      throw Error("server exited");
    }),
  ]);
  async function api(route, data) {
    const r = await fetch(base + "/api/" + route, {
      method: data ? "POST" : "GET",
      headers: {
        "X-Relay-Client": "workspace",
        "Content-Type": "application/json",
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const d = await r.json();
    if (!r.ok) throw Error(`${r.status}: ${d.error}`);
    return d;
  }
  const ctx = await api("state");
  const project = ctx.project.id;
  return {
    base,
    tmp,
    ctx,
    post: (s, d) => api(s, { project, ...d }),
    state: async () => (await api("state")).project,
  };
}
export async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  throw Error("condition timed out");
}
