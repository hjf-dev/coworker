import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { validWinName, localDrivePath } from "./windows-paths.mjs";
import {
  pinWindowsDirectory,
  pinWindowsFile,
  windowsDrives,
} from "./windows-handles.mjs";

const windows = process.platform === "win32";

const C = fs.constants,
  MAX = 64 * 1024,
  pageSize = 100;
const digest = (b) => createHash("sha256").update(b).digest("hex");
const deny = (message, code = 400) => {
  throw Object.assign(new Error(message), { code });
};
const inside = (p, dir) => {
  const rel = path.relative(dir, p);
  return (
    rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel)
  );
};
const blockedPath = (p, privateDir) =>
  (windows
    ? [
        process.env.SystemRoot,
        process.env.ProgramFiles,
        process.env["ProgramFiles(x86)"],
        process.env.ProgramData,
        privateDir,
      ]
    : ["/proc", "/sys", "/dev", privateDir]
  ).some((d) => d && inside(p, d));
const selectableRoot = (p) =>
  path.dirname(p) !== p && path.relative(os.homedir(), p) !== "";
const reserved = (n) =>
  n.startsWith(".") ||
  n === "node_modules" ||
  /^(id_(rsa|ed25519|ecdsa|dsa)|credentials\.json)$|\.(pem|key|p12|pfx)$/i.test(
    n,
  );
const valid = (n) =>
  n.length > 0 &&
  Buffer.byteLength(n) <= 255 &&
  !reserved(n) &&
  (!windows || validWinName(n)) &&
  !/[\\/\x00-\x1f\x7f]/.test(n);
const fdPath = (fd) => `/proc/self/fd/${fd}`;
const directoryFlags = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW;
const friendly = {
  ENOENT: [404, "文件或目录不存在。"],
  EEXIST: [409, "同名文件或目录已存在。"],
  ENOTDIR: [400, "不是可访问的目录。"],
  ELOOP: [403, "不跟随符号链接。"],
  EACCES: [403, "当前用户没有文件权限。"],
  EPERM: [403, "当前用户没有文件权限。"],
  EROFS: [403, "文件系统为只读。"],
};

// The local user's chooser lists directory names only. It is not an agent tool.
export async function projectFolder(
  raw,
  privateDir,
  browse = false,
  offset = 0,
) {
  if (
    typeof raw !== "string" ||
    !path.isAbsolute(raw) ||
    raw.includes("\0") ||
    raw.length > 4096
  )
    deny("请输入本机文件夹的绝对路径。");
  if (!Number.isSafeInteger(offset) || offset < 0) deny("分页位置无效。");
  const blocked = (cwd) =>
    blockedPath(cwd, privateDir) ||
    cwd
      .slice(path.parse(cwd).root.length)
      .split(path.sep)
      .some((n) => n && !valid(n));
  let fd, release;
  try {
    const cwd = windows ? localDrivePath(raw) : await fs.promises.realpath(raw);
    if (blocked(cwd))
      deny("不能选择隐藏目录、系统设备目录或 Relay 数据目录。", 403);
    let dir = cwd;
    if (windows) release = pinWindowsDirectory(cwd);
    else {
      fd = await fs.promises.open(cwd, directoryFlags);
      dir = fdPath(fd.fd);
      if ((await fs.promises.readlink(dir)) !== cwd)
        deny("目录已变化，请重新选择。", 409);
    }
    const selectable = selectableRoot(cwd);
    if (!browse) return selectable ? cwd : deny("请选择一个具体的工作文件夹。");
    const entries = (await fs.promises.readdir(dir, { withFileTypes: true }))
      .filter(
        (e) =>
          e.isDirectory() && valid(e.name) && !blocked(path.join(cwd, e.name)),
      )
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
    return {
      cwd,
      parent: path.dirname(cwd),
      selectable,
      ...(windows ? { drives: windowsDrives(), separator: path.sep } : {}),
      folders: entries.slice(offset, offset + pageSize),
      next: offset + pageSize < entries.length ? offset + pageSize : null,
    };
  } catch (e) {
    if (friendly[e.code]) {
      const [code, msg] = friendly[e.code];
      deny(msg, code);
    }
    if (typeof e.code === "string") deny("无法访问此文件夹：" + e.code);
    throw e;
  } finally {
    release?.();
    if (fd) await fd.close();
  }
}

