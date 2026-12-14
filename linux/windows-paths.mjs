import path from "node:path";

const win = path.win32;
export function validWinName(name) {
  const stem = name.split(".")[0].trimEnd();
  return (
    name.length > 0 &&
    !name.startsWith(".") &&
    !/[\\/:*?"<>|\x00-\x1f\x7f]|[. ]$/.test(name) &&
    !/^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|(?:LPT|COM)[0-9¹²³])$/i.test(
      stem,
    ) &&
    !/~\d+(?:\.|$)/.test(name) &&
    !/^(node_modules|\$recycle\.bin|system volume information)$/i.test(name)
  );
}

export function localDrivePath(raw) {
  if (
    typeof raw !== "string" ||
    !/^[a-z]:[\\/]/i.test(raw) ||
    raw.length > 4096 ||
    !raw.slice(3).split(/[\\/]/).filter(Boolean).every(validWinName)
  ) {
    throw Object.assign(Error("请输入本机盘符下的普通目录，例如 D:\\项目。"), {
      code: 400,
    });
  }
  const normalized = win.normalize(raw);
  return normalized.length === 3 ? normalized : normalized.replace(/\\$/, "");
}
