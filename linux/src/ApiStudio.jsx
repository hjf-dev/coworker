import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CirclePlus,
  Cpu,
  FileText,
  FolderOpen,
  Layers,
  MessagesSquare,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Trash2,
} from "lucide-react";
import FolderPicker from "./FolderPicker.jsx";
import { FileReview, Workspace, opNames } from "./Workspace.jsx";
import "./api-studio.css";
import {
  assignmentOf,
  legacyAssignment,
  legacyRoleLimit,
  maxResponsibilities,
} from "../model-assignment.mjs";
import {
  selectedMemories,
  maxMemories,
  memoryExcerpt,
  memoryHeading,
} from "../memory-selection.mjs";

const providers = {
  DeepSeek: ["https://api.deepseek.com", "https://platform.deepseek.com/"],
  "豆包（火山方舟）": [
    "https://ark.cn-beijing.volces.com/api/v3",
    "https://console.volcengine.com/ark",
  ],
  OpenAI: ["https://api.openai.com/v1", "https://platform.openai.com/"],
  Claude: [
    "https://api.anthropic.com/v1",
    "https://console.anthropic.com/",
    "anthropic",
  ],
  Gemini: [
    "https://generativelanguage.googleapis.com/v1beta/openai",
    "https://aistudio.google.com/",
  ],
  通义千问: [
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "https://bailian.console.aliyun.com/",
  ],
  Kimi: ["https://api.moonshot.cn/v1", "https://platform.moonshot.cn/"],
  自定义兼容接口: ["", ""],
};
const statuses = {
  done: "已完成",
  active: "进行中",
  failed: "失败",
  stopped: "已停止",
  interrupted: "已中断",
};
const stamp = (n) =>
  new Date(n).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
const isSummary = (r) =>
  r.mode === "api" && r.step === r.rounds * r.members.length;

