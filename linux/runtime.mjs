import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const isWindows = process.platform === "win32";
export const stateDirPath = path.resolve(
  process.env.RELAY_DATA ||
    (isWindows
      ? path.join(
          process.env.LOCALAPPDATA ||
            path.join(os.homedir(), "AppData", "Local"),
          "RelayStudio",
        )
      : path.join(os.homedir(), ".local", "state", "relay-workspace")),
);

export function openWorkbench(port) {
  if (!isWindows || process.env.RELAY_NO_BROWSER === "1") return;
  const p = spawn(
    path.join(process.env.SystemRoot, "explorer.exe"),
    [`http://127.0.0.1:${port}/`],
    { detached: true, stdio: "ignore" },
  );
  p.on("error", () => console.error("请在浏览器中打开终端显示的网址。"));
  p.unref();
}
