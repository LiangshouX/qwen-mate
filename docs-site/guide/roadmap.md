# 迭代计划与技术说明

## 当前正式版基线：`v1.2.0`

QwenMate 当前最新正式版为 **`1.2.0`**（2026-12-26），通过 [GitHub Releases](https://github.com/LiangshouX/qwen-mate/releases) 与 [JetBrains Marketplace（ID `34842`）](https://plugins.jetbrains.com/plugin/34842) 同步分发同一份构建产物。

已落地的核心能力版图：

- **Precision Studio 对话工作台**：深浅双槽 WCAG 2.1 自适应色板、JAR 离线 Base64 内联 Geist Sans / Geist Mono 可变字体、四态限高内滚过程舱、常驻「任务 | 子代理 | 编辑」三栏底舱、空输入框 `Tab` 幽灵后续建议、首帧并行静默短标题
- **推理与上下文控制**：`Default` + 5 档（`Low` – `Max`）思考深度、独立思考开关、本地 `/model` 底部单选弹窗与 CLI 对齐的斜杠命令表、`Ctrl+Q` 无打断消息队列、`@ / # / !` 引用与异步图片缩略图附件
- **IDE 全场景集成**：编辑器选区（`Ctrl+Alt+K`）、快速修复（`Ctrl+Shift+Q`）、2023.3 – 2026.3 新旧终端与控制台选区反射兼容、Run/Debug 输出监听、五档权限模式与原生 Diff 审阅回滚、多标签与分离浮动窗口
- **6 栏设置中心与生态**：通用、模型与运行时（运行时健康胶囊 + 供应商/模型全字段可视化配置 + JSONC 无损写回 `~/.qwen/settings.json`）、AI 功能（全局 `--no-chat-recording` 的 Commit AI 与提示词增强）、内置 MCP 市场与诊断、资源库（Agents | Skills & 自定义命令 | Prompts）、纯本地 366 天三维用量看板
- **工程韧性与跨代兼容**：纯 Java `HistoryLocalMetadataStore` 零 Node 子进程秒开历史、大历史 15 轮分页冷启动、全站零高斯模糊与 JCEF OSR 浮层重绘守卫、企业杀软文件锁退避与 `~/.qwenmate/runtime` 回退，以及 IntelliJ Platform `233.0 – 263.*` 全区间 **零弃用 / 零实验性 / 零 override-only API 字节码门禁**

完整版本演进记录请参阅仓库内的 [CHANGELOG.md](https://github.com/LiangshouX/qwen-mate/blob/main/CHANGELOG.md)（中文）与 [CHANGELOG.en.md](https://github.com/LiangshouX/qwen-mate/blob/main/CHANGELOG.en.md)（English）。

## 架构概览与本地数据边界

![QwenMate 架构与本地数据边界](/media/architecture.zh.svg)

QwenMate 采用清晰的本机分层架构，坚持 **「不改写上游引擎语义、不设云端中转服务」** 两项基本原则：

1. **JCEF Webview 交互层（React 19 + TypeScript）**：打包为精简的单文件内联资源，经 `JBCefJSQuery` 与宿主通信；负责四态过程舱状态机、双层 Keep-Alive 六栏设置与 OSR 重绘守卫
2. **JetBrains IDE 宿主层（Java 17）**：负责编辑器/新旧终端/Git4Idea 原生扩展、原生 `DiffManager` 对比回滚、`HistoryLocalMetadataStore` 纯 Java 历史元数据合并与后台受管预热，以及非 OSR / OSR 分模式首帧看门狗
3. **Node.js 桥接与旁路层（`ai-bridge`）**：
   - **主对话持久化 SDK 通道**：Java 与常驻 `ai-bridge` 之间走 NDJSON + Marker 协议（配合文件 IPC 完成 `canUseTool` 权限审批），`ai-bridge` 动态加载 `@qwen-code/sdk` 并调用 `query()` 异步流（底层以双向 `stream-json` stdio 协议驱动内置的 Qwen Code CLI），而非标准的 `--acp` 跨厂商子集——这是完整保留思考流、6 档推理强度与实时上下文占比的关键；供应商/MCP 可视化读写与 366 天本地用量则直接基于 `~/.qwen` 本地文件聚合
   - **进程内静默旁路与单次禁录通道**：通过 `side-chat-client.js` 在进程内直连 `/chat/completions` 完成首帧并行短标题与空框幽灵后续建议；Commit AI 与提示词增强则通过 `askOneShot` 全局携带 `--no-chat-recording` 与独立 `oneshot-*` 系统默认覆写，确保辅助调用零历史污染

详细的模块职责与协议对照可参阅仓库内的 [技术设计文档](https://github.com/LiangshouX/qwen-mate/blob/main/docs/%E6%8A%80%E6%9C%AF%E8%AE%BE%E8%AE%A1%E6%96%87%E6%A1%A3.md) 与 [ACP 能力矩阵](https://github.com/LiangshouX/qwen-mate/blob/main/docs/ACP%E8%83%BD%E5%8A%9B%E7%9F%A9%E9%98%B5.md)。

## 后续演进方向：官方 Java SDK 直连评估

上游 `QwenLM/qwen-code` 仓库正在演进官方 Java SDK 模块。我们持续跟踪评估将 `Java ⇄ ai-bridge (Node) ⇄ SDK` 进一步收敛为 `Java ⇄ 官方 Java SDK ⇄ Qwen CLI 子进程` 的可行性：

### 上游模块现状评估

- **`acp-sdk`（Java 8 通用 ACP 客户端）**：目前对 Qwen 专有扩展面（如流式思考片段、细粒度实时 Token 用量、环境变量注入、MCP 状态探测与模型切换）覆盖尚不完整，暂不满足主力工作台需求
- **`qwencode-sdk`（Java 11，处于 Alpha 演进期）**：
  - *Legacy stdio API*：消息族、五档权限模式与会话恢复和 `@qwen-code/sdk` 高度同构，是主要评估候选；当前待补齐图片多模态附件传输与 MCP 状态探测接口
  - *Daemon API（`qwen serve` REST + SSE）*：回调体系完整，但现阶段建连选模与动态权限切换仍在迭代中

### 演进守则

- **零体验退化前提**：只有在思考流、实时上下文占比、多模态贴图、本地斜杠命令、五档动态权限与 JSONC 无损配置能力 100% 对齐现有 `ai-bridge` 测试基线后，才会按切片推进替换
- **共享配置与独立引擎原则不变**：无论桥接层如何演进，底层仍由官方 Qwen Code 引擎执行，且与 `~/.qwen/settings.json` 及 `~/.qwen/projects/` 的双向兼容承诺保持不变

## 质量门禁与发布流水线

- **四重自动化构建门禁**：每次发版均通过 `ai-bridge` 协议与写入器单测、`webview` 组件单测与单文件构建、Java 单元测试与 Checkstyle，以及覆盖 `233.15619.7` 至 `263.9005.84`（2026.3.2 GA）的编译期字节码常量池零弃用校验
- **同源构建双渠道发布**：推送 `v*` 版本标签触发 GitHub Actions 一次构建产出签名一致的插件 ZIP，同步发布至 GitHub Releases 与 JetBrains Marketplace
- **文档站持续部署**：`main` 分支下的 `docs-site/` 更新后自动通过 VitePress 构建并执行 `smoke.mjs` 全站 12 页标题、导航结构、静态资源与内部链接完整性核验，随后自动部署至 GitHub Pages

## 开源致谢与免责声明

QwenMate 为独立开源社区项目，与阿里云（Alibaba Cloud）及 JetBrains 无隶属、官方合作或背书关系。项目早期基础框架源自 [CC GUI](https://github.com/zhukunpenglinyutong/jetbrains-cc-gui)（MIT），以 MIT 许可证开放全部源码。
