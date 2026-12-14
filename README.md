# Coworker · Relay Studio

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Windows portable workbench](https://github.com/hjf-dev/coworker/actions/workflows/windows.yml/badge.svg)](https://github.com/hjf-dev/coworker/actions/workflows/windows.yml)
![Platform](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Linux-lightgrey)

**One task, several LLMs, taking turns.** Model A drafts, model B challenges it, model C rewrites. Every model reads what the models before it said. When the relay ends, the last model writes up the conclusion, the evidence behind it, what's still open, and the next step — as a Markdown file inside your own folder.

- **Relay, not parallel.** Sequential hand-off, so later models react to earlier reasoning instead of answering the same prompt four times.
- **Bring your own key.** Any OpenAI-compatible Chat Completions API works out of the box (DeepSeek, Doubao/Volcengine, OpenAI, or a custom base URL). Keys live in the local server's memory only — never in browser storage, project files, or session logs.
- **Local-first.** The server binds `127.0.0.1` and nothing else. Conversations, model configs and the generated memory stay on your machine.
- **Files are opt-in.** Project files are unreadable by default. Turn on read-only, or "confirm every write" to approve each create/modify/delete yourself.
- **No extension, no IDE pairing.** A browser tab and Node.js is the whole install.

## Quick start

**Linux (source, Node.js ≥ 22.12)**

```bash
cd linux && ./start.sh     # installs deps and builds the frontend on first run
```

**Windows (nothing to install)**

Grab `Relay-Studio-Windows-x64.zip` from [Releases](https://github.com/hjf-dev/coworker/releases), extract it completely, double-click `start.cmd`. Node.js is bundled — no WSL, no Git Bash, no npm needed.

Then open the URL printed in the terminal (e.g. `http://127.0.0.1:4180`), pick a working folder, add your models with their API keys, reorder them into the sequence you want, and start a task.

MIT licensed. Use it, fork it, ship it commercially — just keep the copyright notice.

---

## 中文说明

多模型 API 协作工作台（Relay Studio 0.1）。在本机选择一个工作文件夹，用各家服务商的 API Key 让多个模型**按顺序接力**回答同一个问题：前一个模型的发言会作为上下文传给下一个，最后一位模型再整理出结论、依据、未决问题和下一步，保存成一份 Markdown 记忆。

不需要浏览器扩展，也不需要 IDE 配对。

### 目录说明

```
coworker/
├── linux/     源码版，跨平台代码主体，用 ./start.sh 启动
└── windows/   Windows 打包版（便携包解压后的内容），双击 start.cmd 启动
```

| 你想做什么 | 去这里 |
|---|---|
| 在 Linux 上运行 / 改代码 | [`linux/`](./linux) |
| 在 Windows 上直接用，不想装环境 | 下载 [Releases](https://github.com/hjf-dev/coworker/releases) 里的 `Relay-Studio-Windows-x64.zip`，解压后双击 `start.cmd` |
| 在 Windows 上跑本仓库的打包版 | [`windows/`](./windows)，需本机已装 Node.js 22.12+ |

> Windows 免安装压缩包内置 Node 运行时（84MB），体积原因放在 **Releases** 附件里，没有进仓库。

### 快速开始

#### Linux

```bash
cd linux
./start.sh
```

首次启动会自动安装依赖并构建前端，然后终端会输出本机网址，例如 `http://127.0.0.1:4180`。需要 Node.js 22.12 或更高版本。

#### Windows

- **免安装**：从 Releases 下载 zip → 完整解压（不要在压缩包里直接启动）→ 双击 `start.cmd`
- **用本仓库的 `windows/` 目录**：需先装 Node.js 22.12+，进入目录双击 `start.cmd`

详细说明见 [`windows/README.md`](./windows/README.md)。

### 配置参与模型

1. 点击 **选择工作文件夹**，选一个可写的本地目录
2. 点击 **添加模型**：选服务商 → 填 **API Key** → 点 **获取可用模型** 或直接填 **模型 ID** → 填 **协作角色** → **保存模型**
3. 用箭头调整接力顺序，例如先让 DeepSeek 出方案，再让豆包审查
4. 在 **协作任务** 里输入问题，选轮数，点 **开始协作**

预设之外任何 Chat Completions 兼容服务，选 **自定义兼容接口** 并填写 API 基础地址（不要带 `/chat/completions`）。

### 密钥安全

- 页面里填的 API Key 只保存在本机服务进程内存，不写入浏览器存储、项目文件或会话记录
- 刷新页面仍可使用；**重启服务后需要重新填写**
- 服务默认只监听 `127.0.0.1`，请不要把工作台代理到公网
- 只向可信的 API 地址提交密钥

### 项目文件权限

默认不读取项目文件。需要模型处理文件时，把 **项目文件权限** 设为 **只读** 或 **修改需确认**（后者每项新建、修改、删除都要你确认）。

### 文档

- [`linux/README.md`](./linux/README.md) — 完整使用说明（含记忆复用、重试、文件权限）
- [`linux/docs/`](./linux/docs) — 工作区、浏览器、IDE、旧版接力等专题文档

### 许可

[MIT License](./LICENSE) © 2026 hjf

可自由使用、修改、分发，包括商业用途，保留版权声明即可。第三方依赖的许可证见 `windows/licenses/`。
