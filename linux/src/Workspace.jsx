import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronUp,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import "./workspace.css";

export const opNames = {
  list: "列出目录",
  read: "读取文件",
  create: "新建文件",
  mkdir: "新建文件夹",
  update: "修改文件",
  delete: "删除文件",
};
const join = (a, b) => (a ? `${a}/${b}` : b);
function Tool({ icon: I, label, ...rest }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="ib"
      {...rest}
    >
      <I size={16} />
    </button>
  );
}

export function Workspace({ p, post, dirtyRef, say }) {
  const [dir, D] = useState(""),
    [offset, O] = useState(0),
    [version, V] = useState(0),
    [listing, L] = useState(null),
    [doc, F] = useState(null),
    [text, T] = useState(""),
    [name, N] = useState(""),
    [error, E] = useState(""),
    [busy, B] = useState(false);
  const mounted = useRef(true);
  const dirty = !!doc && (doc.new ? !!(name || text) : text !== doc.original);
  useEffect(() => {
    dirtyRef.current = dirty;
    const stop = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", stop);
    return () => {
      dirtyRef.current = false;
      window.removeEventListener("beforeunload", stop);
    };
  }, [dirty]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let here = true;
    L(null);
    E("");
    post("files", { op: "list", path: dir, offset })
      .then((v) => {
        if (here) L(v);
      })
      .catch((e) => {
        if (here) E(e.message);
      });
    return () => {
      here = false;
    };
  }, [dir, offset, version]);
  const discard = () =>
    !dirty || window.confirm("放弃当前文件中尚未保存的更改？");
  const clear = () => {
    F(null);
    T("");
    N("");
  };
  const visit = (next) => {
    if (!discard()) return;
    clear();
    D(next);
    O(0);
  };
  const action = async (fn) => {
    if (busy) return;
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      if (mounted.current) E(e.message);
    } finally {
      if (mounted.current) B(false);
    }
  };
  async function open(file) {
    const data = await post("files", { op: "read", path: file });
    if (!mounted.current) return;
    const original = data.content.replace(/\r\n/g, "\n");
    F({
      path: file,
      revision: data.revision,
      original,
      crlf: data.content.includes("\r\n") && !/(?<!\r)\n/.test(data.content),
    });
    T(original);
    N("");
  }
  function create(kind) {
    if (!discard()) return;
    F({ new: kind });
    T("");
    N("");
    E("");
  }
  async function save() {
    let file = doc.path;
    if (doc.new) {
      if (!name.trim() || name.includes("/"))
        throw Error("请输入当前目录下的单个名称。");
      file = join(dir, name);
    }
    const op = doc.new || "update";
    const result = await post("files", {
      op,
      path: file,
      revision: doc.revision,
      content: doc.crlf ? text.replace(/\n/g, "\r\n") : text,
    });
    if (!mounted.current || !result.ok) return;
    if (op === "mkdir") clear();
    else await open(file);
    V((v) => v + 1);
    say(op === "mkdir" ? "文件夹已创建" : "文件已保存到项目目录");
  }
  async function remove() {
    if (!window.confirm(`从磁盘永久删除 ${doc.path}？此操作不能撤销。`)) return;
    await post("files", {
      op: "delete",
      path: doc.path,
      revision: doc.revision,
    });
    if (!mounted.current) return;
    clear();
    V((v) => v + 1);
    say("文件已删除");
  }
  return (
    <section className="workspaceFiles" aria-label="项目文件管理">
      <div className="fileRoot">
        <FolderOpen size={16} />
        <code>{p.cwd}</code>
      </div>
      <div className="fileLayout">
        <section className="fileExplorer">
          <header>
            <strong>目录</strong>
            <div>
              <Tool
                icon={FilePlus2}
                label="新建文件"
                disabled={busy}
                onClick={() => create("create")}
              />
              <Tool
                icon={FolderPlus}
                label="新建文件夹"
                disabled={busy}
                onClick={() => create("mkdir")}
              />
              <Tool
                icon={RefreshCw}
                label="刷新目录"
                onClick={() => V((v) => v + 1)}
              />
            </div>
          </header>
          <div className="fileCrumb">
            <Tool
              icon={ChevronUp}
              label="上一级目录"
              disabled={busy || !dir}
              onClick={() => visit(dir.split("/").slice(0, -1).join("/"))}
            />
            <code>{dir || "项目根目录"}</code>
          </div>
          <div className="fileList">
            {listing?.entries.map((v) => {
              const file = join(dir, v.name),
                I = v.kind === "dir" ? Folder : FileText;
              return (
                <button
                  key={file}
                  className={doc?.path === file ? "picked" : ""}
                  disabled={busy}
                  onClick={() =>
                    v.kind === "dir"
                      ? visit(file)
                      : discard() && action(() => open(file))
                  }
                >
                  <I size={16} />
                  <span>{v.name}</span>
                </button>
              );
            })}
            {!listing?.entries.length && (
              <small>
                {listing
                  ? "此目录没有可见文件"
                  : error
                    ? "目录未加载"
                    : "读取中…"}
              </small>
            )}
          </div>
          {(offset > 0 || listing?.next != null) && (
            <footer>
              <Tool
                icon={ArrowLeft}
                label="上一页"
                disabled={!offset}
                onClick={() => O(Math.max(0, offset - 100))}
              />
              <span>
                {offset + 1}–{offset + (listing?.entries.length || 0)}
              </span>
              <Tool
                icon={ArrowRight}
                label="下一页"
                disabled={listing?.next == null}
                onClick={() => O(listing.next)}
              />
            </footer>
          )}
        </section>
        <section className="fileEditor">
          <header>
            <FileCode2 size={16} />
            <b>{doc?.new ? opNames[doc.new] : doc?.path || "文件编辑器"}</b>
            {doc && (
              <>
                <span className="dirty">{dirty ? "未保存" : ""}</span>
                <Tool
                  icon={X}
                  label="关闭文件"
                  disabled={busy}
                  onClick={() => {
                    if (discard()) clear();
                  }}
                />
              </>
            )}
          </header>
          {!doc ? (
            <div className="editorEmpty">
              <FileCode2 size={34} />
              <b>未打开文件</b>
            </div>
          ) : (
            <>
              {doc.new && (
                <label className="fileName">
                  {doc.new === "mkdir" ? "文件夹名称" : "文件名称"}
                  <input
                    autoFocus
                    value={name}
                    onChange={(e) => N(e.target.value)}
                    placeholder={doc.new === "mkdir" ? "docs" : "notes.md"}
                  />
                </label>
              )}
              {doc.new !== "mkdir" && (
                <textarea
                  aria-label="文件内容"
                  className="editorText"
                  spellCheck="false"
                  value={text}
                  onChange={(e) => T(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                      e.preventDefault();
                      if (!busy && dirty) action(save);
                    }
                  }}
                />
              )}
              <footer>
                {!doc.new && (
                  <Tool
                    icon={Trash2}
                    label="删除当前文件"
                    disabled={busy}
                    onClick={() => action(remove)}
                  />
                )}
                <span>{doc.new === "mkdir" ? "目录" : "UTF-8"}</span>
                <button
                  className="btn lime"
                  disabled={busy || (doc.new ? !name.trim() : !dirty)}
                  onClick={() => action(save)}
                >
                  <Save size={14} />
                  {doc.new === "mkdir" ? "创建文件夹" : "保存文件"}
                </button>
              </footer>
            </>
          )}
        </section>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function FileReview({ run, post, reload, say }) {
  const [busy, B] = useState(false),
    q = run.pendingFile,
    v = q.request,
    a = run.members[run.step % run.members.length];
  async function decide(approve) {
    B(true);
    try {
      const r = await post("file-review", {
        run: run.id,
        proposal: q.id,
        approve,
      });
      say(r.error || r.status);
      await reload();
    } catch (e) {
      say(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <section className="fileApproval">
      <header>
        <FolderOpen size={17} />
        <h3>待确认的文件变更</h3>
      </header>
      <p>
        {a.name} · {opNames[v.op]} <code>{v.path}</code>
      </p>
      <div className="changeCols">
        {q.before !== null && (
          <div>
            <b>当前内容</b>
            <pre>{q.before || "（空文件）"}</pre>
          </div>
        )}
        {typeof v.content === "string" && (
          <div>
            <b>拟写入的内容</b>
            <pre>{v.content || "（空文件）"}</pre>
          </div>
        )}
      </div>
      <footer>
        <button className="btn" disabled={busy} onClick={() => decide(false)}>
          拒绝变更
        </button>
        <button
          className="btn lime"
          disabled={busy}
          onClick={() => decide(true)}
        >
          {v.op === "delete" ? "确认删除文件" : "批准并应用"}
        </button>
      </footer>
    </section>
  );
}
