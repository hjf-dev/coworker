import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, randomBytes } from "node:crypto";
import { execFile, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { workspace, projectFolder } from "./workspace.mjs";
import { validWinName } from "./windows-paths.mjs";
import { fileInstructions, fileRequest, recordFile } from "./file-turns.mjs";
import { webTurnMonitor } from "./web-turns.mjs";
import { liveTurn, readModelStream } from "./model-stream.mjs";
import { memoryHeading } from "./memory-selection.mjs";
import { assignmentOf, maxResponsibilities } from "./model-assignment.mjs";
import { isWindows, stateDirPath, openWorkbench } from "./runtime.mjs";
import {
  memoryTurn,
  recall,
  storeMemory,
  summaryPrompt,
} from "./api-memory.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const dir = stateDirPath;
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const stateDir = fs.realpathSync.native(dir);
const fileOp = (p, request, preview) =>
  workspace(p.cwd, stateDir, request, preview);
const lockPath = path.join(dir, "server.lock");
const instanceFile = path.join(dir, "instance.json");
const instance = randomUUID(),
  restartKey = randomBytes(32).toString("hex");
if (fs.existsSync(lockPath)) {
  const pid = Number(fs.readFileSync(lockPath, "utf8"));
  let alive = false;
  try {
    if (Number.isInteger(pid) && pid > 0) {
      process.kill(pid, 0);
      alive = true;
    }
  } catch (e) {
    alive = e.code === "EPERM";
  }
  if (alive) throw Error(`此数据目录已有 Relay 服务（PID ${pid}）。`);
  fs.unlinkSync(lockPath);
}
fs.writeFileSync(lockPath, String(process.pid), { flag: "wx", mode: 0o600 });
process.on("exit", () => {
  try {
    if (isWindows) fs.rmSync(instanceFile, { force: true });
    fs.unlinkSync(lockPath);
  } catch {}
});
const file = path.join(dir, "state.json");
const uid = () => randomUUID();
const secret = () => randomBytes(32).toString("hex");
const agent = (name, type, role) => ({
  id: uid(),
  name,
  type,
  role,
  token: secret(),
  write: false,
});
const project = (cwd) => ({
  id: uid(),
  name: path.basename(cwd) || cwd,
  cwd,
  created: Date.now(),
  agents: [
    agent("Codex", "manual", "开发工程师"),
    agent("Trae", "manual", "代码审查员"),
  ],
  runs: [],
});
const db = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file, "utf8"))
  : {
      projects: [
        project(
          fs.realpathSync.native(process.env.RELAY_PROJECT || process.cwd()),
        ),
      ],
    };
