import { siteByName } from "../extension/site-adapters.js";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  CirclePlus,
  Columns2,
  Copy,
  Cpu,
  Ellipsis,
  ExternalLink,
  Folder,
  FolderOpen,
  GitFork,
  Globe,
  History,
  Layers2,
  LayoutDashboard,
  Link2,
  Menu,
  MessageSquare,
  Monitor,
  Network,
  Paperclip,
  Play,
  Plus,
  Radio,
  Rows2,
  Send,
  Settings2,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import "./style.css";
import { Workspace, FileReview, opNames } from "./Workspace.jsx";
import FolderPicker from "./FolderPicker.jsx";
import ApiStudio from './ApiStudio.jsx';

const modes = {
  manual: "窗口接力",
  web: "网页自动对话",
  mcp: "IDE 工具桥接",
  codex: "Codex CLI",
  api: "兼容模型 API",
};
const canConfirmReply = (r) =>
  r?.status === "failed" &&
  !r.pendingFile &&
  r.members[r.step % r.members.length]?.type === "web" &&
  r.webClaim === `${r.id}:${r.step}:${r.attempt}`;
const connectionStatus = (a) =>
  a.type === "manual"
    ? a.window
      ? "已关联窗口"
      : "未关联窗口"
    : a.type === "web"
      ? a.connected
        ? "标签页在线"
        : "标签页未连接"
      : a.type === "mcp"
        ? a.connected
          ? "工具在线"
          : "等待 IDE 领取"
        : "已配置";
const nav = [
  ["board", "协作工作台", LayoutDashboard],
  ["files", "项目文件", FolderOpen],
  ["agents", "Agent 管理", Boxes],
  ["history", "会话记录", History],
];
const states = {
  done: "轮次完成",
  failed: "执行失败",
  interrupted: "已中断",
  stopped: "已停止",
  active: "进行中",
};
const presets = {
  Codex: ["mcp", "开发工程师"],
  Trae: ["mcp", "代码审查员"],
  Cursor: ["mcp", "开发工程师"],
  DeepSeek: ["web", "方案分析师"],
  ChatGPT: ["web", "协作助手"],
  豆包: ["web", "协作助手"],
  自定义: ["manual", "协作助手"],
};
const time = (x) =>
  new Date(x).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const date = (x) =>
  new Date(x).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const num = (x) => String(x).padStart(2, "0");
