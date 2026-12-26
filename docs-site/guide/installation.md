# 安装指南

QwenMate 的运行由两部分组成：**JetBrains IDE 插件本体**，以及在本地驱动智能体引擎的 **Qwen Code SDK**（`@qwen-code/sdk`）。无论在公网开发环境还是完全隔离的企业内网，都可以按以下步骤在数分钟内完成部署。

## 环境要求

| 组件 | 版本与要求 | 说明 |
| --- | --- | --- |
| **JetBrains IDE** | `2023.3` – `2026.3.*`（Build `233` – `263.*`） | 支持 IntelliJ IDEA（Ultimate / Community）、PyCharm、WebStorm、GoLand、CLion、PhpStorm、Rider、RubyMine、DataGrip、RustRover，以及安装了 `Web Browser (JCEF)` 插件的 Android Studio |
| **IDE 运行时** | 带 **JCEF** 的 JetBrains Runtime（JDK 17+） | 绝大多数官方发行的 JetBrains IDE 默认自带；若提示缺少 JCEF，可按 [FAQ](./faq) 一键切换 Boot Runtime |
| **Node.js** | 插件检测最低 `>= 18`，当前 `@qwen-code/sdk` 要求 `>= 22`（**推荐 `22 LTS`**） | 用于运行本机 `ai-bridge` 与 `@qwen-code/sdk`；**不建议使用 Node.js 24**（在 Windows 上存在上游 `spawn EBUSY` 子进程问题） |
| **Qwen Code SDK** | `@qwen-code/sdk` | 首次使用时在插件内一键安装或通过离线包部署，独立存放在 `~/.qwenmate/dependencies/qwen-sdk/` |
| **Qwen Code CLI** | *可选*（全局 `qwen` 命令） | `@qwen-code/sdk` 内部**已自带绑定的 CLI**；若你在插件内直接配置 API Key，无需单独安装全局 `qwen` 命令。仅在需要终端网页 OAuth 登录或独立终端命令行时才需安装 |

## 第一步：安装插件本体

### 方式一：JetBrains 插件市场在线安装（推荐）

1. 打开 IDE `设置 / Settings → 插件 / Plugins → Marketplace`
2. 搜索 **QwenMate**（插件 ID `34842`），点击 **安装 / Install**
3. 安装完成后按提示重启 IDE

### 方式二：离线 ZIP 安装（内网或无市场访问环境）

1. 在可访问外网的机器上前往 [GitHub Releases](https://github.com/LiangshouX/qwen-mate/releases) 下载对应版本的 `qwen-mate-<version>.zip`（**不要解压**该 ZIP）
2. 在目标 IDE 中打开 `设置 / Settings → 插件 / Plugins`，点击右上角齿轮图标 `⚙️ → 从磁盘安装插件… / Install Plugin from Disk…`
3. 选择刚刚下载的 `.zip` 文件并重启 IDE

## 第二步：安装 Qwen Code SDK 依赖

打开 IDE 右侧边栏的 **QwenMate** 工具窗口，点击面板右上角齿轮图标进入 **设置**，切换到左侧的 **`模型与运行时`** 页面，点击顶部的 **「运行时健康状态」** 胶囊展开环境管理区。

### 在线安装、升级与回退

1. 在 **`设置 → 模型与运行时`** 顶部的运行时详情区，确认 Node.js 已自动识别（若未识别，可在 **`设置 → 通用`** 或运行时路径框手动指定 `node` 可执行文件绝对路径）
2. 在 **SDK 依赖** 卡片中选择目标版本，点击一键安装；日后的版本升级、回退与重装同样在此处完成，全程安装在 `~/.qwenmate/dependencies/qwen-sdk/`，不会污染系统的全局 npm 目录

::: tip 淘宝 npm 镜像源同步延迟提示
若使用淘宝 npm 镜像（`npmmirror`）在线安装最新 SDK 时出现「SDK 安装不完整 — 缺少 native 二进制文件」诊断卡片，这是镜像源尚未同步完平台二进制包导致的上游现象（非插件缺陷）。临时切回 npm 官方源重装，或在面板内回退一个已同步的历史版本即可，详见 [FAQ](./faq)。
:::

### 企业内网离线安装（无外网环境）

1. 获取制作好的 Qwen Code SDK 离线依赖包并拷贝至内网开发机
2. 在终端运行离线包根目录下的 `install-offline.bat`（Windows）或 `install-offline.sh`（macOS / Linux），脚本会将完整依赖部署至 `~/.qwenmate/dependencies/qwen-sdk/`
3. 回到 QwenMate 的 **`设置 → 模型与运行时`** 刷新检测状态，显示 SDK 已就绪即可

## 第三步：配置模型与认证凭据

QwenMate 与 Qwen Code CLI 共享用户级配置文件 `~/.qwen/settings.json`，支持两种认证路径：

### 路径 A：在插件内直接配置 API Key（无需安装全局 CLI）

1. 打开 **`设置 → 模型与运行时`** 下方的供应商管理分组（涵盖 **Alibaba ModelStudio / 百炼**、**第三方服务商**、**自定义接入** 与 **独立模型**）
2. 选择要连接的供应商或新建自定义网关，选择兼容协议（OpenAI / Anthropic / Gemini 兼容）、填写 Base URL、在密码框中填入 API Key 并勾选或添加模型 ID
3. 点击保存后，配置按 CLI 同源 JSONC 无损算法原子写回 `~/.qwen/settings.json`（已存密钥永不回显、不落日志），无需安装全局 `qwen` 命令即可直接开始对话

### 路径 B：复用终端 Qwen OAuth 登录态

如果你希望使用 Qwen 官方提供的浏览器免密 OAuth 登录：

1. 按 [Qwen Code 官方文档](https://qwenlm.github.io/qwen-code-docs/zh/users/overview) 在终端全局安装命令行（`npm install -g @qwen-code/qwen-code@latest`）
2. 在终端运行 `qwen` 并按引导完成网页授权登录
3. 回到 IDE 中的 QwenMate，插件会自动读取同一登录凭据，无需二次登录

## 验证安装

1. 从 IDE 右侧边栏打开 **QwenMate** 工具窗口（若侧边栏未显示图标，可通过菜单 `视图 / View → 工具窗口 / Tool Windows → QwenMate` 唤出）
2. 在 **`设置 → 模型与运行时`** 确认 **Node.js** 与 **SDK 依赖** 均为就绪状态，且下方至少已有一个「使用中」或已配置模型的供应商
3. 回到聊天页发送一条测试消息（例如 `简述当前工程的目录结构`），能够看到流式输出与过程舱动态即代表安装完成

## 升级与卸载

- **升级插件**：通过 JetBrains Marketplace 一键更新，或从磁盘导入新版本 `.zip` 覆盖安装（升级版本时插件会自动清理过期的 `ai-bridge` 解压缓存）
- **升级 / 回退 SDK**：在 **`设置 → 模型与运行时`** 展开运行时状态栏即可切换 SDK 版本
- **卸载与数据清理**：在 `设置 → 插件 → QwenMate` 执行卸载。卸载插件默认保留 `~/.qwenmate/`（插件外观配置、SDK 依赖与本地标题索引）以及 `~/.qwen/`（CLI 共享配置与项目历史会话），如需彻底移除可在退出 IDE 后手动删除这两个目录（删除 `~/.qwen/` 前请注意备份重要会话记录）

## 下一步

前往 [快速上手](./getting-started)，在 5 分钟内掌握四态过程舱、选区/终端快捷键、本地斜杠命令与原生 Diff 代码审阅。
