---
layout: home

hero:
  name: QwenMate
  text: 为 Qwen Code 打造的 JetBrains IDE 可视化工作台
  tagline: Precision Studio 双主题 · 四态限高过程舱 · 零 Node 子进程秒开历史 · 原生 Diff 审阅 · 与终端 CLI 完整共享 ~/.qwen 配置（v1.2.0）
  image:
    src: /logo.svg
    alt: QwenMate
  actions:
    - theme: brand
      text: 快速上手
      link: /guide/getting-started
    - theme: alt
      text: 安装指南
      link: /guide/installation
    - theme: alt
      text: 设置参考
      link: /guide/settings

features:
  - title: 四态限高过程舱与幽灵建议
    details: 思考、工具调用与子代理聚合在限高内滚视口，流式期稳态不跳变，完结平滑收拢为单行摘要；空输入框支持 Tab 一键采纳幽灵后续建议，新会话首帧并行静默生成短标题。
  - title: 6 档思考深度与消息队列
    details: 支持 Default（跟随 CLI 配置，不向第三方网关强注非标参数）及 Low 至 Max 共 6 档深度，配独立思考开关；AI 执行期间按 Ctrl+Q 自动排队，随时撤回重编。
  - title: IDE 原生上下文与 Diff 审阅
    details: Ctrl+Alt+K 选区直达、Ctrl+Shift+Q 快速修复、2023.3–2026.3 新旧终端选区与 Run/Debug 输出监听；五档权限门禁配合 IDE 原生 Diff 视图逐处对比与一键回滚。
  - title: 6 栏设置中心与 JSONC 无损同步
    details: 涵盖通用、模型与运行时、AI 功能、MCP、资源库（Agents | Skills & Commands | Prompts）与用量；供应商与 MCP 改动原子写回 ~/.qwen/settings.json，保留全部注释与格式。
  - title: 零 Node 子进程秒开历史与 366 天本地用量
    details: 纯 Java 本地元数据直读秒开历史列表，大历史首屏分页加载最新 15 轮；纯本地聚合全量 / 按项目 / 按会话三维度 Token 消耗、模型份额与 12 个月热力图。
  - title: JCEF OSR 零残影与内网韧性
    details: 内置离线 Geist 可变字体与深浅双槽 WCAG 2.1 自适应色板；全站零高斯模糊遮罩并配浮层卸载重绘守卫；支持离线 SDK 部署、杀软文件锁退避与零遥测直连。
---

<div class="qm-home-showcase">

## 本机 SDK 闭环工作流

<p class="qm-lead">QwenMate 不复刻封闭 Agent 内核，也不设任何云端中转服务器。所有规划、代码读写、命令执行与 MCP 工具调用均由本机官方 <code>@qwen-code/sdk</code>（内置 Qwen Code CLI）直连你配置的模型端点。</p>

<div class="qm-diagram-frame">

![QwenMate 四步本机 SDK 闭环工作流](/media/flow.zh.svg)

</div>

## 三层架构与本地数据边界

<p class="qm-lead">插件与终端 Qwen Code CLI 双向共享 <code>~/.qwen/settings.json</code> 与 <code>~/.qwen/projects/</code>；API Key 经密码框单向写入本机配置，永不回显、不落日志；Commit AI 与提示词增强全局启用 <code>--no-chat-recording</code>，保持历史会话干净。</p>

<div class="qm-diagram-frame">

![QwenMate 架构与本地数据边界](/media/architecture.zh.svg)

</div>

</div>
