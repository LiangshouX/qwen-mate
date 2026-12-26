# FAQ 与故障排查

## 核心概念：SDK、CLI 与模型配置

### 安装了 Qwen Code SDK 之后，还必须全局安装 `qwen` CLI 吗？

**不一定，取决于你的认证与使用方式：**

- **仅在插件内通过 API Key 使用（无需全局安装 CLI）**：插件在 `~/.qwenmate/dependencies/qwen-sdk/` 中安装的官方 `@qwen-code/sdk` **内部已经自带了绑定的 Qwen Code CLI**。只要你在 **`设置 → 模型与运行时`** 中配置好了供应商（如百炼 / ModelStudio、DeepSeek 或任意兼容网关）与 API Key，不装全局 `qwen` 命令即可完整使用所有对话、工具与 MCP 能力。
- **使用 Qwen 官方网页 OAuth 登录，或在独立终端敲 `qwen` 命令（需要全局安装 CLI）**：SDK 内置的 CLI 位于插件私有依赖目录中，不会自动注册到操作系统的全局 `PATH`。如果你希望在终端运行 `qwen` 完成浏览器免密 OAuth 登录，或平时也在独立终端里直接使用命令行，请按 [Qwen Code 官方文档](https://qwenlm.github.io/qwen-code-docs/zh/users/overview) 执行 `npm install -g @qwen-code/qwen-code@latest`。两边会自动共享 `~/.qwen/settings.json` 与登录态。

### 在哪里切换模型或修改 API Key？

有三种等价方式，均读写同一份用户级 `~/.qwen/settings.json`：

1. **对话内快速切换**：使用输入框下方的模型选择器切换当前会话模型，或在输入框运行 **`/model`** 弹出全局默认模型底部单选面板（亦支持 `/model <id>` 与 `/model --global <id>`）
2. **可视化完整配置**：打开 **`设置 → 模型与运行时`**，连接/编辑供应商、录入密码态 API Key 或增删模型条目（注释与格式无损保留）
3. **终端或直接编辑文件**：在终端 Qwen Code CLI 中切换或直接编辑 `~/.qwen/settings.json`

### 接入第三方 OpenAI 兼容网关或内网模型时报 `reasoning` / 未知参数错误？

部分第三方兼容网关不接受非标准的推理强度扩展字段：

1. 点击聊天输入框左下角的思考深度菜单，将其切换为 **`Default`**（默认跟随 CLI 配置，不再主动注入扩展 `reasoning` 参数）
2. 若目标模型本身不支持思考模式，也可直接关闭左下角的 **独立思考开关**（插件会通过最低优先级系统默认覆写禁用推理，不会修改你的 `settings.json`）

## 启动、白屏与企业内网环境

### 右侧边栏找不到 QwenMate 图标？

通过顶部菜单 `视图 / View → 工具窗口 / Tool Windows → QwenMate` 打开；若菜单中也未出现，请前往 `设置 → 插件 → 已安装` 确认 **QwenMate** 已勾选启用并重启 IDE。

### 打开工具窗口后界面空白（白屏）或偶发残影怎么办？

`v1.2.0` 已全站清零模态高斯模糊、加装 JCEF OSR 浮层重绘守卫（`useOsrPortalRepaintGuard`）并针对 OSR 模式配备受控首帧恢复策略。若在极端显卡驱动或内网高负载下遇到白屏，请按序处理：

1. **一键热重建（无需重启 IDE）**：点击工具窗口原生标题栏右上角的 **刷新图标**（或 `⋮` 菜单中的 **「重新启动界面」**），即可当场重建 Webview
2. **等待自动恢复面板**：冷启动期间若首帧超时（非 OSR 自动阶梯重试，OSR 模式 `25s` 单次受控重载），面板会自动切换到原生诊断恢复页，点击按钮即可重建
3. **排查特殊 JCEF 环境**：
   - **Android Studio**：需先在 `Settings → Plugins → Marketplace` 安装官方 **`Web Browser (JCEF)`** 插件并重启，仅切换 Boot Runtime 不会安装该平台模块
   - **IntelliJ IDEA 2025.2+ JCEF 进程外模式已知缺陷（`JBR-9234`）**：若提示编辑器 JCEF 模块异常，按面板按钮一键写入或在 `帮助 → 编辑自定义 VM 选项` 中添加 `-Dide.browser.jcef.out-of-process.enabled=false`，然后**完全退出并重启 IDE**
4. **日志取证反馈**：若重启后仍复现，请通过 `帮助 → 在资源管理器中显示日志` 打开日志目录，提取 `idea.log` 中包含 `WebviewWatchdog` 或 `BridgeDirectoryResolver` 的片段（连同同目录下的 `jcef_chromium_*.log`）提交到 GitHub Issues

### 企业内网杀毒软件锁文件导致 `Preparing AI Bridge...` 卡住？

`v1.2.0` 已内置企业内网冷启动韧性保护：当默认插件目录被终端安全软件（杀软/EDR）扫描锁定时，会自动退避重试并回退解压至用户目录下的 `~/.qwenmate/runtime/`，同时将冷启动宽限提升至 `20s / 30s`。若仍报错，请确认当前 Windows 用户对 `~/.qwenmate/` 目录拥有读写与执行 `node.exe` 的权限。

### 完全无外网的内网机器如何完整部署？

1. 在外网机器下载插件 `qwen-mate-<version>.zip`，拷贝到内网后通过 `设置 → 插件 → ⚙️ → 从磁盘安装插件…` 安装
2. 拷贝 Qwen Code SDK 离线依赖包至内网，运行随包 `install-offline.bat`（Windows）或 `install-offline.sh`（macOS / Linux）解压部署至 `~/.qwenmate/dependencies/qwen-sdk/`
3. 在 **`设置 → 模型与运行时`** 中新建自定义供应商，填入公司内网大模型服务的 Base URL、API Key 与模型 ID 即可离线使用

## Node.js 与 SDK 依赖报错

### 对话启动时报 `spawn EBUSY` 子进程错误？

这是 **Node.js 24** 在 Windows 平台上的常见上游兼容性问题（或 SDK 二进制文件被占用/未装全）：

1. 将本机 Node.js 切换为 **`Node.js 22 LTS`**（在 `设置 → 模型与运行时` 顶部确认插件识别到了切换后的 `node` 路径，必要时重启 IDE）
2. 若仍复现，在 `设置 → 模型与运行时` 展开运行时状态栏重新安装一次最新 SDK

### 在线安装 SDK 提示「缺少 native 二进制文件」？

这是淘宝 npm 镜像源（`npmmirror`）同步新版本平台二进制包存在延迟导致的已知现象，并非插件故障：

- **方案一（推荐）**：临时将 npm 源切换为官方源（`https://registry.npmjs.org`），在 `设置 → 模型与运行时` 重装 SDK 后再切回镜像源
- **方案二**：在 SDK 版本下拉框中回退到上一个已同步完整的版本并重启 IDE

## 日常使用体验

### 为什么升级前历史会话里曾出现过 `Generate a concise title...` 的记录？

早期版本在生成标题或单次辅助请求时复用了默认录制开关。从 **`v1.2.0` 起**：

1. 会话短标题与幽灵后续建议已全面迁移至**进程内 HTTP 静默直连客户端**（`side-chat-client.js`），不拉起录制会话、不落盘任何额外文件
2. Commit AI 与提示词增强等单次调用已全局强制注入 `--no-chat-recording`
3. 历史会话列表与用量看板已内置 `QwenInternalSessionFilter`，**自动静默隐藏之前遗留的内部单次标题/建议脏会话**，无需手动逐条删除

### macOS（尤其 Retina 高分屏）滚动面板感觉掉帧？

可在 IDE 菜单 `帮助 / Help → 编辑自定义 VM 选项 / Edit Custom VM Options` 中添加以下参数禁用 JCEF GPU 合成并重启 IDE：

```text
-Dide.browser.jcef.gpu.disable=true
```

### 不想每次修改文件都弹审批确认框怎么办？

可在输入框左下角将权限模式从默认的「请求授权」切换为 **「自动接受编辑（Auto-Edit）」**（文件编辑自动放行并通过原生 Diff 审阅，而 Shell 命令仍保持弹窗确认），或在单次审批弹窗中勾选**对本会话记住该选择**。

### 恢复很早之前的历史会话提示「会话恢复失败」？

你可以正常浏览和导出本地历史消息全文，但如果服务端上下文或底层检查点已过期，继续续聊的请求可能被拒绝。此时复制关键结论开启一个新会话即可。

## 提交反馈

如遇本文未覆盖的问题，欢迎前往 [GitHub Issues](https://github.com/LiangshouX/qwen-mate/issues) 提交反馈，附上 **IDE 名称与版本号、操作系统、Node.js 版本、复现步骤与错误日志** 有助于快速定位。
