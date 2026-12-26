![QwenMate — JetBrains IDE 内的 Qwen Code 可视化工作台](./docs/media/poster.jpg)

<h1 align="center">
  <img src="./src/main/resources/META-INF/pluginIcon.svg" width="44" height="44" alt="QwenMate" style="vertical-align: middle;">
  QwenMate
</h1>

<p align="center">
  <strong>为开源编程智能体 Qwen Code 打造的原生体验 JetBrains IDE 可视化工作台</strong>
</p>

<p align="center">
  Precision Studio 双主题 · 四态限高过程舱 · 零 Node 子进程秒开历史 · IDE 原生 Diff 审阅 · 共享 <code>~/.qwen</code> 配置
</p>

<p align="center">
  <a href="https://plugins.jetbrains.com/plugin/34842"><img src="./docs/media/badges.zh.svg" alt="QwenMate v1.2.0 状态徽章" width="756"></a>
</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.md">English</a> · <a href="https://liangshoux.github.io/qwen-mate/">在线帮助文档</a> · <a href="https://plugins.jetbrains.com/plugin/34842">JetBrains 插件市场</a> · <a href="./CHANGELOG.zh-CN.md">更新日志</a>
</p>

QwenMate 不复刻封闭的私有 Agent 内核，也不架设任何云端中转服务器。底层任务规划、代码读写、命令执行与 MCP 工具调用，全部由本机运行的官方 `@qwen-code/sdk` 通过 `query()` 接口直接驱动——SDK 已内置 Qwen Code CLI，底层经双向 `stream-json` stdio 协议通信，无需受限于标准 ACP 的通用子集裁剪。

QwenMate 负责把这套终端智能体工作流与 JetBrains IDE 深度缝合：在右侧工具窗口提供无残影的 Precision Studio 对话界面、四态限高过程舱、编辑器与终端上下文直达、IDE 原生 Diff 审阅、零 Node 子进程秒开历史，以及对 `~/.qwen/settings.json` 的无损可视化管理。你在终端配好的模型、OAuth 登录态、MCP 与 Skills 在插件里即开即用；反过来，若直接在插件内录入 API Key，不单独全局安装 `qwen` 命令行同样可以完整工作。

<p align="center">
  <img src="./docs/media/flow.zh.svg" alt="QwenMate 四步本机闭环工作流" width="880">
</p>
<p align="center">
  <sub>从采集编辑器与终端上下文，到本机 SDK 会话调度、四态过程舱权限审批，再到 IDE 原生 Diff 审阅与本地沉淀的完整闭环。</sub>
</p>

---

## 安装

