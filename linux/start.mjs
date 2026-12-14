import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { isWindows, stateDirPath, openWorkbench } from "./runtime.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
process.chdir(root);
const args = process.argv.slice(2);
if (!isWindows) {
  const r = spawnSync("bash", ["./start.sh", ...args], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
async function start() {
  if (args.length && (args.length !== 1 || args[0] !== "--restart"))
    throw Error("用法：start.cmd [--restart]");
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 12))
    throw Error("请安装 Node.js 22.12 或更高版本。");
  const lock = path.join(stateDirPath, "server.lock"),
    infoFile = path.join(stateDirPath, "instance.json");
  let running;
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, "utf8"));
    if (!Number.isSafeInteger(pid) || pid < 1)
      throw Error("服务锁无效，请检查本机数据目录。");
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
      alive = false;
    }
    if (alive) {
      if (!fs.existsSync(infoFile))
        throw Error("服务正在启动或已有旧版本服务，请稍后重试。");
      const info = JSON.parse(fs.readFileSync(infoFile, "utf8"));
      if (
        info.pid !== pid ||
        !Number.isInteger(info.port) ||
        info.port < 1 ||
        info.port > 65535
      )
        throw Error("无法确认运行中的服务。");
      const url = `http://127.0.0.1:${info.port}`;
      const res = await fetch(url + "/api/instance", {
        headers: { "X-Relay-Client": "workspace" },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok || (await res.json()).instance !== info.instance)
        throw Error("原服务身份未确认，不会重启。");
      if (!args.length) {
        console.log("工作台已在运行：" + url);
        openWorkbench(info.port);
        return;
      }
      if (path.relative(info.root, root) !== "")
        throw Error("已有服务来自其他安装目录，未重启。");
      running = { ...info, url };
    }
  }
  const bundled =
    path.relative(process.execPath, path.join(root, "runtime", "node.exe")) ===
    "";
  const runNpm = (command) => {
    const r = spawnSync(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/c", `npm.cmd ${command}`],
      { stdio: "inherit" },
    );
    if (r.status !== 0) throw Error("npm 安装或构建失败，请检查上方输出。");
  };
  if (!bundled) {
    if (
      !fs.existsSync("node_modules/.bin/vite.cmd") ||
      !fs.existsSync(`node_modules/@koromix/koffi-win32-${process.arch}`)
    )
      runNpm("ci --include=dev --no-audit --no-fund");
    runNpm("run build");
  }
  createRequire(import.meta.url)("koffi");
  if (!fs.existsSync("dist/index.html"))
    throw Error("缺少前端资源，请完整解压程序包。");
  if (running) {
    const res = await fetch(running.url + "/api/restart-stop", {
      method: "POST",
      headers: {
        "X-Relay-Client": "workspace",
        "X-Relay-Restart": running.restartKey,
      },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw Error((await res.json()).error || "未能重启。");
    for (let i = 0; i < 100 && fs.existsSync(lock); i++) await delay(50);
    if (fs.existsSync(lock)) throw Error("旧服务尚未退出。");
    process.env.PORT = String(running.port);
  }
  process.env.RELAY_OPEN_BROWSER = "1";
  await import("./server.mjs");
}
try {
  await start();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
