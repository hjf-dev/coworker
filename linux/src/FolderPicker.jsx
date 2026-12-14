import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  House,
} from "lucide-react";

export default function FolderPicker({ api, initial, choose, close }) {
  const [view, setView] = useState(null),
    [address, setAddress] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef(0);
  async function browse(cwd, offset = 0) {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const data = await api("folders", { cwd, offset });
      if (request.current !== id) return;
      setView((prev) => ({
        ...data,
        folders:
          offset && prev?.cwd === data.cwd
            ? [...prev.folders, ...data.folders]
            : data.folders,
      }));
      setAddress(data.cwd);
    } catch (e) {
      if (request.current === id) setError(e.message);
    } finally {
      if (request.current === id) setBusy(false);
    }
  }
  useEffect(() => {
    browse(initial);
    return () => {
      request.current++;
    };
  }, [initial]);
  async function confirm() {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const result = await api("project", { cwd: address });
      if (request.current === id) choose(result.id);
    } catch (e) {
      if (request.current === id) setError(e.message);
    } finally {
      if (request.current === id) setBusy(false);
    }
  }
  async function pickNative() {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const { cwd } = await api("pick-folder", {});
      if (cwd && id === request.current) await browse(cwd);
    } catch (e) {
      if (id === request.current) setError(e.message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  return (
    <div className="form folderPicker">
      <form
        className="folderAddress"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) browse(address);
        }}
      >
        <label htmlFor="folder-location">文件夹位置</label>
        <div>
          <button
            className="ib"
            type="button"
            title="主目录"
            aria-label="主目录"
            disabled={busy}
            onClick={() => browse(undefined)}
          >
            <House size={16} />
          </button>
          <button
            className="ib"
            type="button"
            title="上一级文件夹"
            aria-label="上一级文件夹"
            disabled={busy || !view || view.parent === view.cwd}
            onClick={() => browse(view.parent)}
          >
            <ArrowUp size={16} />
          </button>
          <input
            id="folder-location"
            autoComplete="off"
            spellCheck="false"
            value={address}
            disabled={busy}
            onChange={(e) => {
              setAddress(e.target.value);
              setError("");
            }}
          />
          <button
            className="ib"
            type="submit"
            title="前往此路径"
            aria-label="前往此路径"
            disabled={busy || !address}
          >
            <ArrowRight size={16} />
          </button>
        </div>
      </form>
      {(view?.drives || /^[a-z]:[\\/]/i.test(initial)) && (
        <div className="folderDrives">
          {view?.drives?.length > 0 && (
            <label>
              驱动器{" "}
              <select
                value={view.cwd.slice(0, 3).toUpperCase()}
                disabled={busy}
                onChange={(e) => browse(e.target.value)}
              >
                {view.drives.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          )}
          <button className="btn" disabled={busy} onClick={pickNative}>
            <FolderOpen size={16} />
            系统文件夹选择器
          </button>
        </div>
      )}
      <div className="folderChoices" aria-label="子文件夹" aria-busy={busy}>
        {view?.folders.map((n) => (
          <button
            type="button"
            key={n}
            disabled={busy}
            onClick={() =>
              browse(
                view.cwd.replace(/[\\/]$/, "") + (view.separator || "/") + n,
              )
            }
          >
            <Folder size={16} />
            <span>{n}</span>
            <ChevronRight size={14} />
          </button>
        ))}
        {view?.next != null && (
          <button
            type="button"
            disabled={busy}
            onClick={() => browse(view.cwd, view.next)}
          >
            加载更多文件夹
          </button>
        )}
        {!view?.folders.length && (
          <p>
            {busy ? "正在读取目录…" : view ? "没有子文件夹" : "未读取到目录"}
          </p>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <button className="btn" onClick={close}>
          取消
        </button>
        <button
          className="btn lime"
          onClick={confirm}
          disabled={
            busy || !address || (address === view?.cwd && !view.selectable)
          }
        >
          <Check size={15} />
          使用此文件夹
        </button>
      </footer>
    </div>
  );
}