function snapshot(target) {
  const release = windows ? pinWindowsFile(target) : null;
  let fd;
  try {
    fd = fs.openSync(
      target,
      windows ? C.O_RDONLY : C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK,
    );
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) deny("仅支持非链接的普通文件。");
    if (st.size > MAX) deny("文件超过 64 KiB，不能在工作台中编辑。", 413);
    const b = Buffer.alloc(MAX + 1);
    let n = 0,
      read;
    while (n < b.length && (read = fs.readSync(fd, b, n, b.length - n, null)))
      n += read;
    if (n > MAX) deny("文件超过 64 KiB。", 413);
    const bytes = b.subarray(0, n);
    let content;
    try {
      content = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes);
    } catch {
      deny("仅支持 UTF-8 文本。");
    }
    if (content.includes("\0")) deny("不支持二进制文件。");
    return { content, revision: digest(bytes), mode: st.mode & 0o777 };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    release?.();
  }
}

// Resolve one directory component per open descriptor. A replaced directory link
// cannot redirect the following file operation to its target.
export function workspace(cwd, privateDir, request, preview = false) {
  const { op, path: rel } = request || {};
  if (!["list", "read", "create", "mkdir", "update", "delete"].includes(op))
    deny("未知文件操作。");
  if (
    typeof rel !== "string" ||
    rel.length > 4096 ||
    (!rel && op !== "list") ||
    (rel && !rel.split("/").every(valid))
  )
    deny("路径必须是工作区内非隐藏的相对路径。");
  const parts = rel ? rel.split("/") : [];
  const absolute = path.join(cwd, rel || ".");
  if (!selectableRoot(cwd) || blockedPath(absolute, privateDir))
    deny("请选择独立项目目录，不能访问系统或 Relay 数据目录。", 403);
  const fds = [];
  let release;
  try {
    const leaf = op === "list" ? null : parts.pop();
    let parent;
    if (windows) {
      parent = path.join(localDrivePath(cwd), ...parts);
      release = pinWindowsDirectory(parent);
    } else {
      let fd = fs.openSync(cwd, directoryFlags);
      fds.push(fd);
      if (fs.readlinkSync(fdPath(fd)) !== cwd)
        deny("工作区路径已变化，请重新选择目录。", 409);
      for (const part of parts) {
        fd = fs.openSync(`${fdPath(fd)}/${part}`, directoryFlags);
        fds.push(fd);
      }
      parent = fdPath(fd);
    }
    const target = leaf === null ? parent : path.join(parent, leaf);
    if (op === "list") {
      const offset = request.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) deny("分页位置无效。");
      const entries = fs
        .readdirSync(parent, { withFileTypes: true })
        .filter(
          (e) =>
            valid(e.name) &&
            (e.isDirectory() || e.isFile()) &&
            !blockedPath(path.join(absolute, e.name), privateDir),
        )
        .map((e) => ({ name: e.name, kind: e.isDirectory() ? "dir" : "file" }))
        .sort(
          (a, b) =>
            a.kind.localeCompare(b.kind) ||
            a.name.localeCompare(b.name, "zh-CN"),
        );
      return {
        entries: entries.slice(offset, offset + pageSize),
        next: offset + pageSize < entries.length ? offset + pageSize : null,
      };
    }
    if (op === "read") {
      const { content, revision } = snapshot(target);
      return { content, revision };
    }
    if (
      ["create", "update"].includes(op) &&
      (typeof request.content !== "string" ||
        !request.content.isWellFormed() ||
        request.content.includes("\0") ||
        Buffer.byteLength(request.content) > MAX)
    )
      deny("内容必须是不超过 64 KiB 的 UTF-8 文本。");
    let before;
    if (op === "update" || op === "delete") {
      before = snapshot(target);
      if (before.revision !== request.revision)
        deny("文件版本已变化。请重新读取后再修改或删除。", 409);
    } else if (fs.lstatSync(target, { throwIfNoEntry: false }))
      deny("同名文件或目录已存在。", 409);
    if (preview) return { before: before?.content ?? null };
    if (op === "mkdir") fs.mkdirSync(target, { mode: 0o755 });
    else if (op === "delete") fs.unlinkSync(target);
    else {
      const tmp = path.join(parent, `.relay-${randomUUID()}`);
      const out = fs.openSync(tmp, "wx", 0o600);
      try {
        try {
          fs.writeFileSync(out, request.content);
          if (before && !windows) fs.fchmodSync(out, before.mode);
        } finally {
          fs.closeSync(out);
        }
        if (op === "create") fs.linkSync(tmp, target);
        else fs.renameSync(tmp, target);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    return { ok: true };
  } catch (e) {
    if (friendly[e.code]) {
      const [code, msg] = friendly[e.code];
      deny(msg, code);
    }
    if (typeof e.code === "string") deny("文件系统操作失败：" + e.code);
    throw e;
  } finally {
    release?.();
    for (const fd of fds.reverse()) fs.closeSync(fd);
  }
}