function ModelForm({ old, post, saved, close, nativeResponsibilities }) {
  const assignment = assignmentOf(old || {});
  const [preset, choose] = useState(
    old
      ? Object.keys(providers).find((k) => providers[k][0] === old.base) ||
          "自定义兼容接口"
      : "DeepSeek",
  );
  const [name, N] = useState(old?.name || "DeepSeek"),
    [base, B] = useState(old?.base || providers.DeepSeek[0]),
    [model, M] = useState(old?.model || ""),
    [role, R] = useState(assignment.role || "方案分析师"),
    [responsibilities, setResponsibilities] = useState(
      assignment.responsibilities,
    ),
    [key, K] = useState(""),
    [busy, wait] = useState(false),
    [error, E] = useState(""),
    [ids, setIds] = useState([]),
    [filter, setFilter] = useState(""),
    [stream, setStream] = useState(old?.stream !== false);
  const keep = old?.hasKey && old.base === base.trim().replace(/\/+$/, "");
  const [customProtocol, setCustomProtocol] = useState(old?.protocol || "chat");
  const protocol =
    preset === "自定义兼容接口"
      ? customProtocol
      : providers[preset][2] || "chat";
  async function list() {
    wait(true);
    E("");
    setIds([]);
    setFilter("");
    try {
      const v = await post("model-list", {
        id: old?.id,
        base,
        protocol,
        apiKey: key,
      });
      const models = [...new Set(v.models)];
      setIds(models);
      if (!model && models.length === 1) M(models[0]);
    } catch (e) {
      E(e.message);
    } finally {
      wait(false);
    }
  }
  async function submit(e) {
    e.preventDefault();
    wait(true);
    E("");
    try {
      const wireRole = nativeResponsibilities
        ? role
        : legacyAssignment(role, responsibilities);
      if (!nativeResponsibilities && wireRole.length > legacyRoleLimit)
        throw Error(
          `当前运行的是旧版服务，角色和分工合计超过 ${legacyRoleLimit} 个字符。可缩短后保存；需要长分工时，在项目目录执行 ./start.sh --restart，刷新后重新填写 API Key。`,
        );
      await post("agent", {
        id: old?.id,
        mode: "api",
        type: "api",
        protocol,
        stream,
        name,
        base,
        model,
        role: wireRole,
        ...(nativeResponsibilities ? { responsibilities } : {}),
        apiKey: key,
        keyEnv: keep && !key ? old.keyEnv : "",
      });
      K("");
      await saved();
      close();
    } catch (e) {
      E(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <form className="form" onSubmit={submit}>
      <label>
        服务商
        <select
          disabled={busy}
          value={preset}
          onChange={(e) => {
            const k = e.target.value;
            choose(k);
            B(providers[k][0]);
            N(k === "自定义兼容接口" ? "" : k.split("（")[0]);
            M("");
            K("");
            setIds([]);
            E("");
          }}
        >
          {Object.keys(providers).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      <label>
        名称
        <input
          required
          maxLength="40"
          value={name}
          onChange={(e) => N(e.target.value)}
        />
      </label>
      <label>
        协作角色
        <input
          required
          maxLength="120"
          value={role}
          onChange={(e) => R(e.target.value)}
        />
      </label>
      <label>
        负责的工作
        <textarea
          aria-label="负责的工作"
          rows={3}
          maxLength={maxResponsibilities}
          value={responsibilities}
          onChange={(e) => setResponsibilities(e.target.value)}
          placeholder="例如：审查上一位模型的实现，指出边界条件和缺少的测试，并列出修改建议。"
        />
      </label>
      {!nativeResponsibilities && responsibilities && (
        <small className="apiAssignmentLimit">
          当前服务：角色与分工合计{" "}
          {legacyAssignment(role, responsibilities).length}/{legacyRoleLimit}
        </small>
      )}
      {preset === "自定义兼容接口" && (
        <label>
          接口格式
          <select
            disabled={busy}
            value={protocol}
            onChange={(e) => {
              setCustomProtocol(e.target.value);
              setIds([]);
            }}
          >
            <option value="chat">OpenAI Chat Completions</option>
            <option value="anthropic">Anthropic Messages</option>
          </select>
        </label>
      )}
      <label>
        API 地址
        <input
          disabled={busy}
          required
          type="url"
          value={base}
          onChange={(e) => {
            B(e.target.value);
            K("");
            setIds([]);
          }}
          placeholder="https://…/v1"
        />
      </label>
      <label>
        API Key
        <input
          disabled={busy}
          required={!keep}
          maxLength="4096"
          type="password"
          autoComplete="new-password"
          value={key}
          onChange={(e) => {
            K(e.target.value);
            setIds([]);
          }}
          placeholder={keep ? "已配置，留空保留" : "输入此服务商的 API Key"}
        />
      </label>
      <p className="note">
        密钥仅在本机服务运行期间保留。
        {providers[preset][1] && (
          <a href={providers[preset][1]} target="_blank" rel="noreferrer">
            打开服务商控制台
          </a>
        )}
      </p>
      <label>
        模型 ID
        <input
          required
          maxLength="150"
          value={model}
          onChange={(e) => M(e.target.value)}
          placeholder={
            preset.startsWith("豆包")
              ? "火山方舟中的模型 ID 或推理接入点 ID"
              : "服务商控制台中的模型 ID"
          }
        />
      </label>
      <button
        type="button"
        className="btn"
        disabled={busy || !base || (!keep && !key.trim())}
        onClick={list}
      >
        <RotateCcw size={14} />
        获取可用模型{ids.length ? `（${ids.length}）` : ""}
      </button>
      {ids.length > 0 && (
        <fieldset className="apiModelChoices">
          <legend>可用模型（{ids.length}）</legend>
          {ids.length > 8 && (
            <input
              aria-label="筛选模型"
              placeholder="筛选模型 ID"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          <div>
            {ids
              .filter((id) =>
                id.toLowerCase().includes(filter.trim().toLowerCase()),
              )
              .map((id) => (
                <label key={id}>
                  <input
                    type="radio"
                    name="available-model"
                    value={id}
                    checked={model === id}
                    onChange={() => M(id)}
                  />
                  <span>{id}</span>
                </label>
              ))}
            {!ids.some((id) =>
              id.toLowerCase().includes(filter.trim().toLowerCase()),
            ) && <p>没有匹配的模型</p>}
          </div>
        </fieldset>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={stream}
          onChange={(e) => setStream(e.target.checked)}
        />
        流式接收回复
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <button type="button" className="btn" onClick={close}>
          取消
        </button>
        <button className="btn lime" disabled={busy}>
          <Check size={15} />
          保存模型
        </button>
      </footer>
    </form>
  );
}

const phases = {
  waiting: "已发起请求，等待服务商响应",
  connected: "已连接，等待首段正文",
  reasoning: "服务商已返回推理阶段信号，等待正文",
  writing: "正在接收正文",
  buffered: "已收到响应头，等待完整回复",
};
function RunActivity({ run, supported }) {
  const live = run.apiProgress,
    running = run.status === "active",
    now = Date.now();
  const a = isSummary(run)
    ? run.members.at(-1)
    : run.members[run.step % run.members.length];
  return (
    <section className="apiTrace" aria-label="运行详情">
      {running && (
        <>
          <header>
            <strong>
              {a.name} · {a.model}
            </strong>
            <small>
              {Math.max(
                0,
                Math.floor((now - (live?.start || run.updated)) / 1000),
              )}{" "}
              秒
            </small>
          </header>
          <p>
            {isSummary(run)
              ? "整理记忆"
              : `第 ${Math.floor(run.step / run.members.length) + 1}/${run.rounds} 轮 · 第 ${(run.step % run.members.length) + 1}/${run.members.length} 位`}
            {" · "}
            {run.pendingFile
              ? "等待你确认文件变更"
              : phases[live?.phase] ||
                (supported
                  ? "准备本次调用"
                  : "等待完整回复（运行中的服务尚未启用流式预览）")}
          </p>
          {live?.preview && (
            <div className="apiPreview" aria-label="实时正文">
              {live.clipped && "［仅显示最近的正文］\n"}
              {live.preview}
            </div>
          )}
        </>
      )}
      {!!run.fileEvents?.length && (
        <details open={running}>
          <summary>文件操作 · {run.fileEvents.length}</summary>
          <ul>
            {run.fileEvents.slice(-20).map((e, i) => (
              <li key={i}>
                {e.name} · {opNames[e.op] || e.op} <code>{e.path || "."}</code>{" "}
                · {e.status}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function ApiStudio({ api, Modal, IconBtn }) {
  const [pid, setPid] = useState(
      () => localStorage.getItem("relay-project") || "",
    ),
    [data, setData] = useState(null),
    [error, setError] = useState("");
  const serial = useRef(0),
    target = useRef(pid);
  const [task, Q] = useState("");
  async function reload() {
    if (target.current !== pid) return;
    const seq = ++serial.current;
    try {
      const v = await api(
        "state" + (pid ? "?project=" + encodeURIComponent(pid) : ""),
      );
      if (seq === serial.current) {
        setData(v);
        setError("");
      }
    } catch (e) {
      if (seq !== serial.current) return;
      if (pid && e.message === "项目不存在。") select("");
      else setError(e.message);
    }
  }
  function select(id) {
    ++serial.current;
    target.current = id;
    localStorage.setItem("relay-project", id);
    setData(null);
    setPid(id);
  }
  useEffect(() => {
    let stopped = false,
      timer;
    async function poll() {
      await reload();
      if (!stopped) timer = setTimeout(poll, 1200);
    }
    poll();
    return () => {
      stopped = true;
      ++serial.current;
      clearTimeout(timer);
    };
  }, [pid]);
  return (
    <div className="apiStudio">
      <header className="apiTop">
        <div className="apiWordmark">
          <img src="/relay.svg" alt="" />
          <b>Relay</b>
          <span>API STUDIO</span>
        </div>
        <span className="apiLocal">
          <i />
          本机工作台
        </span>
      </header>
      {error && (
        <p className="apiAlert" role="alert">
          {error}
        </p>
      )}
      {data ? (
        <Board
          key={data.project.id}
          {...{ api, Modal, IconBtn, data, reload, select, task, Q }}
        />
      ) : (
        !error && <p className="apiLoading">正在读取工作区…</p>
      )}
    </div>
  );
}

function Board({ api, Modal, IconBtn, data, reload, select, task, Q }) {
  const p = data.project,
    models = p.agents.filter((a) => a.type === "api"),
    runs = p.runs.filter((r) => r.mode === "api"),
    active = p.runs.find((r) => r.status === "active");
  const [tab, T] = useState("协作对话"),
    [modal, D] = useState(null),
    [rounds, R] = useState(1),
    [fileMode, F] = useState("off"),
    [memoryIds, setMemoryIds] = useState([]),
    [showActivity, setShowActivity] = useState(
      () => localStorage.getItem("relay-show-activity") !== "off",
    ),
    [runId, chooseRun] = useState(""),
    [busy, B] = useState(false),
    [notice, N] = useState("");
  const dirty = useRef(false);
  const post = (route, d) => api(route, { ...d, project: p.id });
  const discard = () =>
    !dirty.current || window.confirm("放弃当前文件中尚未保存的更改？");
  const run = runs.find((r) => r.id === runId) || runs[0];
  const memories = runs.filter((r) => r.memoryPath);
  async function act(fn) {
    if (busy) return;
    B(true);
    N("");
    try {
      await fn();
      await reload();
    } catch (e) {
      N(e.message);
    } finally {
      B(false);
    }
  }
  function move(a, delta) {
    const ids = p.agents.map((x) => x.id),
      i = ids.indexOf(a.id),
      j = ids.indexOf(models[models.indexOf(a) + delta].id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return act(() => post("order", { ids }));
  }
  const openMemory = (r) =>
    act(async () => {
      const { content } = await post("files", {
        op: "read",
        path: r.memoryPath,
      });
      D({ type: "memory", path: r.memoryPath, content });
    });
  const start = () =>
    act(async () => {
      let input = task;
      // Already-running servers only accept an on/off switch. Attach only the
      // explicitly chosen excerpts there and disable their automatic recall.
      if (!data.memorySelection && memoryIds.length) {
        const excerpts = await Promise.all(
          selectedMemories(runs, memoryIds).map(async (r) => {
            const result = await post("files", {
              op: "read",
              path: r.memoryPath,
            });
            return memoryExcerpt(result.content);
          }),
        );
        input += `\n\n${memoryHeading}\n${excerpts.join("\n\n")}`;
      }
      const v = await post("start", {
        mode: "api",
        task: input,
        rounds,
        memoryIds: data.memorySelection ? memoryIds : [],
        useMemory: false,
        fileMode,
      });
      chooseRun(v.id);
      setMemoryIds([]);
      Q("");
    });
  const ready = models.length > 0 && models.every((a) => a.hasKey);
  return (
    <div className="apiFrame">
      <div className="apiProject">
        <div>
          <span className="apiKicker">
            <FolderOpen size={14} />
            当前工作区
          </span>
          <h1>{p.name}</h1>
          <code>{p.cwd}</code>
        </div>
        <button
          className="btn"
          onClick={() => {
            if (discard()) D({ type: "folder" });
          }}
        >
          <FolderOpen size={16} />
          选择工作文件夹
        </button>
      </div>
      <nav className="apiTabs" aria-label="工作区视图">
        {[
          ["协作对话", MessagesSquare],
          ["工作区记忆", BookOpen],
          ["项目文件", FolderOpen],
        ].map(([label, I]) => (
          <button
            key={label}
            aria-current={tab === label ? "page" : undefined}
            onClick={() => {
              if (tab !== label && discard()) T(label);
            }}
          >
            <I size={16} />
            {label}
          </button>
        ))}
      </nav>
      {notice && (
        <div className="apiAlert" role="status">
          {notice}
        </div>
      )}
      {tab === "项目文件" ? (
        <Workspace p={p} post={post} dirtyRef={dirty} say={N} />
      ) : tab === "工作区记忆" ? (
        <section className="apiMemory">
          <div className="apiHeading">
            <BookOpen />
            <h2>工作区记忆</h2>
            <span>{memories.length}</span>
          </div>
          <code>relay-memory/</code>
          {!memories.length && (
            <p className="apiEmpty">当前工作区还没有协作总结。</p>
          )}
          {memories.map((r) => (
            <button
              className="apiMemoryRow"
              key={r.id}
              onClick={() => openMemory(r)}
            >
              <FileText size={19} />
              <span>
                <b>{r.task}</b>
                <code>{r.memoryPath}</code>
              </span>
              <small>{stamp(r.created)}</small>
            </button>
          ))}
        </section>
      ) : (
        <div className="apiGrid">
          <aside className="apiRail">
            <div className="apiHeading">
              <Layers />
              <h2>参与模型</h2>
              <span>{models.length}</span>
            </div>
            {models.map((a, i) => {
              const assignment = assignmentOf(a);
              return (
                <div className="apiMember" key={a.id}>
                  <div className="apiMemberTop">
                    <b className="apiIndex">{String(i + 1).padStart(2, "0")}</b>
                    <strong>{a.name}</strong>
                  </div>
                  <code>{a.model}</code>
                  <p>
                    {assignment.role} ·{" "}
                    {a.hasKey ? "密钥已配置" : "缺少 API Key"}
                  </p>
                  {assignment.responsibilities && (
                    <p className="apiAssignment">
                      <b>负责的工作：</b>
                      {assignment.responsibilities}
                    </p>
                  )}
                  <div className="apiActions">
                    <IconBtn
                      icon={Pencil}
                      label={"编辑 " + a.name}
                      disabled={!!active}
                      onClick={() => D({ type: "model", old: a })}
                    />
                    <IconBtn
                      icon={Trash2}
                      label={"删除 " + a.name}
                      disabled={!!active}
                      onClick={() => {
                        if (
                          window.confirm(`删除模型 ${a.name}？已有问答会保留。`)
                        )
                          act(() => post("remove", { id: a.id }));
                      }}
                    />
                    <IconBtn
                      icon={ArrowUp}
                      label={"上移 " + a.name}
                      disabled={!!active || !i}
                      onClick={() => move(a, -1)}
                    />
                    <IconBtn
                      icon={ArrowDown}
                      label={"下移 " + a.name}
                      disabled={!!active || i === models.length - 1}
                      onClick={() => move(a, 1)}
                    />
                  </div>
                </div>
              );
            })}
            {!models.length && <p className="apiEmpty">尚未配置 API 模型</p>}
            <button
              className="btn apiAdd"
              disabled={!!active}
              onClick={() => D({ type: "model" })}
            >
              <CirclePlus size={16} />
              添加模型
            </button>
            {active && active.mode !== "api" && (
              <p className="apiAlert">
                旧版协作仍在运行。<a href="/?legacy=1">打开旧版任务</a>
              </p>
            )}
          </aside>
          <section className="apiConversation">
            <div className="apiHeading">
              <MessagesSquare />
              <h2>协作任务</h2>
            </div>
            <textarea
              aria-label="协作任务"
              className="apiTask"
              placeholder="这次要让模型一起解决什么问题？"
              maxLength={100000}
              value={task}
              onChange={(e) => Q(e.target.value)}
            />
            <div className="apiControls">
              <label>
                轮数
                <select
                  value={rounds}
                  onChange={(e) => R(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} 轮
                    </option>
                  ))}
                </select>
              </label>
              <label>
                项目文件权限
                <select value={fileMode} onChange={(e) => F(e.target.value)}>
                  <option value="off">不读取</option>
                  <option value="read">只读</option>
                  <option value="review">修改需确认</option>
                </select>
              </label>
              <label title="只切换本地显示，不会额外调用模型">
                <input
                  type="checkbox"
                  checked={showActivity}
                  onChange={(e) => {
                    setShowActivity(e.target.checked);
                    localStorage.setItem(
                      "relay-show-activity",
                      e.target.checked ? "on" : "off",
                    );
                  }}
                />
                显示运行详情
              </label>
            </div>
            <details className="apiRecall">
              <summary>
                <BookOpen size={15} />
                选择记忆{" "}
                <small>
                  {memoryIds.length
                    ? `已选 ${memoryIds.length}/${maxMemories}`
                    : "未引用"}
                </small>
              </summary>
              {memories.length ? (
                <fieldset disabled={busy}>
                  <legend>本次任务引用的记忆（最多 {maxMemories} 条）</legend>
                  <div className="apiRecallList">
                    {memories.map((r) => (
                      <div className="apiRecallRow" key={r.id}>
                        <label>
                          <input
                            type="checkbox"
                            checked={memoryIds.includes(r.id)}
                            disabled={
                              !memoryIds.includes(r.id) &&
                              memoryIds.length >= maxMemories
                            }
                            onChange={(e) =>
                              setMemoryIds(
                                e.target.checked
                                  ? [...memoryIds, r.id]
                                  : memoryIds.filter((id) => id !== r.id),
                              )
                            }
                          />
                          <span>
                            {r.task.split("\n")[0].slice(0, 120)}
                            <small>{stamp(r.created)}</small>
                          </span>
                        </label>
                        <IconBtn
                          icon={FileText}
                          label={`预览记忆：${r.task.split("\n")[0].slice(0, 120)}`}
                          onClick={() => openMemory(r)}
                        />
                      </div>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <p className="apiEmpty">当前工作区还没有已保存的记忆。</p>
              )}
            </details>
            <div className="apiLaunch">
              <small>
                {models.length
                  ? `${models.length} 个模型 × ${rounds} 轮，另调用一次生成总结`
                  : "添加模型后即可开始"}
              </small>
              <button
                className="btn lime"
                disabled={busy || !!active || !ready || !task.trim()}
                onClick={start}
              >
                <Play size={15} />
                开始协作
              </button>
            </div>
            <div className="apiHeading apiLogTitle">
              <MessagesSquare />
              <h2>问答记录</h2>
              {runs.length > 0 && (
                <select
                  aria-label="历史任务"
                  value={run?.id}
                  onChange={(e) => chooseRun(e.target.value)}
                >
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {stamp(r.created)} · {r.task.slice(0, 40)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {showActivity &&
              run &&
              (run.status === "active" || !!run.fileEvents?.length) && (
                <RunActivity run={run} supported={data.apiStreaming} />
              )}
            {!run ? (
              <p className="apiEmpty">还没有 API 协作记录。</p>
            ) : (
              <>
                <article className="apiMessage user">
                  <header>
                    <b>我的问题</b>
                    <small>{stamp(run.created)}</small>
                  </header>
                  <div>{run.task}</div>
                  {!!run.memoryIds?.length && (
                    <small>
                      本次引用：
                      {run.memoryIds
                        .map(
                          (id) =>
                            memories
                              .find((m) => m.id === id)
                              ?.task.split("\n")[0]
                              .slice(0, 80) || id,
                        )
                        .join("、")}
                    </small>
                  )}
                </article>
                {run.messages.map((m, i) => (
                  <article className="apiMessage" key={i}>
                    <header>
                      <Cpu size={16} />
                      <b>{m.name}</b>
                      <small>第 {m.round} 轮</small>
                    </header>
                    <div>{m.text}</div>
                  </article>
                ))}
                <div className="apiProgress" role="status">
                  <strong>
                    {run.status === "active"
                      ? run.pendingFile
                        ? "等待确认文件变更"
                        : isSummary(run)
                          ? `正在由 ${run.members.at(-1).name} 整理记忆…`
                          : `第 ${Math.floor(run.step / run.members.length) + 1} 轮 · 等待 ${run.members[run.step % run.members.length].name} 回复…`
                      : statuses[run.status]}
                  </strong>
                  {run.status === "active" && (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => act(() => post("stop", { run: run.id }))}
                    >
                      <Square size={13} />
                      停止
                    </button>
                  )}
                  {["failed", "interrupted", "stopped"].includes(
                    run.status,
                  ) && (
                    <button
                      className="btn"
                      disabled={busy || !!active}
                      onClick={() => act(() => post("retry", { run: run.id }))}
                    >
                      <RotateCcw size={14} />
                      {isSummary(run) ? "重试记忆" : "从本轮重试"}
                    </button>
                  )}
                  {run.memoryPath && (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => openMemory(run)}
                    >
                      <BookOpen size={14} />
                      查看记忆
                    </button>
                  )}
                </div>
                {run.error && (
                  <p className="apiAlert" role="alert">
                    {run.error}
                  </p>
                )}
                {run.pendingFile && (
                  <FileReview run={run} post={post} reload={reload} say={N} />
                )}
              </>
            )}
          </section>
        </div>
      )}
      {modal && (
        <Modal
          title={
            {
              folder: "选择工作文件夹",
              model: modal.old ? "编辑模型" : "添加模型",
              memory: "协作总结",
            }[modal.type]
          }
          close={() => D(null)}
        >
          {modal.type === "folder" && (
            <FolderPicker
              api={api}
              initial={p.cwd}
              close={() => D(null)}
              choose={(id) => {
                D(null);
                if (id !== p.id) select(id);
              }}
            />
          )}
          {modal.type === "model" && (
            <ModelForm
              old={modal.old}
              nativeResponsibilities={data.modelResponsibilities === true}
              post={post}
              saved={reload}
              close={() => D(null)}
            />
          )}
          {modal.type === "memory" && (
            <div className="apiNote">
              <code>{modal.path}</code>
              <pre>{modal.content}</pre>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