const save = () => {
  fs.writeFileSync(file + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
};
for (const p of db.projects)
  for (const r of p.runs)
    if (r.status === "active") {
      r.status = "interrupted";
      r.error = "服务已重启。请检查上一轮的文件更改，再决定是否重试。";
    }
save();
const codexBin = process.env.RELAY_CODEX_BIN || "codex";
const hasCodex =
  spawnSync(codexBin, ["--version"], { timeout: 5000, stdio: "ignore" })
    .status === 0;
const jobs = new Map(),
  streams = new Map(),
  keys = new Map(),
  seen = new Map(),
  invitations = new Map();
function revoke(a) {
  a.token = secret();
  seen.delete(a.id);
  for (const [code, v] of invitations)
    if (v.a === a.id) invitations.delete(code);
}
function windows() {
  if (isWindows) fail("桌面窗口接力使用 Linux 窗口工具，请使用 API 工作台。");
  const out = spawnSync("wmctrl", ["-lpGx"], {
    encoding: "utf8",
    timeout: 2000,
  });
  if (out.status !== 0) return [];
  return out.stdout
    .trim()
    .split("\n")
    .flatMap((line) => {
      const v = line.trim().split(/\s+/);
      return /^0x[0-9a-f]+$/i.test(v[0])
        ? [{ id: v[0], pid: v[2], app: v[7], title: v.slice(9).join(" ") }]
        : [];
    });
}
const fail = (msg, code = 400) => {
  throw Object.assign(new Error(msg), { code });
};
const requireText = (s, max, label) =>
  typeof s === "string" && s.trim() && s.length <= max
    ? s.trim()
    : fail(`${label}不能为空，且不能超过 ${max} 个字符。`);
const current = (r) => r.members[r.step % r.members.length];
const active = (p) => p.runs.find((r) => r.status === "active");
const turn = (r) => `${r.id}:${r.step}:${r.attempt}`;
const web = webTurnMonitor((r, key, error) => {
  if (r.status !== "active" || r.pendingFile || turn(r) !== key) return;
  r.status = "failed";
  r.error = error;
  r.updated = Date.now();
  save();
});
const lock = (p) => {
  if (active(p)) fail("协作进行中，请先停止当前任务。", 409);
};
const pub = ({ token, ...a }) => ({
  ...a,
  ...(a.type === "api"
    ? { hasKey: Boolean(keys.has(a.id) || (a.keyEnv && process.env[a.keyEnv])) }
    : {}),
  connected: Date.now() - (seen.get(a.id) || 0) < 35000,
});
function checkAutomatic(agents) {
  const missing = agents.find(
    (a) =>
      a.type === "manual" ||
      (["mcp", "web"].includes(a.type) && !pub(a).connected),
  );
  if (missing)
    fail(`${missing.name} 尚未接入自动通道，请先连接网页或 IDE 工具。`, 409);
}
const findP = (id) =>
  db.projects.find((p) => p.id === id) || fail("项目不存在。", 404);
const findA = (p, id) =>
  p.agents.find((a) => a.id === id) || fail("Agent 不存在。", 404);
function prompt(p, r) {
  const memory = r.recalled ? `\n\n${memoryHeading}\n${r.recalled}` : "";
  return basePrompt(p, r) + memory + fileInstructions(r);
}
function basePrompt(p, r) {
  const a = current(r);
  const { role, responsibilities } = a.type === "api" ? assignmentOf(a) : a;
  const assignment = responsibilities
    ? `\n你负责的工作：\n${responsibilities}\n`
    : "";
  const prior = r.messages
    .map((m) => `[第 ${m.round} 轮 · ${m.name}]\n${m.text}`)
    .join("\n\n");
  return `你是 ${a.name}，角色：${role}。你正在参加顺序协作，第 ${Math.floor(r.step / r.members.length) + 1}/${r.rounds} 轮。${assignment}\n项目目录：${p.cwd}\n参与者：${r.members.map((x) => x.name).join(" → ")}\n请结合已有交接推进任务，明确已验证结果、未完成事项和给下一位的建议。没有工具时不要声称已经读写文件。\n\n用户任务：\n${r.task}\n\n此前回复：\n${prior.length > 64000 ? "[较早回复已截断]\n" : ""}${prior.slice(-64000) || "暂无"}`;
}
function advance(p, r, key, text, confirmedByUser = false) {
  if (r.status !== "active" || r.pendingFile || turn(r) !== key)
    fail("轮次已变化，未提交过期回复。", 409);
  const a = current(r);
  text = requireText(text, 120000, "回复");
  const req = r.fileMode && r.fileMode !== "off" && fileRequest(text);
  if (req) {
    if ((r.fileCount || 0) >= 12)
      fail("本次发言的文件请求已达上限，请用普通文本完成交接。", 409);
    r.fileCount = (r.fileCount || 0) + 1;
    web.clear(r);
    r.attempt++;
    r.updated = Date.now();
    try {
      if (["list", "read"].includes(req.op))
        recordFile(r, a, req, fileOp(p, req), "已读取");
      else {
        if (r.fileMode !== "review") fail("本次任务仅授权读取文件。", 403);
        const { before } = fileOp(p, req, true);
        r.pendingFile = { id: uid(), request: req, before };
      }
    } catch (e) {
      recordFile(r, a, req, { error: e.message }, "未执行");
    }
    save();
    if (!r.pendingFile) kick(p, r);
    return;
  }
  web.clear(r);
  r.messages.push({
    agent: a.id,
    name: a.name,
    round: Math.floor(r.step / r.members.length) + 1,
    at: Date.now(),
    text,
    ...(confirmedByUser ? { source: "user-confirmed" } : {}),
  });
  delete r.fileContext;
  delete r.fileCount;
  r.step++;
  r.updated = Date.now();
  if (r.step === r.members.length * r.rounds && !memoryTurn(r))
    r.status = "done";
  save();
  if (r.status === "active") kick(p, r);
}
function codex(p, a, input, signal) {
  return new Promise((resolve, reject) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "relay-"));
    const output = path.join(tmp, "reply");
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !key.startsWith("RELAY_KEY_") &&
          !["DEEPSEEK_API_KEY", "RELAY_TOKEN"].includes(key),
      ),
    );
    const child = spawn(
      codexBin,
      [
        "exec",
        "-c",
        'approval_policy="never"',
        "--sandbox",
        a.write ? "workspace-write" : "read-only",
        "--ephemeral",
        "--skip-git-repo-check",
        "-C",
        p.cwd,
        "-o",
        output,
        "-",
      ],
      { cwd: p.cwd, env, stdio: ["pipe", "ignore", "pipe"], detached: true },
    );
    const kill = () => {
      try {
        if (isWindows) child.kill();
        else process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    signal.addEventListener("abort", kill, { once: true });
    let err = "";
    child.stderr.on("data", (b) => {
      err = (err + b).slice(-3000);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.once("error", reject);
    child.once("close", (code) => {
      signal.removeEventListener("abort", kill);
      try {
        if (signal.aborted) throw new Error("执行已取消或超时。");
        if (code !== 0)
          throw new Error(
            `Codex 退出（${code}）：${err.trim().split("\n").slice(-2).join(" ").slice(-500)}`,
          );
        resolve(fs.readFileSync(output, "utf8"));
      } catch (e) {
        reject(e);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
}
function endpoint(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail("请输入有效的 API Base URL。");
  }
  if (
    u.search ||
    u.hash ||
    u.username ||
    u.password ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
    )
  )
    fail("API 需使用 HTTPS 或本机 HTTP 地址，且不能包含认证信息或查询参数。");
  return u.href.replace(/\/+$/, "");
}
function keyFor(a) {
  const entry = keys.get(a.id);
  if (entry && entry.base === a.base) return entry.value;
  if (!a.keyEnv) return "";
  if (
    !(
      a.keyEnv === "DEEPSEEK_API_KEY" &&
      new URL(a.base).origin === "https://api.deepseek.com"
    ) &&
    !/^RELAY_KEY_[A-Z0-9_]+$/.test(a.keyEnv)
  )
    fail("自定义密钥变量名须以 RELAY_KEY_ 开头。");
  return process.env[a.keyEnv] || fail(`服务进程缺少环境变量 ${a.keyEnv}。`);
}
function checkApiKeys(agents) {
  for (const a of agents) {
    if (a.type !== "api" || !keyFor(a))
      fail(`请先为 ${a.name} 配置 API Key。`, 409);
  }
}
function directKey(value) {
  if (!value) return "";
  const key = requireText(value, 4096, "API Key");
  if (!/^[\x21-\x7e]+$/.test(key)) fail("API Key 格式无效。");
  return key;
}
const authHeaders = (protocol, key) =>
  protocol === "anthropic"
    ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
    : key
      ? { Authorization: `Bearer ${key}` }
      : {};
async function model(a, input, signal, live) {
  const key = keyFor(a);
  const native = a.protocol === "anthropic";
  const res = await fetch(
    `${endpoint(a.base)}/${native ? "messages" : "chat/completions"}`,
    {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(a.protocol, key),
      },
      body: JSON.stringify({
        model: a.model,
        messages: [{ role: "user", content: input }],
        stream: Boolean(live && a.stream !== false),
        ...(native ? { max_tokens: 4096 } : {}),
      }),
    },
  );
  if (!res.ok)
    throw new Error(
      `模型服务返回 HTTP ${res.status}，请检查地址、模型、密钥和额度。`,
    );
  let answer;
  if (
    live &&
    res.headers.get("content-type")?.toLowerCase().includes("text/event-stream")
  ) {
    answer = await readModelStream(res.body, native, live);
  } else {
    live?.update("buffered");
    const data = await res
      .json()
      .catch(() => fail("模型服务没有返回有效 JSON，请检查 API 地址。"));
    answer = native
      ? data?.content
          ?.filter?.((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
      : data?.choices?.[0]?.message?.content;
  }
  if (typeof answer !== "string" || !answer.trim())
    fail("模型没有返回文本回复。");
  return key ? answer.replaceAll(key, "[密钥已隐藏]") : answer;
}
function kick(p, r) {
  const summarizing = memoryTurn(r);
  const a = summarizing ? r.members.at(-1) : current(r);
  if (a.type === "web") return web.begin(r, turn(r));
  if (!["api", "codex"].includes(a.type)) return;
  const key = turn(r),
    ctl = new AbortController();
  jobs.set(r.id, ctl);
  const timer = setTimeout(() => ctl.abort(), 10 * 60 * 1000);
  Promise.resolve()
    .then(() => {
      if (a.type === "api") {
        if (summarizing && r.summaryDraft) return r.summaryDraft;
        const live = r.mode === "api" ? liveTurn(keyFor(a)) : null;
        if (live) streams.set(r.id, { key, live });
        return model(
          a,
          summarizing ? summaryPrompt(r) : prompt(p, r),
          ctl.signal,
          live,
        );
      }
      return codex(
        p,
        r.fileMode && r.fileMode !== "off" ? { ...a, write: false } : a,
        prompt(p, r),
        ctl.signal,
      );
    })
    .then((text) => {
      if (!summarizing) return advance(p, r, key, text);
      if (r.status !== "active" || turn(r) !== key || ctl.signal.aborted)
        return;
      r.summaryDraft = requireText(text, 14000, "记忆总结");
      save();
      r.memoryPath = storeMemory(p, r, fileOp);
      delete r.summaryDraft;
      delete r.recalled;
      r.status = "done";
      r.updated = Date.now();
      save();
    })
    .catch((e) => {
      if (r.status === "active" && turn(r) === key) {
        r.status = "failed";
        r.error =
          (summarizing ? "记忆未保存：" : `${a.name}：`) +
          (ctl.signal.aborted
            ? "请求超时，请重试。"
            : String(e.message).slice(0, 700));
        r.updated = Date.now();
        save();
      }
    })
    .finally(() => {
      clearTimeout(timer);
      if (jobs.get(r.id) === ctl) jobs.delete(r.id);
      if (streams.get(r.id)?.key === key) streams.delete(r.id);
    });
}
function config(d) {
  const name = requireText(d.name, 40, "名称"),
    role = requireText(d.role, 120, "角色");
  if (!["codex", "mcp", "api", "manual", "web"].includes(d.type))
    fail("不支持的适配器。");
  const v = {
    name,
    role,
    type: d.type,
    write: d.type === "codex" && d.write === true,
  };
  if (d.type === "api") {
    if (d.responsibilities !== undefined) {
      if (
        typeof d.responsibilities !== "string" ||
        d.responsibilities.length > maxResponsibilities
      )
        fail(`负责的工作须为最多 ${maxResponsibilities} 个字符的文本。`);
      v.responsibilities = d.responsibilities.trim();
    }
    v.base = endpoint(d.base);
    if (d.stream === false) v.stream = false;
    if (d.protocol && !["chat", "anthropic"].includes(d.protocol))
      fail("未知模型接口协议。");
    if (d.protocol === "anthropic") v.protocol = "anthropic";
    v.model = requireText(d.model, 150, "模型 ID");
    v.keyEnv = String(d.keyEnv || "").trim();
    if (
      v.keyEnv &&
      !/^RELAY_KEY_[A-Z0-9_]+$/.test(v.keyEnv) &&
      !(
        v.keyEnv === "DEEPSEEK_API_KEY" &&
        new URL(v.base).origin === "https://api.deepseek.com"
      )
    )
      fail("自定义密钥变量须使用 RELAY_KEY_ 前缀。");
  }
  return v;
}
async function read(req) {
  let n = 0;
  const chunks = [];
  for await (const b of req) {
    n += b.length;
    if (n > 800000) fail("请求过大。", 413);
    chunks.push(b);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || "{}");
  } catch {
    fail("JSON 格式错误。");
  }
}
const server = http.createServer(async (req, res) => {
  const json = (data, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  try {
    const port = server.address().port,
      hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const extension =
      ["/pair", "/bridge"].includes(req.url) &&
      /^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || "");
    if (
      !hosts.includes(req.headers.host) ||
      (req.headers.origin &&
        req.headers.origin !== `http://${req.headers.host}` &&
        !extension)
    )
      fail("仅接受本机同源请求。", 403);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    const url = new URL(req.url, `http://${hosts[0]}`),
      route = url.pathname;
    if (route === "/pair" && req.method === "POST") {
      const d = await read(req),
        inv = invitations.get(d.code);
      if (!inv || inv.exp < Date.now()) fail("配对码无效或已过期。", 403);
      const a = findA(findP(inv.p), inv.a);
      if (a.type !== "web") fail("通道类型已改变。");
      revoke(a);
      save();
      return json({ token: a.token, name: a.name });
    }
    if (route === "/bridge" && req.method === "POST") {
      const token = (req.headers.authorization || "").replace(/^Bearer /, "");
      let p, a;
      for (const pp of db.projects) {
        const aa = pp.agents.find(
          (v) => ["mcp", "web"].includes(v.type) && v.token === token,
        );
        if (aa) {
          p = pp;
          a = aa;
          break;
        }
      }
      if (!a) fail("MCP 凭证无效。", 403);
      const d = await read(req);
      if (!p.agents.includes(a) || a.token !== token)
        fail("连接已失效，请重新连接。", 403);
      seen.set(a.id, Date.now());
      if (d.action === "ping") return json({ ok: true });
      let r = active(p);
      if (r && current(r).type === "web") {
        web.snapshot(r); // Enforce wall time even if this request beats the timer callback.
        if (r.status !== "active") r = null;
      }
      if (d.action === "next") {
        if (r && !r.pendingFile && current(r).id === a.id && a.type === "web")
          web.pickup(r);
        return json(
          r && !r.pendingFile && current(r).id === a.id
            ? { turn: turn(r), project: p.cwd, prompt: prompt(p, r) }
            : { waiting: true },
        );
      }
      if (
        d.action === "claim" &&
        a.type === "web" &&
        r &&
        current(r).id === a.id &&
        turn(r) === d.turn
      ) {
        if (r.webClaim === d.turn)
          fail("此轮已送往网页。请核对原对话后重试，避免重复发送。", 409);
        if (r.pendingFile || !web.claim(r, d.reportsProgress === true))
          fail("本轮已结束。", 409);
        r.webClaim = d.turn;
        save();
        return json({ ok: true, reportsProgress: d.reportsProgress === true });
      }
      if (
        d.action === "progress" &&
        a.type === "web" &&
        r &&
        !r.pendingFile &&
        current(r).id === a.id &&
        r.webClaim === d.turn &&
        turn(r) === d.turn
      ) {
        if (!web.progress(r, d)) fail("无效或已结束的网页进度。", 409);
        return json({ ok: true });
      }
      if (
        d.action === "fault" &&
        a.type === "web" &&
        r &&
        current(r).id === a.id &&
        turn(r) === d.turn
      ) {
        r.error = requireText(d.text, 700, "错误");
        web.clear(r);
        r.status = "failed";
        r.updated = Date.now();
        save();
        return json({ ok: true });
      }
      if (d.action === "reply" && r && current(r).id === a.id) {
        advance(p, r, d.turn, d.text);
        return json({
          ok: true,
          ...(r.fileMode && r.fileMode !== "off"
            ? { next: "如仍有协作任务，请继续调用 relay_next。" }
            : {}),
        });
      }
      fail("当前没有该 Agent 的轮次。", 409);
    }
    if (route.startsWith("/api/")) {
      if (req.headers["x-relay-client"] !== "workspace")
        fail("客户端校验失败。", 403);
      if (isWindows && route === "/api/instance" && req.method === "GET")
        return json({ instance });
      if (isWindows && route === "/api/restart-stop" && req.method === "POST") {
        if (req.headers["x-relay-restart"] !== restartKey)
          fail("无效的重启凭证。", 403);
        if (db.projects.some(active)) fail("协作仍在进行，请先停止任务。", 409);
        server.close();
        res.once("finish", () => process.exit(0));
        return json({ ok: true });
      }
      if (route === "/api/state" && req.method === "GET") {
        const p = findP(url.searchParams.get("project") || db.projects[0].id);
        return json({
          projects: db.projects.map(({ id, name, cwd }) => ({ id, name, cwd })),
          project: {
            ...p,
            agents: p.agents.map(pub),
            runs: p.runs.map((r) => {
              const webProgress = web.snapshot(r);
              const { fileContext, summaryDraft, recalled, ...v } = r;
              const s = streams.get(r.id);
              const apiProgress =
                r.status === "active" && !r.pendingFile && s?.key === turn(r)
                  ? s.live.snapshot()
                  : undefined;
              return { ...v, webProgress, apiProgress };
            }),
          },
          hasCodex,
          apiStreaming: true,
          memorySelection: true,
          modelResponsibilities: true,
          extensionPath: path.join(root, "extension"),
        });
      }
      if (req.method !== "POST") fail("方法不支持。", 405);
      const d = await read(req);
      if (route === "/api/folders")
        return json(
          await projectFolder(d.cwd ?? os.homedir(), stateDir, true, d.offset),
        );
      if (route === "/api/pick-folder") {
        try {
          const { stdout } = await promisify(execFile)(
            isWindows
              ? path.join(
                  process.env.SystemRoot,
                  "System32",
                  "WindowsPowerShell",
                  "v1.0",
                  "powershell.exe",
                )
              : "zenity",
            isWindows
              ? [
                  "-NoProfile",
                  "-STA",
                  "-Command",
                  "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; try { if ($d.ShowDialog() -eq 'OK') { [Console]::Write($d.SelectedPath) } } finally { $d.Dispose() }",
                ]
              : [
                  "--file-selection",
                  "--directory",
                  "--title=选择 Relay 项目文件夹",
                ],
            { timeout: 90000, maxBuffer: 16384, windowsHide: true },
          );
          return json({ cwd: stdout.trimEnd() || null });
        } catch (e) {
          if (e.code === 1 && !e.stderr?.trim()) return json({ cwd: null });
          fail("无法打开系统文件夹选择器，请直接填写本机目录。");
        }
      }
      if (route === "/api/project") {
        const cwd = await projectFolder(d.cwd, stateDir);
        let p = db.projects.find((p) => path.relative(p.cwd, cwd) === "");
        if (!p) {
          p = project(cwd);
          db.projects.push(p);
          save();
        }
        return json({ id: p.id });
      }
      const p = findP(d.project);
      if (route === "/api/model-list") {
        const base = endpoint(d.base),
          old = d.id ? findA(p, d.id) : null;
        const key =
          directKey(d.apiKey) ||
          (old?.type === "api" && base === old.base && keyFor(old));
        if (!key) fail("请先输入该接口的 API Key。");
        const r = await fetch(base + "/models", {
          headers: authHeaders(d.protocol, key),
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        });
        if (!r.ok)
          fail(
            `读取模型列表失败（HTTP ${r.status}）。可直接填写控制台中的模型 ID。`,
          );
        const body = await r.json().catch(() => null);
        const models = Array.isArray(body?.data)
          ? body.data
              .map((m) => m?.id)
              .filter(
                (id) =>
                  typeof id === "string" &&
                  id.length <= 150 &&
                  !id.includes(key),
              )
              .slice(0, 500)
          : [];
        if (!models.length) fail("此接口未提供模型列表，请直接填写模型 ID。");
        return json({ models: [...new Set(models.filter((id) => id.trim()))] });
      }
      if (route === "/api/files") return json(fileOp(p, d));
      if (route === "/api/windows") return json({ windows: windows() });
      if (route === "/api/window") {
        const a = findA(p, d.id);
        if (a.type !== "manual") fail("不是窗口通道。");
        const w =
          windows().find((v) => v.id === d.window) ||
          fail("窗口已关闭或不可见。");
        a.window = { id: w.id, pid: w.pid, app: w.app };
        save();
        return json({ ok: true });
      }
      if (route === "/api/focus") {
        const a = findA(p, d.id),
          k = a.window;
        const w =
          k &&
          windows().find(
            (v) => v.id === k.id && v.pid === k.pid && v.app === k.app,
          );
        if (
          !w ||
          spawnSync("wmctrl", ["-ia", w.id], { timeout: 2000 }).status !== 0
        )
          fail("无法切换到已绑定的窗口，请手动切换。");
        return json({ ok: true });
      }
      if (route === "/api/invite") {
        const a = findA(p, d.id);
        if (a.type !== "web") fail("不是网页通道。");
        for (const [k, v] of invitations)
          if (v.a === a.id || v.exp < Date.now()) invitations.delete(k);
        const code = randomBytes(9).toString("base64url");
        invitations.set(code, { p: p.id, a: a.id, exp: Date.now() + 300000 });
        return json({ invite: `${port}:${code}` });
      }
      if (route === "/api/agent") {
        lock(p);
        const v = config(d);
        const id = d.id || uid();
        const key = directKey(d.apiKey);
        if (key && v.type !== "api") fail("仅 API 模型可以配置 API Key。");
        if (d.mode === "api") {
          if (v.type !== "api") fail("请添加 API 模型。");
          if (!key) checkApiKeys([{ ...v, id }]);
        }
        if (d.id) {
          const a = findA(p, d.id);
          if (a.type !== d.type) revoke(a);
          if (
            v.type === "api" &&
            a.type === "api" &&
            v.responsibilities === undefined &&
            a.responsibilities !== undefined
          )
            v.responsibilities = a.responsibilities;
          p.agents[p.agents.indexOf(a)] = {
            ...v,
            id: a.id,
            token: a.token,
            ...(a.type === "manual" && d.type === "manual" && a.window
              ? { window: a.window }
              : {}),
          };
        } else {
          if (p.agents.length >= 16) fail("每个项目最多 16 个 Agent。");
          p.agents.push({ ...v, id, token: secret() });
        }
        if (keys.get(id)?.base !== v.base || v.type !== "api") keys.delete(id);
        if (key) keys.set(id, { base: v.base, value: key });
        save();
        return json({ ok: true });
      }
      if (route === "/api/remove") {
        lock(p);
        revoke(findA(p, d.id));
        keys.delete(d.id);
        p.agents = p.agents.filter((a) => a.id !== d.id);
        save();
        return json({ ok: true });
      }
      if (route === "/api/disconnect") {
        lock(p);
        const a = findA(p, d.id);
        revoke(a);
        delete a.window;
        save();
        return json({ ok: true });
      }
      if (route === "/api/order") {
        lock(p);
        if (
          !Array.isArray(d.ids) ||
          d.ids.length !== p.agents.length ||
          new Set(d.ids).size !== p.agents.length
        )
          fail("顺序无效。");
        p.agents = d.ids.map((id) => findA(p, id));
        save();
        return json({ ok: true });
      }
      if (route === "/api/connection") {
        const a = findA(p, d.id);
        if (a.type !== "mcp") fail("不是 MCP 适配器。");
        const entry = {
          command: process.execPath,
          args: [path.join(root, "bridge.mjs")],
          env: { RELAY_URL: `http://${hosts[0]}`, RELAY_TOKEN: a.token },
        };
        return json({ name: `relay-${a.id.slice(0, 8)}`, entry });
      }
      if (route === "/api/register-codex") {
        const a = findA(p, d.id);
        if (a.type !== "mcp" || !hasCodex)
          fail("需要本机 Codex CLI 和 IDE 桥接通道。");
        const name = `relay-${a.id.slice(0, 8)}`;
        const x = spawnSync(
          codexBin,
          [
            "mcp",
            "add",
            name,
            "--env",
            `RELAY_URL=http://${hosts[0]}`,
            "--env",
            `RELAY_TOKEN=${a.token}`,
            "--",
            process.execPath,
            path.join(root, "bridge.mjs"),
          ],
          { timeout: 6000, stdio: "ignore" },
        );
        if (x.status !== 0) fail("Codex 注册失败，请使用手动配置。");
        return json({ ok: true });
      }
      if (route === "/api/start") {
        lock(p);
        const task = requireText(d.task, 100000, "任务");
        const rounds = Number(d.rounds);
        if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5)
          fail("轮数须为 1 至 5。");
        const apiOnly = d.mode === "api";
        const members = apiOnly
          ? p.agents.filter((a) => a.type === "api")
          : p.agents;
        if (!members.length)
          fail(apiOnly ? "请先添加 API 模型。" : "请先添加 Agent。");
        if (apiOnly) checkApiKeys(members);
        if (d.autoOnly === true) checkAutomatic(members);
        const fileMode = d.fileMode ?? "off";
        if (!["off", "read", "review"].includes(fileMode))
          fail("未知的工作区权限。");
        if (apiOnly || fileMode !== "off") fileOp(p, { op: "list", path: "" });
        const r = {
          id: uid(),
          ...(apiOnly
            ? {
                mode: "api",
                recalled: recall(p, fileOp, d.memoryIds),
                memoryIds: d.memoryIds ?? [],
              }
            : {}),
          task,
          autoOnly: d.autoOnly === true,
          fileMode,
          rounds,
          members: members.map(({ token, ...v }) => ({ ...v })),
          created: Date.now(),
          updated: Date.now(),
          step: 0,
          attempt: 1,
          status: "active",
          messages: [],
        };
        p.runs.unshift(r);
        save();
        kick(p, r);
        return json({ id: r.id });
      }
      const r = p.runs.find((v) => v.id === d.run) || fail("会话不存在。", 404);
      if (route === "/api/confirm-web-reply") {
        lock(p);
        if (
          r.status !== "failed" ||
          current(r).type !== "web" ||
          r.pendingFile ||
          r.webClaim !== turn(r) ||
          d.turn !== turn(r)
        )
          fail("不能在这一轮补交网页回复。", 409);
        const text = requireText(d.text, 120000, "原网页的完整回复");
        if (r.fileMode && r.fileMode !== "off" && fileRequest(text))
          fail("此处只接收最终回复。文件操作请求仍需经过原文件流程。");
        const members = r.members.map((a) => pub(findA(p, a.id)));
        const remaining = Math.min(
          members.length,
          members.length * r.rounds - r.step - 1,
        );
        if (r.autoOnly)
          checkAutomatic(
            Array.from(
              { length: remaining },
              (_, i) => members[(r.step + 1 + i) % members.length],
            ),
          );
        // Preserve the stopped turn's identity and author. Do not kick or resend it.
        members[r.step % members.length] = {
          ...members[r.step % members.length],
          name: current(r).name,
        };
        r.members = members;
        p.runs = [r, ...p.runs.filter((other) => other !== r)];
        r.status = "active";
        r.error = "";
        advance(p, r, d.turn, text, true);
        return json({ ok: true });
      }
      if (route === "/api/file-review") {
        const q = r.pendingFile;
        if (
          r.status !== "active" ||
          r.fileMode !== "review" ||
          !q ||
          q.id !== d.proposal
        )
          fail("变更请求已失效。", 409);
        if (typeof d.approve !== "boolean") fail("请选择批准或拒绝。");
        let result = { rejected: true },
          status = "已拒绝";
        if (d.approve) {
          try {
            result = fileOp(p, q.request);
            status = "已应用";
          } catch (e) {
            result = { error: e.message };
            status = "未执行";
          }
        }
        recordFile(r, current(r), q.request, result, status);
        delete r.pendingFile;
        r.updated = Date.now();
        r.attempt++;
        save();
        kick(p, r);
        return json({ status, ...result });
      }
      if (route === "/api/stop" && r.status === "active") {
        web.clear(r);
        if (r.pendingFile) {
          recordFile(
            r,
            current(r),
            r.pendingFile.request,
            { cancelled: true },
            "已取消",
          );
          delete r.pendingFile;
        }
        r.status = "stopped";
        r.updated = Date.now();
        jobs.get(r.id)?.abort();
        save();
        return json({ ok: true });
      }
      if (
        route === "/api/retry" &&
        ["failed", "interrupted", "stopped"].includes(r.status)
      ) {
        lock(p);
        if (r.autoOnly) checkAutomatic(r.members.map((a) => findA(p, a.id)));
        if (r.pendingFile) {
          recordFile(
            r,
            current(r),
            r.pendingFile.request,
            { cancelled: true },
            "已取消",
          );
          delete r.pendingFile;
        }
        const members = r.members.map((a) => {
          if (
            r.mode === "api" &&
            memoryTurn(r) &&
            (r.summaryDraft || a.id !== r.members.at(-1).id)
          )
            return a;
          const live = p.agents.find((v) => v.id === a.id);
          if (r.mode === "api" && live?.type !== "api")
            fail("原 API 模型已移除，请新建任务。");
          return live ? pub(live) : fail("原参与者已移除，请新建任务。");
        });
        if (r.mode === "api" && !r.summaryDraft)
          checkApiKeys(memoryTurn(r) ? members.slice(-1) : members);
        r.members = members;
        p.runs = [r, ...p.runs.filter((x) => x !== r)];
        r.attempt++;
        r.status = "active";
        r.error = "";
        r.updated = Date.now();
        save();
        kick(p, r);
        return json({ ok: true });
      }
      if (
        route === "/api/handoff" &&
        r.status === "active" &&
        !r.pendingFile &&
        ["manual", "mcp"].includes(current(r).type)
      )
        return json({ prompt: prompt(p, r), turn: turn(r) });
      if (
        route === "/api/reply" &&
        r.status === "active" &&
        current(r).type === "manual"
      ) {
        advance(p, r, d.turn, d.text);
        return json({ ok: true });
      }
      fail("操作无效或轮次已变化。", 409);
    }
    if (req.method !== "GET") fail("方法不支持。", 405);
    const build = path.join(root, "dist"),
      resource = decodeURIComponent(route === "/" ? "/index.html" : route);
    if (isWindows && !resource.slice(1).split("/").every(validWinName))
      fail("资源不存在。", 404);
    const target = path.resolve(build, "." + resource);
    if (
      !target.startsWith(build + path.sep) ||
      !fs.existsSync(target) ||
      !fs.statSync(target).isFile()
    )
      fail("资源不存在。", 404);
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader(
      "Content-Type",
      {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".png": "image/png",
      }[path.extname(target)] || "application/octet-stream",
    );
    fs.createReadStream(target).pipe(res);
  } catch (e) {
    json({ error: e.message }, Number.isInteger(e.code) ? e.code : 500);
  }
});
server.once("listening", () => {
  const port = server.address().port;
  if (isWindows)
    fs.writeFileSync(
      instanceFile,
      JSON.stringify({ instance, restartKey, root, pid: process.pid, port }),
    );
  console.log(`Relay: http://127.0.0.1:${port}`);
  if (process.env.RELAY_OPEN_BROWSER === "1") openWorkbench(port);
});
if (isWindows && !process.env.PORT)
  server.once("error", (err) => {
    if (err.code !== "EADDRINUSE") throw err;
    server.listen(0, "127.0.0.1");
  });
server.listen(Number(process.env.PORT ?? 4180), "127.0.0.1");
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    for (const ctl of jobs.values()) ctl.abort();
    server.close();
    process.exit(0);
  });
