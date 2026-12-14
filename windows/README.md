# Windows 版（Relay Studio 0.1）

本目录是 Windows 便携包 **解压后的内容**，双击 `start.cmd` 即可启动工作台。

## 两种用法

### 1. 免安装（推荐）

到仓库的 [Releases](https://github.com/123454321234543/coworker/releases) 页面下载 `Relay-Studio-Windows-x64.zip`，完整解压到本地可写目录后双击 `start.cmd`。
压缩包里带有内置的 Node.js 运行时（`runtime\node.exe`），**不需要**安装 Node.js。

> `runtime\node.exe` 有 84MB，不适合放进 Git 仓库，所以本目录不含它；它只随 Releases 的压缩包分发。

### 2. 用本目录直接运行

本机已安装 Node.js 22.12 或更高版本时，直接双击 `start.cmd` 也可以。
`start.cmd` 会先找 `runtime\node.exe`，找不到就回退到系统 PATH 里的 `node.exe`。

命令行方式：

```cmd
start.cmd
```

需要重启时运行 `start.cmd --restart`。有协作任务正在运行时，服务会拒绝重启。

## 目录里有什么

| 路径 | 说明 |
|---|---|
| `start.cmd` | Windows 启动入口 |
| `start.mjs` / `server.mjs` 等 | 服务端与业务逻辑（源码） |
| `dist/` | 已构建好的前端静态资源 |
| `extension/` | 浏览器扩展（旧版接力功能用，可选） |
| `node_modules/` | 仅保留 `koffi` 及 Windows 原生二进制，用于文件夹选择器 |
| `docs/` | 附加文档 |
| `licenses/` | 第三方依赖的许可证 |

## 注意

- 本目录由 `linux/scripts/package-windows.sh` 打包生成，**不要在这里直接改代码**，改动请回到 `linux/` 源码目录，重新打包后同步过来。
- 会话与模型配置保存在 `%LOCALAPPDATA%\RelayStudio`；协作总结保存在你为任务选择的工作文件夹下的 `relay-memory\` 中。
- 页面里填写的 API Key 只存在于本机服务进程内存，重启服务后需重新填写。

## 配置与使用说明

选择工作文件夹 → 添加模型（选服务商、填 API Key、获取可用模型、填协作角色）→ 输入协作任务 → 开始协作。
完整说明见 `docs/` 与仓库根目录的 `README.md`。
