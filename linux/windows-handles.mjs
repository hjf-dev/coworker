import path from "node:path";
import { createRequire } from "node:module";
import { localDrivePath } from "./windows-paths.mjs";

let api;
function kernel() {
  if (api) return api;
  const k = createRequire(import.meta.url)("koffi").load("kernel32.dll");
  api = {
    open: k.func(
      "intptr_t __stdcall CreateFileW(const char16_t *, uint32_t, uint32_t, void *, uint32_t, uint32_t, intptr_t)",
    ),
    info: k.func("int __stdcall GetFileInformationByHandle(intptr_t, void *)"),
    finalName: k.func(
      "uint32_t __stdcall GetFinalPathNameByHandleW(intptr_t, void *, uint32_t, uint32_t)",
    ),
    close: k.func("int __stdcall CloseHandle(intptr_t)"),
    drives: k.func("uint32_t __stdcall GetLogicalDrives()"),
    driveType: k.func("uint32_t __stdcall GetDriveTypeW(const char16_t *)"),
  };
  return api;
}
const reject = (message) => {
  throw Object.assign(Error(message), { code: 403 });
};
const local = (root) => [2, 3].includes(kernel().driveType(root));
export function windowsDrives() {
  const mask = kernel().drives();
  return Array.from(
    { length: 26 },
    (_, i) => String.fromCharCode(65 + i) + ":\\",
  ).filter((d, i) => mask & (1 << i) && local(d));
}

// Pin each ancestor without delete sharing, then inspect the opened object (not
// a resolved symlink). Deleting or renaming the pinned directory is still refused
// (that needs FILE_SHARE_DELETE), but write sharing is required: without it,
// CreateHardLinkW and MoveFileEx inside the pinned directory fail with EBUSY.
function pin(target, directory) {
  const k = kernel();
  const handle = k.open(target, 0x81, 3, null, 3, 0x02200000, 0); // READ_DATA | READ_ATTRIBUTES, OPEN_EXISTING, BACKUP_SEMANTICS | OPEN_REPARSE_POINT
  if (Number(handle) === -1)
    reject("无法访问路径：文件或目录不存在、正被占用或没有权限。");
  try {
    const info = Buffer.alloc(52); // BY_HANDLE_FILE_INFORMATION
    if (!k.info(handle, info)) reject("无法确认文件信息。");
    const attr = info.readUInt32LE(0);
    if (attr & 0x400) reject("不跟随符号链接、目录联接或其他重解析点。");
    if (Boolean(attr & 0x10) !== directory)
      reject(directory ? "不是可访问的目录。" : "请选择普通文件。");
    if (!directory && info.readUInt32LE(40) !== 1) reject("不读取硬链接文件。");
    const buf = Buffer.alloc(2 * (target.length + 16));
    const len = k.finalName(handle, buf, buf.length / 2, 0);
    const actual = buf.toString("utf16le", 0, Math.min(buf.length, 2 * len));
    if (
      !len ||
      len >= buf.length / 2 ||
      actual.toLowerCase() !== ("\\\\?\\" + target).toLowerCase()
    )
      reject("路径包含别名或已经变化，请重新选择工作区。");
    return () => k.close(handle);
  } catch (e) {
    k.close(handle);
    throw e;
  }
}

export const pinWindowsFile = (target) => pin(target, false);
export function pinWindowsDirectory(raw) {
  const cwd = localDrivePath(raw),
    root = path.win32.parse(cwd).root;
  if (!local(root)) reject("仅支持本地磁盘，不支持网络驱动器。");
  const handles = [];
  const close = () => {
    while (handles.length) handles.pop()();
  };
  try {
    let target = root;
    for (const name of cwd.slice(root.length).split("\\").filter(Boolean)) {
      target = path.win32.join(target, name);
      handles.push(pin(target, true));
    }
    return close;
  } catch (e) {
    close();
    throw e;
  }
}