1. **安装插件**
   - **JetBrains 插件市场（推荐）**：打开 IDE `设置 / Settings → 插件 / Plugins → Marketplace`，搜索 **QwenMate**（[插件 ID `34842`](https://plugins.jetbrains.com/plugin/34842)）安装并重启。
   - **离线安装包**：从 [GitHub Releases](https://github.com/LiangshouX/qwen-mate/releases) 下载 `qwen-mate-<version>.zip`，通过 `插件 → ⚙️ → 从磁盘安装插件…` 导入。

2. **安装 Qwen Code SDK**
   - 打开右侧边栏 **QwenMate** 工具窗口，点击右上角 `设置 → 模型与运行时`，展开顶部「运行时健康状态」栏一键在线安装、升级或回退 `@qwen-code/sdk`（独立安装在 `~/.qwenmate/dependencies/qwen-sdk/`，不污染全局 npm）。
   - **企业隔离内网**：获取 SDK 离线安装包后运行随包 `install-offline.bat`（Windows）或 `install-offline.sh`（macOS / Linux），将其部署至 `~/.qwenmate/dependencies/qwen-sdk/`。

3. **配置模型与认证**
   - **可视化配置 API Key**：在 `设置 → 模型与运行时` 直接连接 Alibaba ModelStudio（百炼）、第三方服务商或自定义 OpenAI / Anthropic / Gemini 兼容网关。
   - **复用 Qwen OAuth 免密登录**：如需使用 Qwen 官方网页授权登录，在终端安装并运行一次 `qwen` 完成登录，插件会自动共享同一登录凭据。

---

## 它能做什么

- **四态限高过程舱与常驻三栏底舱。** 思考推理、工具执行与子代理调用聚合在 `clamp(220px, 38vh, 340px)` 限高内滚视口内，配备吸顶舱头、「最新步骤」回跳胶囊与 `Ctrl/Cmd+F` 搜索自动展开；流式输出期间保持稳态不因阶段性文本跳变，完结后平滑收拢为单行摘要条，手动停止或报错则以终态高亮定格；一体式悬浮输入舱底部常驻「任务 | 子代理 | 编辑」三栏状态骨架与实时上下文占用百分比。
- **空输入框幽灵后续建议与首帧静默短标题。** 每轮回复结束后，优先经进程内 HTTP 直连快车道（8 秒上限、关闭思考）或 `Tip:` 零 Token 提取预测下一步追问，在空输入框渲染真实 DOM 幽灵叠层，按 `Tab` 或 `→` 一键采纳且绝不误自动提交；新会话在首帧 `session_init` 即并行静默生成同语种短标题，带外流式刷新而不落盘任何辅助会话。
- **6 档思考深度、独立思考开关与消息队列。** 提供 `Default`（默认跟随 CLI 配置，不向自定义网关强注非标 `reasoning` 参数）与 `Low / Medium / High / XHigh / Max` 共 6 档深度，可通过左下角菜单或 `/effort` 切换；配独立思考开关，关闭时经最低优先级系统默认覆写禁用推理，不污染 `~/.qwen/settings.json`；AI 运行中按 `Ctrl+Q` 可将新消息排入队列，支持单条或一键全部撤回输入框继续编辑。
- **本地化斜杠命令与快捷引用。** `/model` 在本地弹出全局默认模型底部单选面板（亦支持 `/model <id>` 切换当前会话、`/model --global <id>` 写入全局默认），`/mcp`、`/skills`、`/clear`、`/effort` 对齐 CLI 命令表并在本地拦截当前模式不可用命令；输入框支持 `@` 引用文件或目录、`#` 唤起智能体、`!` 插入提示词模板，以及直接 `Ctrl+V` 粘贴截图或复制的图片文件缩略图。
- **IDE 原生上下文直达与五档权限审阅。** 编辑器选中代码按 `Ctrl+Alt+K`（macOS `Cmd+Alt+K`）直达会话，按 `Ctrl+Shift+Q` 发起快速修复；全面兼容 2023.3 – 2026.3 新版 Reworked 与经典终端选区发送、控制台报错发送及 Run/Debug 输出监听；提供 `规划（只读） / 请求授权 / 自动接受编辑 / 自动模式 / YOLO` 五档权限控制，文件改动直接唤起 IDE 原生 Diff 视图逐处审阅与一键回滚。
- **零 Node 子进程秒开历史与 366 天本地用量看板。** 历史面板由纯 Java `HistoryLocalMetadataStore` 进程内直读合并收藏与标题（零 Node.js 子进程拉起），首帧 3 秒后后台受管预热索引，长会话首屏分页加载最新 15 轮；`设置 → 用量` 基于本机 `~/.qwen/projects/` 转录实时聚合全量 / 按项目 / 按会话三维度 Token 拆分、模型份额、技能调用排行、每日趋势与 12 个月热力图。
- **6 栏设置中心与 JSONC 无损同步。** 设置中心重构为「通用、模型与运行时、AI 功能、MCP、资源库（智能体 | 技能与自定义命令 | 提示词）、用量」6 栏并带双层 Keep-Alive 切页防闪烁缓存；供应商与 MCP 配置按 CLI 同源 JSONC 算法原子写回 `~/.qwen/settings.json`，注释、缩进与 BOM 逐字节保持；Git 提交面板一键生成提交信息（Commit AI）与提示词增强全局启用 `--no-chat-recording`，绝不污染历史会话。
- **面向 JCEF OSR 与企业内网的渲染及启动韧性。** 内置 SIL OFL 可变字体 Geist Sans / Geist Mono 并以 Base64 离线内联兼容 remote-mode JCEF，支持深浅双槽 WCAG 2.1 自适应配色、4 种 Diff 主题与 10 种界面语言；全站清零模态层高斯模糊并配 `useOsrPortalRepaintGuard` 浮层卸载重绘守卫，消除 OSR 残影；针对企业杀软文件锁与慢磁盘提供退避重试与 `~/.qwenmate/runtime` 解压回退。

---

## 架构与数据边界

<p align="center">
  <img src="./docs/media/architecture.zh.svg" alt="QwenMate 架构与本地数据边界" width="880">
</p>

- **零中转直连**：所有大模型请求均由本机 Node.js 桥接进程（`ai-bridge`）与 `@qwen-code/sdk` 直接发往你配置的模型端点（百炼 / ModelStudio、OpenAI / Anthropic / Gemini 兼容服务或企业内网网关）。插件没有后端服务器，无遥测，不上报任何代码或统计数据。
- **单向安全凭据写入**：API Key 仅在 `设置 → 模型与运行时` 的密码框中按需录入，经本机进程 `stdin` 写入用户级 `~/.qwen/settings.json`；已存密钥永不回显到前端界面，也不写入任何日志；插件绝不扫描磁盘寻找其它密钥。
- **清晰的磁盘文件边界**：
  - `~/.qwen/settings.json`：模型供应商、默认模型与 MCP 服务器配置（与终端 Qwen Code CLI 双向共享，JSONC 无损保留注释与格式）。
  - `~/.qwen/projects/`：按项目组织的会话 JSONL 转录文件（供历史恢复与纯本地 366 天用量聚合读取，内部单次辅助调用不落盘）。
  - `~/.qwen/commands/` 与 `<project>/.qwen/commands/`：全局与项目级自定义斜杠命令。
  - `~/.qwenmate/`：插件自身外观交互配置（`config.json`）、独立 SDK 依赖（`dependencies/qwen-sdk/`）、运行时解压回退目录（`runtime/`）与本地历史元数据缓存。

---

## 环境要求

- **JetBrains IDE**：`2023.3` – `2026.3.*`（Build `233` – `263.*`，涵盖 IntelliJ IDEA Ultimate / Community、PyCharm、WebStorm、GoLand、CLion、PhpStorm、Rider、RubyMine、DataGrip、RustRover 及启用了 `Web Browser (JCEF)` 插件的 Android Studio），需运行在带 **JCEF** 的 JetBrains Runtime（JDK 17+）上。
- **Node.js**：插件启动检测最低 `>= 18`，但当前 `@qwen-code/sdk` 要求 `>= 22`，**推荐使用 `22 LTS`**（不建议使用 Node.js 24，规避其已知的 Windows 子进程 `spawn EBUSY` 问题）。
- **Qwen Code SDK**：`@qwen-code/sdk`（在插件 `设置 → 模型与运行时` 内一键安装或离线导入，SDK 已自带绑定的 Qwen Code CLI）。
- **Qwen Code CLI（可选）**：仅当你需要通过终端 `qwen` 执行 OAuth 网页授权登录或在独立终端中使用命令行时才需全局安装（详见 [Qwen Code 官方文档](https://qwenlm.github.io/qwen-code-docs/zh/users/overview)）。
- **macOS Retina 滚动调优（可选）**：若在 macOS 高分屏遇到 JCEF 滚动掉帧，可在 IDE `帮助 → 编辑自定义 VM 选项` 中加入 `-Dide.browser.jcef.gpu.disable=true` 并重启 IDE。

---

## 文档导航

在线文档站：**[https://liangshoux.github.io/qwen-mate/](https://liangshoux.github.io/qwen-mate/)**（支持中英双语切换与全文检索）。

| 文档 | 读者 | 内容 |
| :--- | :--- | :--- |
| [安装指南](https://liangshoux.github.io/qwen-mate/guide/installation) | 首次使用者 / 内网用户 | 插件市场与离线 ZIP 安装、SDK 在线与内网离线部署、JCEF 环境自检 |
| [快速上手](https://liangshoux.github.io/qwen-mate/guide/getting-started) | 日常使用者 | 首轮对话、四态过程舱、选区与终端快捷键、斜杠命令、五档权限与 Diff 审阅 |
| [设置与配置参考](https://liangshoux.github.io/qwen-mate/guide/settings) | 进阶配置者 | 6 栏设置中心详解、供应商与模型字段、双槽配色与字体、本地配置文件路径表 |
| [FAQ 与故障排查](https://liangshoux.github.io/qwen-mate/guide/faq) | 遇到报错或异常时 | SDK 与 CLI 关系、登录与第三方网关排查、Windows Node 24 / 内网杀软 / JCEF 故障处理 |
| [架构与技术设计](./docs/技术设计文档.md) | 贡献者 / 架构审阅 | Java 宿主层、React Webview 与 `ai-bridge` 三层设计、线程模型与启动状态机 |
| [ACP 能力矩阵](./docs/ACP能力矩阵.md) | 贡献者 / 协议对照 | 标准 ACP 通道与 QwenMate SDK 直连路径的能力边界对比及 Java SDK 演进评估 |
| [跨版本兼容性门禁](./docs/compatibility/README.md) | 维护者 / 发布审阅 | 2023.3 – 2026.3.2 反射兼容策略、IDE 验证矩阵与字节码零弃用扫描脚本 |
| [更新日志](./CHANGELOG.zh-CN.md) | 全体用户 | 各版本新增特性、体验优化与问题修复记录 |

---

## 从源码构建与开发门禁

项目由三部分组成：根工程为 **Java 17 IntelliJ Platform 插件**（Gradle 8.14.4），`webview/` 为 **React 19 + TypeScript + Vite 单文件前端**，`ai-bridge/` 为 **Node.js ESM 协议与配置桥接层**（`docs-site/` 为独立的 VitePress 帮助文档站）。

```bash
# 1. 启动沙箱 IDE 调试插件（Gradle 会自动构建 webview 并打包 ai-bridge）
./gradlew runIde

# 2. 构建可发布的插件安装包（产物位于 build/distributions/qwen-mate-<version>.zip）
./gradlew buildPlugin
```

提交代码或发版前，建议依次运行全栈四重门禁与文档站冒烟测试：

```bash
# Gate 1: ai-bridge 协议、JSONC 设置写入器与静默直连通道单测
cd ai-bridge && node --test

# Gate 2: Webview 组件单测与单文件生产构建
cd ../webview && npm test && npm run build

# Gate 3 & 4: Java 单元测试、Checkstyle 与 233–263 字节码零弃用门禁
cd .. && ./gradlew test checkstyleMain --no-daemon
python docs/compatibility/scripts/check_compiled_refs.py

# Docs Site: 帮助网站静态构建与 12 页链接/布局冒烟校验
cd docs-site && npm run build && npm test
```

---

## 许可、致谢与声明

- **开源许可**：[MIT License](./LICENSE)。欢迎通过 [GitHub Issues](https://github.com/LiangshouX/qwen-mate/issues) 反馈问题或提交 Pull Request。
- **开源致谢**：早期基础框架源自 [CC GUI](https://github.com/zhukunpenglinyutong/jetbrains-cc-gui)（MIT），并针对 Qwen Code 官方 SDK（`query()` 流式通道）、本地配置共享与 Precision Studio 交互体系完成深度重构与定向适配。
- **独立社区声明**：QwenMate 为独立开源社区项目，与阿里云（Alibaba Cloud）及 JetBrains 无隶属、官方合作或背书关系。
