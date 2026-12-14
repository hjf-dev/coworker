import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const base = process.env.RELAY_URL,
  token = process.env.RELAY_TOKEN;
async function call(action, extra = {}) {
  const res = await fetch(`${base}/bridge`, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ action, ...extra }),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
const tools = [
  {
    name: "relay_next",
    description:
      "Claim the current Relay turn. Open the returned project before working. If waiting, call again when a task is expected.",
    inputSchema: {
      type: "object",
      properties: {
        wait_seconds: { type: "integer", minimum: 0, maximum: 25 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "relay_reply",
    description:
      "Submit your result and hand off to the next participant. Reuse the exact turn ID from relay_next.",
    inputSchema: {
      type: "object",
      properties: { turn: { type: "string" }, text: { type: "string" } },
      required: ["turn", "text"],
      additionalProperties: false,
    },
  },
];
let timer;
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
async function handle(line) {
  let q;
  try {
    q = JSON.parse(line);
  } catch {
    return send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  }
  if (q.id === undefined) return;
  const ok = (result) => send({ jsonrpc: "2.0", id: q.id, result });
  try {
    if (q.method === "initialize") {
      if (!timer) {
        call("ping").catch(() => {});
        timer = setInterval(() => call("ping").catch(() => {}), 15000);
        timer.unref();
      }
      const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
      return ok({
        protocolVersion: versions.includes(q.params?.protocolVersion)
          ? q.params.protocolVersion
          : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "relay-workspace", version: "0.1.0" },
      });
    }
    if (q.method === "ping") return ok({});
    if (q.method === "tools/list") return ok({ tools });
    if (q.method === "tools/call") {
      const { name, arguments: a = {} } = q.params;
      let data;
      if (name === "relay_next") {
        const end =
          Date.now() +
          Math.min(25, Math.max(0, Number(a.wait_seconds) || 0)) * 1000;
        do {
          data = await call("next");
          if (!data.waiting || Date.now() >= end) break;
          await sleep(600);
        } while (true);
      } else if (name === "relay_reply")
        data = await call("reply", { turn: a.turn, text: a.text });
      else throw new Error("Unknown tool");
      return ok({ content: [{ type: "text", text: JSON.stringify(data) }] });
    }
    send({
      jsonrpc: "2.0",
      id: q.id,
      error: { code: -32601, message: "Method not found" },
    });
  } catch (e) {
    ok({ isError: true, content: [{ type: "text", text: e.message }] });
  }
}
readline
  .createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on("line", handle)
  .on("close", () => process.exit(0));