async function api(route, data) {
  const r = await fetch("/api/" + route, {
    method: data ? "POST" : "GET",
    headers: {
      "X-Relay-Client": "workspace",
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    cache: "no-store",
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error || "请求失败");
  return d;
}
function IconBtn({ icon: I, label, ...props }) {
  return (
    <button
      type="button"
      className="ib"
      title={label}
      aria-label={label}
      {...props}
    >
      <I size={16} />
    </button>
  );
}
function Brand() {
  return (
    <div className="brand">
      <img src="/relay.svg" alt="" />
      <b>Relay</b>
      <span>STUDIO</span>
    </div>
  );
}
function Dot({ children, tone = "" }) {
  return (
    <span className={"status " + tone}>
      <i />
      {children}
    </span>
  );
}
function Modal({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const b = e.target.getBoundingClientRect();
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          )
            close();
        }
      }}
    >
      <div className="modalHead">
        <h2>{title}</h2>
        <IconBtn label="关闭" icon={X} onClick={close} />
      </div>
      {children}
    </dialog>
  );
}
function AgentForm({ old, save, close }) {
  const [v, V] = useState(
    old || { name: "Cursor", role: "开发工程师", type: "mcp", write: false },
  );
  const [busy, B] = useState(false),
    [err, E] = useState("");
  const set = (k, value) => V({ ...v, [k]: value });
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        B(true);
        try {
          await save(v);
        } catch (e) {
          E(e.message);
        } finally {
          B(false);
        }
      }}
    >
      {!old && (
        <label>
          选择软件
          <div className="presets">
            {Object.keys(presets).map((n) => (
              <button
                key={n}
                type="button"
                className={v.name === n ? "chosen" : ""}
                onClick={() =>
                  V({
                    name: n === "自定义" ? "" : n,
                    role: presets[n][1],
                    type: presets[n][0],
                    write: false,
                  })
                }
              >
                {n}
              </button>
            ))}
          </div>
        </label>
      )}
      <div className="pair">
        <label>
          名称
          <input
            required
            maxLength="40"
            value={v.name}
            onChange={(e) => set("name", e.target.value)}
          />
        </label>
        <label>
          协作角色
          <input
            required
            maxLength="120"
            value={v.role}
            onChange={(e) => set("role", e.target.value)}
          />
        </label>
      </div>
      <label>
        接入方式
        <select
          value={v.type}
          onChange={(e) =>
            V({
              ...v,
              type: e.target.value,
              ...(e.target.value === "api" && !v.base
                ? {
                    base: "https://api.deepseek.com",
                    model: "",
                    keyEnv: "DEEPSEEK_API_KEY",
                  }
                : {}),
            })
          }
        >
          {Object.entries(modes).map(([k, s]) => (
            <option key={k} value={k}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <p className="note">
        {
          {
            manual: "无需密钥。任务复制到原软件，完成后将回复带回工作台。",
            web: "授权一个已登录的聊天页，扩展负责发送任务并回传新回复；无法识别的网页可标定控件。无需密钥。",
            mcp: "在支持 stdio MCP 的 IDE 中配置本地桥接，再让对话中的 AI 领取任务。",
            codex: "启动独立的本地 Codex 会话，不读取已有 IDE 聊天记录。",
            api: "远端模型不能直接访问磁盘；任务开启文件接力后可向 Relay 请求项目文本。",
          }[v.type]
        }
      </p>
      {v.type === "codex" && (
        <label className="check">
          <input
            type="checkbox"
            checked={!!v.write}
            onChange={(e) => set("write", e.target.checked)}
          />
          允许 Codex 修改项目文件
        </label>
      )}
      {v.type === "api" && (
        <>
          <label>
            Base URL
            <input
              required
              type="url"
              value={v.base || ""}
              onChange={(e) => set("base", e.target.value)}
            />
          </label>
          <label>
            模型 ID
            <input
              required
              value={v.model || ""}
              placeholder="填写服务商提供的模型名称"
              onChange={(e) => set("model", e.target.value)}
            />
          </label>
          <label>
            密钥环境变量（本地无密钥模型可留空）
            <input
              value={v.keyEnv || ""}
              placeholder="RELAY_KEY_MYMODEL"
              onChange={(e) => set("keyEnv", e.target.value)}
            />
          </label>
        </>
      )}
      {err && <p className="error">{err}</p>}
      <footer>
        <button type="button" className="btn" onClick={close}>
          取消
        </button>
        <button disabled={busy} className="btn lime" type="submit">
          <Check size={15} />
          {old ? "保存配置" : "加入工作台"}
        </button>
      </footer>
    </form>
  );
}

function App() {
  const [data, D] = useState(null),
    [pid, P] = useState(() => localStorage.getItem("relay-project") || ""),
    [page, G] = useState("board"),
    [modal, M] = useState(null),
    [toast, T] = useState(""),
    [offline, O] = useState(false),
    [mobile, Mobile] = useState(false),
    [layout, L] = useState("grid");
  const [task, Task] = useState(""),
    [autoOnly, setAutoOnly] = useState(true),
    [rounds, Rounds] = useState(1),
    [busy, Busy] = useState(false),
    [attached, Attach] = useState(null);
  const [fileMode, setFileMode] = useState("off"),
    dirtyFile = useRef(false);
  const sequence = useRef(0),
    picker = useRef(),
    toastTimer = useRef();
  const p = data?.project,
    run = p?.runs[0],
    live = p?.runs.find((x) => x.status === "active"),
    cur = live?.members[live.step % live.members.length];
  const say = (s) => {
    T(s);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => T(""), 4500);
  };
  async function reload(id = pid) {
    const n = ++sequence.current;
    try {
      const x = await api(
        "state" + (id ? "?project=" + encodeURIComponent(id) : ""),
      );
      if (n === sequence.current) {
        D(x);
        O(false);
      }
    } catch (e) {
      if (n === sequence.current) {
        O(true);
        if (id && e.message === "项目不存在。") {
          localStorage.removeItem("relay-project");
          P("");
        }
      }
    }
  }
  useEffect(() => {
    reload();
    const t = setInterval(() => reload(), 1900);
    return () => clearInterval(t);
  }, [pid]);
  async function post(route, d = {}) {
    return api(route, { ...d, project: p.id });
  }
  async function act(fn) {
    try {
      await fn();
    } catch (e) {
      say(e.message);
    }
  }
  function selectProject(id, keepTask = false) {
    if (dirtyFile.current && !window.confirm("放弃当前文件中尚未保存的更改？"))
      return;
    sequence.current++;
    P(id);
    localStorage.setItem("relay-project", id);
    M(null);
    G(page === "files" ? "files" : "board");
    Mobile(false);
    if (!keepTask) Task("");
    if (!keepTask || id !== p.id) {
      Attach(null);
      setFileMode("off");
    }
    reload(id);
  }
  const go = (pg) => {
    if (
      pg !== page &&
      dirtyFile.current &&
      !window.confirm("放弃当前文件中尚未保存的更改？")
    )
      return;
    G(pg);
    Mobile(false);
  };
  const copy = async (text) => {
    await navigator.clipboard.writeText(text);
    say("已复制到剪贴板");
  };
  const conn = async (a) => {
    M({ type: "connect", a });
  };
  const setup = async (a, type) => {
    if (a.type !== type) {
      await post("agent", { ...a, type });
      a = { id: a.id, name: a.name, role: a.role, type, write: false };
      await reload();
    }
    if (type === "manual") {
      const v = await post("windows");
      M({ type: "window", a, windows: v.windows });
    } else if (type === "mcp") {
      M({ type: "mcp", a, ...(await post("connection", { id: a.id })) });
    } else if (type === "web") {
      M({ type: "web", a, ...(await post("invite", { id: a.id })) });
    } else M({ type: "agent", a });
  };
  async function handoff(a) {
    const d = await post("handoff", { run: live.id });
    M({ type: "handoff", a, run: live.id, ...d });
  }
  async function start() {
    if (busy || live) return;
    if (!task.trim()) {
      document.querySelector("#task")?.focus();
      say("请先输入共享任务");
      return;
    }
    if (autoOnly) {
      const missing = p.agents.find(
        (a) =>
          a.type === "manual" ||
          (["web", "mcp"].includes(a.type) && !a.connected),
      );
      if (missing) {
        M({ type: "connect", a: missing, automatic: true });
        return;
      }
    }
    Busy(true);
    try {
      await post("start", {
        task:
          task.trim() +
          (attached ? `\n\n附件：${attached.name}\n${attached.text}` : ""),
        rounds,
        autoOnly,
        fileMode,
      });
      Task("");
      Attach(null);
      setFileMode("off");
      await reload();
    } catch (e) {
      say(e.message);
    } finally {
      Busy(false);
    }
  }
  function events() {
    let ev = [
      { at: p.created, text: "已打开项目", detail: p.name, icon: FolderOpen },
    ];
    for (const r of p.runs) {
      for (const e of r.fileEvents || [])
        ev.push({
          at: e.at,
          text: `${e.name} · ${e.status}`,
          detail: `${opNames[e.op] || e.op} ${e.path || "/"}`,
          icon: FolderOpen,
        });
      ev.push({
        at: r.created,
        text: "已分发共享任务",
        detail: r.task.split("\n")[0],
        icon: Send,
      });
      for (const m of r.messages)
        ev.push({
          at: m.at,
          text: `${m.name} 提交回复`,
          detail: `第 ${m.round} 轮`,
          icon: MessageSquare,
        });
      if (r.status !== "active")
        ev.push({
          at: r.updated,
          text: states[r.status],
          detail: r.task.split("\n")[0],
          icon: Activity,
        });
    }
    return ev.sort((a, b) => b.at - a.at).slice(0, 4);
  }
  if (!p || (pid && p.id !== pid))
    return (
      <main className="loading">
        <img width="38" src="/relay.svg" alt="Relay" />
        <p>{offline ? "无法连接本地服务，正在重连" : "正在打开工作台…"}</p>
      </main>
    );
  const title = nav.find((n) => n[0] === page)[1];
  const webTurn = cur?.type === "web" && !live.pendingFile;
  const progress = webTurn ? live.webProgress : null;
  const webStatus =
    webTurn &&
    ({
      pickup: "等待标签页领取任务",
      preparing: "标签页正在准备发送",
      legacy: "已领取发送权，等待最终回复",
      echo: "等待网页显示本轮提问",
      answer: "网页已显示提问，等待新回答",
      streaming: "已识别新回答，等待完成",
    }[progress?.phase] ||
      (live.webClaim === `${live.id}:${live.step}:${live.attempt}`
        ? "已领取发送权，尚未收到最终回复"
        : "等待网页接力"));
  const failedMember =
    run?.status === "failed"
      ? run.members[run.step % run.members.length]
      : null;
  const repairAgent =
    failedMember?.type === "web" &&
    p.agents.find((a) => a.id === failedMember.id && a.type === "web");
  const disabled = !!live;
  function channel(a, i) {
    const mine = run?.messages.filter((m) => m.agent === a.id) || [],
      on = cur?.id === a.id;
    const tint = i % 2 ? "mint" : "violet";
    const I = i % 2 ? Braces : Terminal;
    return (
      <article className={"channel " + tint} key={a.id}>
        <header>
          <span className="agentIcon">
            <I size={22} />
          </span>
          <div className="agentName">
            <h3>{a.name}</h3>
            <small>{a.role}</small>
          </div>
          <Dot tone={on || a.connected || a.window ? "green" : ""}>
            {on ? "当前发言" : connectionStatus(a)}
          </Dot>
          <IconBtn
            icon={Ellipsis}
            label={`${a.name} 通道设置`}
            onClick={() => M({ type: "options", a })}
          />
        </header>
        <div
          className={
            "monitor " +
            (mine.length || (on && progress?.preview) ? "hasMessages" : "")
          }
        >
          <div className="monitorLabels">
            <span>
              <i /> CHANNEL {num(i + 1)}
            </span>
            <span className="freq">▂ ▃ ▅ ▂ ▆ ▃</span>
          </div>
          {mine.length || (on && progress?.preview) ? (
            <div className="messages" tabIndex="0">
              {on && progress?.preview && (
                <div>
                  <small>
                    本轮预览 · 未交接 · {progress.chars} 字
                    {progress.chars > 2000 ? " · 最近 2000 字" : ""}
                  </small>
                  <p>{progress.preview}</p>
                </div>
              )}
              {mine.map((m, j) => (
                <div key={j}>
                  <small>
                    R{num(m.round)} · {time(m.at)}
                  </small>
                  <p>{m.text}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="idle">
              <div className="sprite">
                <em>+</em>
                <img
                  src={i % 2 ? "/signal-unit.svg" : "/terminal-unit.svg"}
                  alt=""
                />
                <em>+</em>
              </div>
              <strong>
                {on && live.pendingFile
                  ? "等待确认文件变更"
                  : on
                    ? a.type === "manual"
                      ? "等待窗口回复"
                      : a.type === "mcp"
                        ? "等待 IDE 领取"
                        : a.type === "web"
                          ? webStatus
                          : "正在处理任务"
                    : "等待协作任务"}
              </strong>
            </div>
          )}
        </div>
        <div className="channelFoot">
          <button
            className="connectAgent"
            aria-label={"连接 " + a.name}
            onClick={() => act(() => conn(a))}
          >
            <Link2 size={14} />
            连接
          </button>
          <button
            className="removeAgent"
            aria-label={"移除 " + a.name}
            title={
              disabled
                ? "请先停止当前协作，再移除 Agent"
                : "移除 Agent，保留会话记录"
            }
            disabled={disabled}
            onClick={() => M({ type: "remove", a })}
          >
            <Trash2 size={14} />
            移除
          </button>
          {on && !live.pendingFile && a.type === "manual" ? (
            <button
              className="turnAction"
              onClick={() => act(() => handoff(a))}
            >
              交接任务 <ArrowUpRight size={14} />
            </button>
          ) : (
            <span>
              <MessageSquare size={13} />
              {mine.length} 条消息
            </span>
          )}
        </div>
      </article>
    );
  }
  return (
    <div className="shell">
      {mobile && (
        <button
          className="scrim"
          aria-label="关闭导航"
          onClick={() => Mobile(false)}
        />
      )}
      <aside className={mobile ? "open" : ""}>
        <Brand />
        <div className="sideDivider" />
        <div className="groupLabel">工作空间</div>
        <nav>
          {nav.map(([k, n, I]) => (
            <button
              key={k}
              className={page === k ? "active" : ""}
              onClick={() => go(k)}
            >
              <I size={17} />
              <span>{n}</span>
              {page === k && <i />}
            </button>
          ))}
        </nav>
        <div className="groupLabel projectsLabel">
          本地项目
          <IconBtn
            label="打开项目"
            icon={Plus}
            onClick={() => M({ type: "project" })}
          />
        </div>
        <div className="projectList">
          {data.projects.map((x) => (
            <button
              key={x.id}
              className={x.id === p.id ? "selected" : ""}
              onClick={() => selectProject(x.id)}
            >
              <Folder size={15} />
              <span>{x.name}</span>
              {x.id === p.id && <i />}
            </button>
          ))}
        </div>
        <div className="sideBottom">
          <button className="guideLink" onClick={() => M({ type: "guide" })}>
            <BookOpen size={16} />
            接入指南
            <ArrowUpRight size={13} />
          </button>
          <div className="localProfile">
            <div className="profileIcon">
              <Monitor size={17} />
            </div>
            <div>
              <b>本地工作空间</b>
              <small>LOCAL WORKSPACE</small>
            </div>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <button
            className="hamb"
            aria-label="打开导航"
            onClick={() => Mobile(true)}
          >
            <Menu size={19} />
          </button>
          <span className="crumb">
            <Layers2 size={15} />
            工作空间 <ChevronRight size={13} /> <b>{title}</b>
          </span>
          <div className="system">
            <Dot tone={offline ? "" : "green"}>
              {offline ? "正在重连" : "服务在线"}
            </Dot>
            <span className="vline" />
            <span className="localAvatar" title="本地用户">
              LC
            </span>
          </div>
        </header>
        <main>
          <div className="pageIntro">
            <div>
              <div className="eyebrow">
                <i />
                {page === "board"
                  ? "MISSION CONTROL"
                  : page === "agents"
                    ? "AGENT DIRECTORY"
                    : page === "files"
                      ? "PROJECT FILES"
                      : "SESSION ARCHIVE"}
              </div>
              <h1>{title}</h1>
              <div className="sub">
                <FolderOpen size={15} />
                <b>{p.name}</b>
                <i />
                本地项目
              </div>
            </div>
            {page === "files" ? (
              <button
                className="btn add"
                onClick={() => M({ type: "project" })}
              >
                <FolderOpen size={16} />
                打开文件夹
              </button>
            ) : (
              <button
                className="btn add"
                disabled={disabled}
                onClick={() => M({ type: "agent" })}
              >
                <Plus size={16} />
                添加 Agent
              </button>
            )}
          </div>
          {page === "files" && (
            <Workspace key={p.id} {...{ p, post, say }} dirtyRef={dirtyFile} />
          )}
          {page === "board" && (
            <>
              <div className="sectionTitle">
                <div>
                  <Radio size={18} />
                  <h2>Agent 通道</h2>
                  <span className="count">{num(p.agents.length)}</span>
                </div>
                <div className="viewSwitch">
                  <button
                    title="并排视图"
                    aria-label="并排视图"
                    aria-pressed={layout === "grid"}
                    onClick={() => L("grid")}
                  >
                    <Columns2 size={14} />
                  </button>
                  <button
                    title="列表视图"
                    aria-label="列表视图"
                    aria-pressed={layout === "list"}
                    onClick={() => L("list")}
                  >
                    <Rows2 size={15} />
                  </button>
                </div>
              </div>
              <div className={"channels " + layout}>
                {p.agents.map(channel)}
                {!p.agents.length && (
                  <button
                    className="emptyAdd"
                    onClick={() => M({ type: "agent" })}
                  >
                    <CirclePlus size={20} />
                    添加第一位 Agent
                  </button>
                )}
              </div>
              <div className="sectionTitle taskTitle">
                <div>
                  <SquareTerminalIcon />
                  <h2>共享任务</h2>
                </div>
                <span className="technical">TASK DISPATCH</span>
              </div>
              <section className="composer">
                <div className="taskFolder">
                  <button
                    type="button"
                    className="btn"
                    disabled={!!live || busy}
                    onClick={() => M({ type: "project", keepTask: true })}
                  >
                    <FolderOpen size={16} />
                    选择工作文件夹
                  </button>
                  <code aria-label="当前工作文件夹" title={p.cwd}>
                    {p.cwd}
                  </code>
                </div>
                {live ? (
                  <div className="liveTask">
                    <small>
                      <i /> 第 {Math.floor(live.step / live.members.length) + 1}{" "}
                      / {live.rounds} 轮 · {cur.name}
                    </small>
                    <p>{live.task}</p>
                    {webTurn && (
                      <small>
                        {webStatus}
                        {progress &&
                          ` · 超时剩余 ${Math.max(0, Math.ceil((progress.deadline - Date.now()) / 1000))} 秒`}
                      </small>
                    )}
                  </div>
                ) : (
                  <textarea
                    id="task"
                    value={task}
                    maxLength="90000"
                    onChange={(e) => Task(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        start();
                      }
                    }}
                    placeholder="输入任务，让 Agent 一起协作…"
                    aria-label="共享任务"
                  />
                )}
                {attached && (
                  <span className="attachment">
                    {attached.name}
                    <IconBtn
                      icon={X}
                      label="移除附件"
                      onClick={() => Attach(null)}
                    />
                  </span>
                )}
                <label className="filePolicy">
                  <FolderOpen size={14} />
                  项目文件权限
                  <select
                    aria-label="项目文件权限"
                    value={live?.fileMode ?? fileMode}
                    disabled={!!live}
                    onChange={(e) => setFileMode(e.target.value)}
                  >
                    <option value="off">不启用文件接力</option>
                    <option value="read">允许读取</option>
                    <option value="review">读取并提议更改</option>
                  </select>
                  {(live?.fileMode ?? fileMode) !== "off" && (
                    <small>
                      各参与者可按需获取项目文本；通过 Relay 写盘需你确认。
                    </small>
                  )}
                </label>
                <div className="composerBar">
                  <div className="tools">
                    {!live && (
                      <label className="roundSelect">
                        <input
                          type="checkbox"
                          checked={autoOnly}
                          onChange={(e) => setAutoOnly(e.target.checked)}
                        />
                        仅自动对话
                      </label>
                    )}
                    <button
                      type="button"
                      className="attachFile"
                      disabled={!!live}
                      title="附加单个文本文件（共享给所有参与者）"
                      onClick={() => picker.current.click()}
                    >
                      <Paperclip size={15} />
                      附加文件
                    </button>
                    <input
                      ref={picker}
                      type="file"
                      hidden
                      onChange={(e) =>
                        act(async () => {
                          const f = e.target.files[0];
                          e.target.value = "";
                          if (!f) return;
                          if (f.size > 32000)
                            throw Error("附件须为不超过 32 KB 的文本文件。");
                          const s = await f.text();
                          if (/[\u0000\uFFFD]/.test(s))
                            throw Error("仅支持 UTF-8 文本。");
                          Attach({ name: f.name, text: s });
                        })
                      }
                    />
                    <span className="vline" />
                    <span className="sequence">
                      <GitFork size={14} />
                      顺序接力
                    </span>
                    <label className="roundSelect">
                      <select
                        disabled={!!live}
                        aria-label="协作轮数"
                        value={live?.rounds || rounds}
                        onChange={(e) => Rounds(+e.target.value)}
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n} 轮
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={12} />
                    </label>
                  </div>
                  {live ? (
                    <button
                      className="btn"
                      onClick={() =>
                        act(async () => {
                          await post("stop", { run: live.id });
                          await reload();
                        })
                      }
                    >
                      <Square size={13} />
                      停止协作
                    </button>
                  ) : (
                    <button
                      className="btn lime"
                      disabled={busy || !p.agents.length}
                      onClick={start}
                    >
                      <Play size={13} fill="currentColor" />
                      开始协作
                    </button>
                  )}
                </div>
              </section>
              {live?.pendingFile && (
                <FileReview
                  key={live.pendingFile.id}
                  run={live}
                  {...{ post, reload, say }}
                />
              )}
              {run && !live && (
                <div
                  className={"result " + (run.status === "failed" ? "bad" : "")}
                >
                  <span>
                    {failedMember
                      ? `上次协作失败 · ${failedMember.name}`
                      : states[run.status]}{" "}
                    · {run.error || run.task.split("\n")[0]}
                  </span>
                  {canConfirmReply(run) && (
                    <button onClick={() => M({ type: "confirmReply", r: run })}>
                      <ArrowRight size={14} />
                      沿用原回复
                    </button>
                  )}
                  {repairAgent && (
                    <button
                      onClick={() => act(() => setup(repairAgent, "web"))}
                    >
                      <Link2 size={14} />
                      重新连接 {repairAgent.name}
                    </button>
                  )}
                  <button onClick={() => M({ type: "record", r: run })}>
                    查看记录 <ArrowRight size={13} />
                  </button>
                </div>
              )}
              <div className="sectionTitle activityTitle">
                <div>
                  <Activity size={17} />
                  <h2>协作动态</h2>
                </div>
                <button className="textLink" onClick={() => go("history")}>
                  会话记录 <ArrowRight size={13} />
                </button>
              </div>
              <div className="activityList">
                {events().map((e, i) => (
                  <div key={i}>
                    <span className="eventIcon">
                      <e.icon size={14} />
                    </span>
                    <b>{e.text}</b>
                    <span className="eventDetail">{e.detail}</span>
                    <time>{time(e.at)}</time>
                  </div>
                ))}
              </div>
            </>
          )}
          {page === "agents" && (
            <>
              <div className="sectionTitle">
                <div>
                  <Network size={18} />
                  <h2>参与顺序</h2>
                  <span className="count">{num(p.agents.length)}</span>
                </div>
              </div>
              <div className="directory">
                {p.agents.map((a, i) => (
                  <div className="member" key={a.id}>
                    <span className="ordinal">{num(i + 1)}</span>
                    <div
                      className={"miniAvatar " + (i % 2 ? "mint" : "violet")}
                    >
                      <Cpu size={20} />
                    </div>
                    <div className="memName">
                      <b>{a.name}</b>
                      <small>
                        {a.role} · {modes[a.type]}
                      </small>
                    </div>
                    <div className="rowActions">
                      {[-1, 1].map((n) => (
                        <IconBtn
                          key={n}
                          disabled={disabled || !p.agents[i + n]}
                          label={n === 1 ? "向后移动" : "向前移动"}
                          icon={n === 1 ? ArrowDown : ArrowUp}
                          onClick={() =>
                            act(async () => {
                              const ids = p.agents.map((v) => v.id);
                              [ids[i], ids[i + n]] = [ids[i + n], ids[i]];
                              await post("order", { ids });
                              await reload();
                            })
                          }
                        />
                      ))}
                      <IconBtn
                        label={"编辑 " + a.name}
                        disabled={disabled}
                        icon={Settings2}
                        onClick={() => M({ type: "agent", a })}
                      />
                      <IconBtn
                        label={"连接 " + a.name}
                        icon={Link2}
                        onClick={() => act(() => conn(a))}
                      />
                      <IconBtn
                        label={"移除 " + a.name}
                        disabled={disabled}
                        icon={Trash2}
                        onClick={() => M({ type: "remove", a })}
                      />
                    </div>
                  </div>
                ))}
                {!p.agents.length && <p className="blank">尚未添加 Agent</p>}
              </div>
            </>
          )}
          {page === "history" && (
            <>
              <div className="sectionTitle">
                <div>
                  <History size={18} />
                  <h2>项目会话</h2>
                  <span className="count">{num(p.runs.length)}</span>
                </div>
              </div>
              <div className="directory">
                {p.runs.map((r) => (
                  <button
                    className="recordRow"
                    key={r.id}
                    onClick={() => M({ type: "record", r })}
                  >
                    <MessageSquare size={17} />
                    <span>
                      <b>{r.task.split("\n")[0]}</b>
                      <small>
                        {date(r.created)} · {r.members.length} 位 Agent ·{" "}
                        {r.messages.length} 条回复
                      </small>
                    </span>
                    <em>{states[r.status]}</em>
                    <ChevronRight size={16} />
                  </button>
                ))}
                {!p.runs.length && (
                  <div className="blank">
                    <History size={28} />
                    <b>暂无会话记录</b>
                    <button className="btn" onClick={() => go("board")}>
                      返回工作台
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
          <div className="pageFoot">
            <span>
              <i /> RELAY STUDIO
            </span>
            <span>LOCAL CONSOLE / V0.1</span>
          </div>
        </main>
      </div>
      {modal && (
        <Dialogs
          {...{
            modal,
            M,
            p,
            post,
            act,
            say,
            copy,
            conn,
            setup,
            reload,
            selectProject,
            data,
            live,
            disabled,
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
function SquareTerminalIcon() {
  return <Terminal size={18} />;
}

function Dialogs({
  modal: m,
  M,
  p,
  post,
  act,
  say,
  copy,
  conn,
  setup,
  reload,
  selectProject,
  data,
  live,
  disabled,
}) {
  const [text, S] = useState(""),
    [err, E] = useState(""),
    [busy, B] = useState(false),
    [fmt, F] = useState("json");
  useEffect(() => {
    S("");
    E("");
    B(false);
    F("json");
  }, [m]);
  const close = () => M(null),
    a = p.agents.find((v) => v.id === m.a?.id) || m.a,
    wrap = (fn) => async () => {
      if (busy) return;
      B(true);
      E("");
      try {
        await fn();
      } catch (e) {
        E(e.message);
      } finally {
        B(false);
      }
    };
  const titles = {
    agent: a ? "编辑 Agent" : "添加 Agent",
    options: a?.name + " 通道",
    connect: "连接 " + a?.name,
    switch: "更换连接方式",
    disconnect: "断开连接",
    project: "选择工作文件夹",
    guide: "接入指南",
    window: "关联软件窗口",
    web: "配对网页 Agent",
    mcp: "连接 IDE",
    handoff: "窗口交接",
    remove: "移除 Agent",
    record: "会话详情",
    confirmReply: "沿用原回复",
  };
  const site = m.type === "web" ? siteByName(a?.name) : null;
  const r =
    m.type === "record" ? p.runs.find((v) => v.id === m.r.id) || m.r : null;
  const recovery = m.type === "confirmReply" ? m.r : null;
  const recipient =
    recovery && recovery.step + 1 < recovery.members.length * recovery.rounds
      ? recovery.members[(recovery.step + 1) % recovery.members.length].name
      : null;
  let cfg = "";
  if (m.type === "mcp")
    cfg =
      fmt === "json"
        ? JSON.stringify({ mcpServers: { [m.name]: m.entry } }, null, 2)
        : `[mcp_servers.${m.name}]\ncommand = ${JSON.stringify(m.entry.command)}\nargs = ${JSON.stringify(m.entry.args)}\n[mcp_servers.${m.name}.env]\nRELAY_URL = ${JSON.stringify(m.entry.env.RELAY_URL)}\nRELAY_TOKEN = ${JSON.stringify(m.entry.env.RELAY_TOKEN)}`;
  return (
    <Modal title={titles[m.type]} close={close}>
      {m.type === "agent" && (
        <AgentForm
          old={a}
          close={close}
          save={async (v) => {
            await post("agent", v);
            await reload();
            close();
            say(a ? "已保存配置" : "Agent 已加入工作台");
          }}
        />
      )}
      {m.type === "project" && (
        <FolderPicker
          api={api}
          initial={p.cwd}
          choose={(id) => selectProject(id, m.keepTask)}
          close={close}
        />
      )}
      {m.type === "options" && (
        <div className="choiceList">
          <button onClick={wrap(() => conn(a))}>
            <Link2 size={17} />
            连接设置 · {modes[a.type]}
            <ChevronRight />
          </button>
          <button disabled={disabled} onClick={() => M({ type: "agent", a })}>
            <Settings2 size={17} />
            编辑角色与接入方式
            <ChevronRight />
          </button>
          <button disabled={disabled} onClick={() => M({ type: "remove", a })}>
            <Trash2 size={17} />
            移除 Agent
            <ChevronRight />
          </button>
        </div>
      )}
      {m.type === "connect" && (
        <div className="form connectionGuide">
          <p>这个 AI 在哪里打开？选择对应入口，将它接入当前项目。</p>
          {m.automatic && (
            <p className="note">
              {a.name} 尚未接入自动通道，任务未启动。请选择网页、IDE
              工具桥接或已配置的 CLI / API。
            </p>
          )}
          <div className="connectionCurrent">
            <Dot tone={a.connected || a.window ? "green" : ""}>
              {connectionStatus(a)}
            </Dot>
            <span>{modes[a.type]}</span>
          </div>
          <div className="connectionChoices">
            {[
              [
                "web",
                Globe,
                "浏览器标签页",
                "选择已打开的 AI 网页，包括豆包、ChatGPT、DeepSeek 或其他网站。每个标签页连接一位 Agent。",
              ],
              [
                "manual",
                Monitor,
                "桌面软件窗口",
                "选择已打开的软件窗口。复制任务到原软件，再把回复带回工作台。",
              ],
              [
                "mcp",
                Terminal,
                "IDE 工具桥接",
                "适用于支持 MCP 的 Cursor、Trae、VS Code 等客户端，让原聊天领取任务并回传。",
              ],
            ].map(([type, Icon, label, description]) => (
              <button
                key={type}
                disabled={
                  busy ||
                  (disabled && a.type !== type) ||
                  (m.automatic && type === "manual")
                }
                onClick={wrap(async () => {
                  if (
                    type !== a.type &&
                    (a.window ||
                      a.connected ||
                      ["api", "codex", "mcp", "web"].includes(a.type))
                  ) {
                    M({ type: "switch", a, target: type });
                  } else await setup(a, type);
                })}
              >
                <Icon size={23} />
                <span>
                  <b>{label}</b>
                  <small>{description}</small>
                </span>
                <ChevronRight size={17} />
              </button>
            ))}
          </div>
          {disabled && (
            <p className="note">
              协作进行中，可以连接当前通道。更换方式、断开或移除 Agent
              前，请先停止任务。
            </p>
          )}
          <footer>
            <button
              className="btn"
              disabled={disabled}
              onClick={() => M({ type: "agent", a })}
            >
              高级设置 · CLI / API
            </button>
            {["web", "mcp"].includes(a.type) || a.window ? (
              <button
                className="btn"
                disabled={disabled}
                onClick={() => M({ type: "disconnect", a })}
              >
                断开连接
              </button>
            ) : null}
          </footer>
        </div>
      )}
      {m.type === "switch" && (
        <div className="form">
          <p>
            将 {a.name} 从“{modes[a.type]}”改为“{modes[m.target]}
            ”？原连接将失效，已有会话记录保留。
          </p>
          <footer>
            <button className="btn" onClick={() => conn(a)}>
              返回
            </button>
            <button
              className="btn lime"
              disabled={busy || disabled}
              onClick={wrap(() => setup(a, m.target))}
            >
              更换并继续连接
            </button>
          </footer>
        </div>
      )}
      {m.type === "disconnect" && (
        <div className="form">
          <p>
            断开 {a.name} 的连接？Agent
            和会话记录会保留，再次使用时需要重新连接。
          </p>
          <footer>
            <button className="btn" onClick={() => conn(a)}>
              取消
            </button>
            <button
              className="btn"
              disabled={busy || disabled}
              onClick={wrap(async () => {
                await post("disconnect", { id: a.id });
                await reload();
                close();
                say("已断开连接");
              })}
            >
              确认断开
            </button>
          </footer>
        </div>
      )}
      {m.type === "guide" && (
        <div className="form guide">
          <h3>使用已登录的 AI</h3>
          <p>
            <b>桌面软件：</b>在 Agent 卡片上点击“连接 →
            桌面软件窗口”。开始协作后，点亮的通道会出现“交接任务”。复制任务到原软件，完成后粘贴回复，下一位即可接手。
          </p>
          <p>
            <b>浏览器里的 AI：</b>
            点击“连接 →
            浏览器标签页”，按步骤授权一个专用标签页。同一浏览器可以连接多个标签页，每位
            Agent
            使用自己的配对码。扩展发送任务并回传本轮新回复。网站界面无法识别时，在标签页选择器中标定控件。
          </p>
          <h3>接入开发工具</h3>
          <p>
            <b>Cursor、Trae 和 VS Code 中的 Codex：</b>若客户端支持 stdio
            MCP，选择“IDE 工具桥接”。复制配置后，在原对话中要求 AI 调用{" "}
            <code>relay_next</code> 和 <code>relay_reply</code>。
          </p>
          <p>
            <b>独立运行：</b>本机已登录的 Codex CLI 可自动执行。兼容 API
            适用于有模型服务的用户，不是使用工作台的前置条件。
          </p>
          <p className="note">
            共享任务、附件和历轮回复会发给所有参与者。网页模型不会自动读取项目文件。
          </p>
        </div>
      )}
      {m.type === "window" && (
        <div className="form">
          <p>
            选择 {a.name}{" "}
            所在的软件窗口。开始协作后点击卡片上的“交接任务”，复制任务到原软件，收到回答后粘贴回工作台。
          </p>
          <p className="note">
            关联窗口用于切换软件，需要你发送任务和带回回复。要让 IDE
            自动领取任务，可返回选择“IDE 工具桥接”。
          </p>
          {a.window && (
            <p className="connectionCurrent">
              当前关联：{a.window.app} · {a.window.id}
            </p>
          )}
          {!m.windows.length && (
            <p className="emptyConnection">
              没有找到可选择的窗口。请先打开软件，再刷新列表。本机窗口选择依赖
              wmctrl，原生 Wayland 窗口可能不会显示；仍可手动切换。
            </p>
          )}
          <div className="windowList">
            {m.windows.map((w) => (
              <button
                key={w.id}
                disabled={busy}
                onClick={wrap(async () => {
                  await post("window", { id: a.id, window: w.id });
                  await reload();
                  close();
                  say("已关联窗口");
                })}
              >
                <Monitor size={16} />
                <span>
                  {w.title || w.app}
                  <small>{w.app}</small>
                </span>
                {a.window?.id === w.id ? (
                  <Check size={15} />
                ) : (
                  <ChevronRight size={15} />
                )}
              </button>
            ))}
          </div>
          <footer>
            <button
              className="btn"
              disabled={busy}
              onClick={wrap(async () =>
                M({ ...m, windows: (await post("windows")).windows }),
              )}
            >
              刷新窗口列表
            </button>
            <button className="btn" onClick={close}>
              手动切换窗口
            </button>
          </footer>
        </div>
      )}
      {m.type === "handoff" && (
        <div className="form">
          <label>
            发给 {a.name} 的任务
            <textarea readOnly value={m.prompt} />
          </label>
          <button
            className="btn"
            onClick={wrap(async () => {
              await copy(m.prompt);
              if (a.window) await post("focus", { id: a.id });
            })}
          >
            <Copy size={15} />
            {a.window ? "复制并切换到窗口" : "复制任务"}
          </button>
          <label>
            带回 {a.name} 的回复
            <textarea
              placeholder="粘贴原软件的完整回答…"
              value={text}
              onChange={(e) => S(e.target.value)}
            />
          </label>
          <footer>
            <button
              className="btn lime"
              disabled={!text.trim() || busy}
              onClick={wrap(async () => {
                await post("reply", { run: m.run, turn: m.turn, text });
                await reload();
                close();
                say("已提交回复");
              })}
            >
              提交并交接 <ArrowRight size={14} />
            </button>
          </footer>
        </div>
      )}
      {m.type === "web" && (
        <div className="form guide">
          <div className="connectionCurrent">
            <Dot tone={a.connected ? "green" : ""}>{connectionStatus(a)}</Dot>
            <span>{a.name}</span>
          </div>
          <p>
            同一个浏览器里的两个 AI，要分别连接两个标签页。每张 Agent
            卡片使用自己的配对码。
          </p>
          <details
            open={
              document.documentElement.dataset.relayTabPicker !== "auto-v4.2" ||
              (!!site && !document.documentElement.dataset.relaySitePairing)
            }
          >
            <summary>1. 安装或更新 Relay 浏览器扩展</summary>
            <p>
              打开 Chrome、Edge 或 Chromium
              的扩展管理页，开启“开发者模式”，选择“加载已解压的扩展程序”，选中以下目录：
            </p>
            <pre>{data.extensionPath}</pre>
            <button
              className="btn"
              onClick={wrap(() => copy(data.extensionPath))}
            >
              <Copy size={14} />
              复制扩展目录
            </button>
            <p className="note">
              已安装旧版时，在扩展管理页点击重新加载。安装或更新后刷新工作台。
            </p>
          </details>
          <h3>2. 选择要参与协作的聊天标签页</h3>
          {site ? (
            <p>
              打开已登录的{site.name}
              对话，选择要参与协作的标签页即可，无需选择输入框。
            </p>
          ) : (
            <p>
              在同一浏览器打开 AI
              网页。选中对话标签页后，点击“选择聊天输入框”，从列表中选中平常打字的位置，再授权。也可以直接授权，让扩展自动识别。
            </p>
          )}
          <button
            className="btn lime"
            disabled={
              document.documentElement.dataset.relayTabPicker !== "auto-v4.2" ||
              (!!site && !document.documentElement.dataset.relaySitePairing) ||
              busy
            }
            data-relay-picker={m.invite}
            data-relay-agent={a.name}
            data-relay-site={site?.id}
          >
            {site ? `连接 ${site.name} 聊天页` : "选择浏览器标签页"}{" "}
            <ExternalLink size={14} />
          </button>
          {site && !document.documentElement.dataset.relaySitePairing && (
            <p className="note">
              专用连接需要 Relay 扩展 0.5.0。请重新加载扩展并刷新工作台。
            </p>
          )}
          <details>
            <summary>高级：手动指定网页控件</summary>
            <button
              className="btn"
              disabled={
                document.documentElement.dataset.relayTabPicker !==
                  "auto-v4.2" || busy
              }
              data-relay-picker={m.invite}
              data-relay-agent={a.name}
              data-relay-editors="1"
            >
              选择聊天输入框 <ExternalLink size={14} />
            </button>
          </details>
          {document.documentElement.dataset.relayTabPicker !== "auto-v4.2" && (
            <p className="note">
              {document.documentElement.dataset.relayTabPicker
                ? "请在扩展管理页重新加载 Relay，再刷新工作台。"
                : "尚未检测到新版扩展。请先完成安装并刷新工作台。"}
            </p>
          )}
          <details>
            <summary>也可以在目标标签页中输入配对码</summary>
            <p>
              切换到目标 AI 标签页，打开浏览器工具栏中的 Relay
              扩展，输入以下配对码，点击“授权当前标签页”。
            </p>
            <div className="codeRow">
              <code>{m.invite}</code>
              <IconBtn
                label="复制配对码"
                icon={Copy}
                onClick={() => act(() => copy(m.invite))}
              />
            </div>
          </details>
          <p className="note">
            配对码五分钟内有效。请保持页面打开，不要同时在该对话内输入；刷新后需重新配对。
          </p>
          <footer>
            <button
              className="btn"
              disabled={busy}
              onClick={wrap(async () =>
                M({ ...m, ...(await post("invite", { id: a.id })) }),
              )}
            >
              重新生成配对码
            </button>
            <button className="btn" onClick={close}>
              {a.connected ? "完成" : "稍后连接"}
            </button>
          </footer>
        </div>
      )}
      {m.type === "mcp" && (
        <div className="form guide">
          <p>
            在原 IDE 中添加本机 MCP
            服务。配置含专用凭证，请勿分享或提交到代码库。
          </p>
          {/codex/i.test(a.name) && data.hasCodex && (
            <button
              className="btn"
              disabled={busy}
              onClick={wrap(async () => {
                await post("register-codex", { id: a.id });
                S("已注册。请重新加载 IDE 中的工具列表。");
              })}
            >
              <Link2 size={15} />
              注册到本机 Codex（用户配置）
            </button>
          )}
          {/cursor/i.test(a.name) && (
            <button
              className="btn"
              onClick={() => {
                const bytes = new TextEncoder().encode(JSON.stringify(m.entry));
                const config = btoa(
                  Array.from(bytes, (b) => String.fromCharCode(b)).join(""),
                );
                location.href = `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(m.name)}&config=${encodeURIComponent(config)}`;
                S("请在 Cursor 中确认添加；未打开时可使用下方配置。");
              }}
            >
              <ExternalLink size={15} />在 Cursor 中确认安装
            </button>
          )}
          {text && <p className="note">{text}</p>}
          <details>
            <summary>手动配置</summary>
            <label>
              配置格式
              <select value={fmt} onChange={(e) => F(e.target.value)}>
                <option value="json">Cursor / Trae · JSON</option>
                <option value="toml">Codex · TOML</option>
              </select>
            </label>
            <pre>{cfg}</pre>
            <button className="btn" onClick={() => act(() => copy(cfg))}>
              <Copy size={14} />
              复制配置
            </button>
          </details>
          <p>在原聊天中发送：</p>
          <pre>
            请调用 relay_next 领取任务，核对项目目录，完成后用 relay_reply
            提交结果。多轮协作时继续领取下一轮。
          </pre>
          <button
            className="btn"
            onClick={wrap(async () => {
              await copy(
                "请调用 relay_next 领取任务，核对项目目录，完成后用 relay_reply 提交结果。多轮协作时继续领取下一轮。",
              );
              S("邀请已复制。");
            })}
          >
            <Copy size={14} />
            复制协作邀请
          </button>
        </div>
      )}
      {m.type === "remove" && (
        <div className="form">
          <p>从当前项目移除 {a.name}？已有会话记录会保留。</p>
          <footer>
            <button className="btn" onClick={close}>
              取消
            </button>
            <button
              className="btn danger"
              disabled={busy || disabled}
              onClick={wrap(async () => {
                await post("remove", { id: a.id });
                await reload();
                close();
                say("已移除 " + a.name + "，会话记录已保留");
              })}
            >
              确认移除
            </button>
          </footer>
        </div>
      )}
      {recovery && (
        <div className="form">
          <p>
            核对原网页已生成完整回答后提交。不会重新向{" "}
            {recovery.members[recovery.step % recovery.members.length].name}{" "}
            提问。
          </p>
          <label>
            原网页的完整回复
            <textarea
              rows={8}
              maxLength={120000}
              value={text}
              onChange={(e) => S(e.target.value)}
              placeholder="粘贴这一轮的完整正文，不要使用截断的预览"
            />
          </label>
          <footer>
            <button className="btn" onClick={close}>
              取消
            </button>
            <button
              className="btn lime"
              disabled={busy || !!live || !text.trim()}
              onClick={wrap(async () => {
                await post("confirm-web-reply", {
                  run: recovery.id,
                  turn: recovery.webClaim,
                  text,
                });
                await reload();
                close();
                say("已记录用户确认的原回复");
              })}
            >
              {recipient ? `确认并交给 ${recipient}` : "确认并完成协作"}
            </button>
          </footer>
        </div>
      )}
      {r && (
        <div className="form transcript">
          <small>
            {date(r.created)} · {states[r.status]} · {r.rounds} 轮
          </small>
          <h3>共享任务</h3>
          <pre>{r.task}</pre>
          {!!r.fileEvents?.length && (
            <section className="fileLog">
              <h3>项目文件操作</h3>
              {r.fileEvents.map((e, i) => (
                <p key={i}>
                  {e.name} · {e.status} · {opNames[e.op] || e.op}{" "}
                  <code>{e.path || "/"}</code>
                </p>
              ))}
            </section>
          )}
          {r.messages.map((v, i) => (
            <section key={i}>
              <h3>
                {v.name}{" "}
                <small>
                  第 {v.round} 轮
                  {v.source === "user-confirmed" ? " · 用户确认的原回复" : ""}
                </small>
              </h3>
              <pre>{v.text}</pre>
            </section>
          ))}
          {r.error && <p className="error">{r.error}</p>}
          {!live && canConfirmReply(r) && (
            <button
              className="btn"
              onClick={() => M({ type: "confirmReply", r })}
            >
              沿用原回复
            </button>
          )}
          {!live && ["failed", "stopped", "interrupted"].includes(r.status) && (
            <button
              className="btn"
              disabled={busy}
              onClick={wrap(async () => {
                await post("retry", { run: r.id });
                await reload();
                close();
              })}
            >
              从未完成轮次重试
            </button>
          )}
        </div>
      )}
      {err && (
        <p role="alert" className="error modalError">
          {err}
        </p>
      )}
    </Modal>
  );
}
createRoot(document.getElementById("root")).render(
  new URLSearchParams(location.search).get('legacy') === '1' ? <App /> : <ApiStudio api={api} Modal={Modal} IconBtn={IconBtn}/>
);
