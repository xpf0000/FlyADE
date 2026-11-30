# **多 AI Agent 协作式 IDE 系统设计方案**

## **一、产品定位**

我建议将这个项目定位为：

**Local-first Multi-Agent Development Workspace（本地优先的多 Agent 开发工作空间）**

它不是 Cursor、VS Code 一类以代码编辑器为核心的 IDE，也不是一个统一接入不同大模型的 AI 聊天客户端。

它的核心是管理、组织和调度已经存在的 AI Coding Agent，让 Codex、Claude Code、Kimi Code、OpenCode 等工具能够在同一个工作空间内独立工作、相互协作、共享项目认知，并且能够充分利用用户已有的订阅和额度。

传统 IDE 的核心是代码文件，而这个产品的核心应该是 **项目、任务、Agent、会话和记忆**。

| 对比项    | 传统 IDE      | 多 Agent 协作式 IDE |
| ------ | ----------- | --------------- |
| 核心操作对象 | 代码文件        | 项目与任务           |
| 主要执行者  | 开发人员        | 开发人员与多个 Agent   |
| AI 的角色 | 编程助手        | 任务执行者、审查者、协作者   |
| 工作模式   | 人工编写代码      | 人工决策与 Agent 执行  |
| 上下文管理  | 当前代码仓库      | 跨项目、跨仓库、跨会话     |
| 会话管理   | IDE 或插件自行维护 | Agent 原生会话      |
| 模型选择   | 单一模型或供应商    | 多 Agent 按需调度    |
| 知识积累   | 文档、代码注释     | 项目知识与长期记忆       |

整个产品可以围绕一句话展开：

> One workspace. Multiple agents. Shared context. Coordinated execution.

一个工作空间，多个 AI Agent，共享上下文，协同完成任务。

## **二、核心设计原则**

我认为你这个项目最重要的是坚持以下几个原则，否则很容易演变成一个开发和维护成本都非常高的 AI 客户端。

- **不重新实现 AI Agent。** 直接利用已有 Agent 的推理、代码修改、工具调用、模型管理、认证等能力。
- **不重新实现会话系统。** Agent 自己负责对话历史、上下文压缩、会话存储与恢复。
- **不绑定模型供应商。** 用户直接使用已经安装并登录的 Agent，尽量复用已有订阅。
- **不将终端输出作为唯一的自动化接口。** 终端负责展示与交互，结构化协议负责可靠的自动调度。
- **以任务而不是会话为协作主体。** 一个任务可以由多个 Agent、多个会话共同完成。
- **本地优先。** 项目、任务、记忆和调度系统运行在本地，是否调用云端模型由所使用的 Agent 决定。
- **人工始终拥有控制权。** 可以随时接管终端、调整任务、切换 Agent、暂停工作流。

这些原则实际上决定了系统的边界：**Agent 负责执行，IDE 负责组织。**

## **三、市场现状与差异化**

我看了一下目前同类型的产品，实际上这个方向已经形成了一个新的软件类别：**ADE（Agentic Development Environment）**。

| 项目                                                                               | 主要功能           | 值得参考的地方                |
| -------------------------------------------------------------------------------- | -------------- | ---------------------- |
| [Emdash](https://github.com/generalaction/emdash?utm_source=chatgpt.com)         | 多 Agent 并行开发   | Agent 接入、任务管理、Worktree |
| [Orca](https://orca.dev/?utm_source=chatgpt.com)                                 | Agent 开发工作空间   | 终端、代码审查、工作空间           |
| [Agent Deck](https://agent-deck.devopstoolkit.ai/?utm_source=chatgpt.com)        | Agent 管理与编排    | 会话管理、角色分配、调度           |
| [Paradev](https://github.com/ParadevAI/Paradev?utm_source=chatgpt.com)           | 多 Agent 并行执行   | Git 隔离、复用现有订阅          |
| [Agent Client Protocol](https://agentclientprotocol.com/?utm_source=chatgpt.com) | Agent 与客户端通信协议 | 统一 Agent 接入标准          |

其中 Emdash、Orca 和 Agent Deck 已经覆盖了不少你提出的功能，包括并行执行、任务调度、终端管理、Agent 角色分配等。

[image](https://www.google.com/s2/favicons?domain=https://emdash.com\&sz=32)

Emdash Docs+4



所以仅仅实现多个 Agent 的终端管理，并不足以形成明显的差异化。

我认为你的产品应该重点解决三个更深层次的问题：

**跨项目的统一认知**

Agent 不仅知道当前代码仓库，还知道整个业务系统的组成、各个项目的依赖关系，以及历史版本之间的关系。

**跨供应商的真正协作**

不只是同时打开几个终端，而是能够分派任务、交换结果、相互审查，并根据额度、成本和任务难度进行调度。

**独立于 Agent 的长期记忆**

今天使用 Codex，明天使用 Kimi，后天使用 Claude Code，之前积累的项目认知、决策和开发经验仍然存在。

这三个功能结合起来，才有可能成为一个真正具有长期价值的开发工作平台。

## **四、系统整体架构**

整个系统分成五个层次，每个层次都应该保持独立。

尤其是 Agent Adapter 层和 Agent Orchestrator 层，未来即使出现新的 AI Agent，也只需要新增适配器，而不需要修改项目管理、任务系统和记忆系统。

## **五、核心功能详细设计**

### **5.1 本地项目管理（Project Registry）**

这里的项目概念不能简单等同于文件夹或者 Git 仓库。

建议设计四个层级：

**Project Group — 项目组**

**Project — 逻辑项目**

**Repository — 仓库或本地目录**

**Workspace — 实际执行空间**

以 FlyEnv 为例，可以这样组织：

**FlyEnv Ecosystem**

项目组

**FlyEnv Desktop**

主程序

AI Memory Plugin

Plugin Marketplace

**FlyEnv Website**

官网

文档与多语言内容

**FlyEnv Backend**

许可证服务

插件市场服务

**FlyEnv Legacy**

历史版本代码

以上为逻辑组织示例，不代表 FlyEnv 实际仓库结构。

项目除了路径和说明外，还应包含以下信息：

| 字段                | 用途                  |
| ----------------- | ------------------- |
| Name / Aliases    | 项目名称、别名，方便 Agent 识别 |
| Description       | 项目定位与功能说明           |
| Local Paths       | 一个或多个本地目录           |
| Project Relations | 依赖、调用、替代、历史版本关系     |
| Tech Stack        | 技术栈                 |
| Instructions      | 项目开发规范和注意事项         |
| Commands          | 构建、测试、启动命令          |
| Environment       | 本地服务、端口、访问域名        |
| Agent Preferences | 默认 Agent、模型和执行策略    |
| Memory Namespace  | 项目记忆命名空间            |
| Access Policy     | 哪些 Agent 可以访问该项目    |

#### **项目关系比项目列表更重要**

例如用户告诉 Agent：

> 修改许可证激活逻辑，同时更新官网上的说明，并保证旧版本兼容。

Agent 应该能够通过项目关系找到桌面端、后端和官网仓库，而不是要求用户重新介绍三个项目的目录及其用途。

这个项目关系可以通过内置 MCP Server 提供给所有已授权的 Agent。

不建议每次启动 Agent 时都把所有项目的完整信息塞入 Prompt。更合理的方式是注入精简项目索引，并让 Agent 按需查询项目详情。这样既减少 Token 消耗，也避免不同客户项目之间的敏感信息泄露。

### **5.2 本地会话管理（Session Manager）**

非常赞同你不自行实现会话存储和重放的思路。

目前主流 Agent 本身已经提供原生会话恢复能力。

| Agent       | 典型续接方式                         |
| ----------- | ------------------------------ |
| Codex       | `codex resume <session-id>`    |
| Claude Code | `claude --resume <session-id>` |
| Kimi Code   | `kimi -r <session-id>`         |
| OpenCode    | 按 Session ID 恢复原生会话            |
| 自定义 Agent   | 用户配置启动和续接命令                    |

Codex、Kimi 和 OpenCode 还提供了不同程度的结构化会话接口。

[image](https://www.google.com/s2/favicons?domain=https://learn.chatgpt.com\&sz=32)

ChatGPT Learn+4



应用只需要维护会话索引，不需要保存完整对话。

```
interface AgentSession {
  id: string
  agentId: string
  agentProfileId: string
  nativeSessionId: string | null

  projectId: string
  taskId?: string
  workspaceId?: string
  workingDirectory: string

  title: string
  status: SessionStatus
  createdAt: number
  updatedAt: number
}
```

会话管理分为两个不同概念：

| 操作         | 实现方式                  |
| ---------- | --------------------- |
| 切换正在运行的会话  | 重新绑定已有 PTY 进程         |
| 恢复已经退出的会话  | 调用 Agent 原生 resume 命令 |
| 导入外部会话     | 通过 Agent 适配器发现原生历史会话  |
| 关闭终端面板     | 默认不结束后台进程             |
| 结束会话       | 正常退出 Agent 进程         |
| 切换其他 Agent | 创建新会话，并传递任务交接信息       |
| 删除会话       | 默认仅移除 IDE 索引，不删除原生历史  |

**有一个比较关键的技术问题：如何可靠获取当前 Agent 的 Session ID？**

应该优先使用官方协议、Hooks、结构化输出和会话查询接口；其次才是读取 Agent 本地会话元数据。不要把解析终端文本作为主要方案。

如果某个 Agent 无法可靠获取 Session ID，可以让用户手动关联，并在界面标明恢复能力受限。不能使用 `--last` 去猜测用户想恢复的会话，因为同一个项目可能同时运行着多个 Agent 实例。

此外，跨 Agent 切换和原生会话恢复必须严格区分：Codex 的会话不能直接作为 Kimi 的原生会话继续运行。

### **5.3 内置终端（Terminal Engine）**

建议把终端作为整个应用的基础设施，而不是 Agent 模块里面的一个组件。

终端需要支持普通 Shell、Agent CLI、项目构建命令、测试命令和日志查看。

推荐架构如下：

建议终端支持分屏、标签页、后台运行、动态 Resize、复制粘贴、图片粘贴（取决于 Agent 支持情况）、搜索、状态通知、快捷键和资源占用监控。

这里还有一个非常值得做的设计：**Terminal Daemon 与桌面窗口分离。**

应用窗口关闭或崩溃后，正在执行任务的 Agent 进程可以继续运行。重新打开窗口时，可以重新连接原有终端。

第一版可以先使用独立子进程实现终端管理，后续演进成生命周期独立的 Daemon。

允许保留有大小限制的终端滚动缓冲区，用于恢复显示，但它只是终端运行缓存，不属于自行实现 AI 对话历史。

## **六、多 AI Agent 协作系统（核心功能）**

这是整个项目中技术难度最高、同时也最有价值的部分。

我不建议直接采用 LangChain、CrewAI、AutoGen 一类框架作为核心。因为这些框架更多是为了构建新的 Agent，而你的需求是组织已经具备完整能力的 Agent。

建议自行实现一套轻量级的 **Agent Orchestration Engine**。

### **6.1 Agent 适配器**

所有 Agent 都通过统一的 Adapter 接入系统。

```
interface AgentAdapter {
  id: string
  name: string

  detect(): Promise<AgentInstallation>
  getCapabilities(): Promise<AgentCapabilities>

  createSession(options: SessionOptions): Promise<AgentSession>
  resumeSession(session: AgentSession): Promise<void>
  listSessions(): Promise<AgentSession[]>

  sendPrompt(sessionId: string, prompt: string): Promise<void>
  interrupt(sessionId: string): Promise<void>
  terminate(sessionId: string): Promise<void>

  getUsage?(): Promise<AgentUsage>
  subscribe(listener: AgentEventListener): Unsubscribe
}
```

不同 Agent 不一定支持所有能力，因此需要能力声明机制。

例如：

```
interface AgentCapabilities {
  interactiveTerminal: boolean
  sessionResume: boolean
  sessionDiscovery: boolean
  structuredEvents: boolean
  programmaticPrompt: boolean
  permissionRequests: boolean
  usageTracking: boolean
  rateLimitDetection: boolean
  mcpSupport: boolean
}
```

未来甚至可以让用户通过 JSON 配置接入新的 CLI Agent，复杂的 Agent 再通过专门的 TypeScript Adapter 接入。

### **6.2 双执行模式：Terminal + Protocol**

这是我认为需要在开发初期就确定下来的架构。

**不能完全依赖 PTY 控制 AI Agent。**

例如，通过向终端写入 Prompt 再模拟回车的方式，可以做到自动发送消息，但很难可靠判断以下情况：

Agent 是否已经完成任务、是否还在思考、是否等待用户确认、是否已经达到额度限制、是否正在输入框里面编辑内容，以及是否真的通过了测试。

所以建议同时支持两种运行模式。

**Terminal Mode**

Agent 原生交互终端。

原生 TUI

用户直接操作

原生斜杠命令

最高 CLI 兼容性

适合人工主导任务

**Managed Mode**

结构化协议驱动 Agent。

结构化执行事件

程序化任务分派

可靠状态管理

自动化权限处理流程

适合多 Agent 协作

目前各 Agent 已经具备一定的集成基础：

| Agent       | 推荐结构化接入方式                           |
| ----------- | ----------------------------------- |
| Codex       | App Server / SDK / `exec --json`    |
| Claude Code | CLI Stream JSON / Agent SDK / Hooks |
| Kimi Code   | ACP / Wire                          |
| OpenCode    | ACP / API                           |
| 其他 CLI      | PTY / 自定义 Adapter                   |

OpenAI 已经将 Codex CLI、SDK 和 App Server 作为可集成的开放组件。Kimi Code 和 OpenCode 也明确支持 ACP。

[image](https://www.google.com/s2/favicons?domain=https://developers.openai.com\&sz=32)

OpenAI Developers+4



ACP（Agent Client Protocol）值得重点研究。它解决的是 Agent 和 IDE 之间的通信问题，而 MCP 解决的是 Agent 与外部工具、资源之间的通信问题。两者并不冲突。

需要注意，Managed Mode 不一定能直接显示 Agent 原生 TUI。可以使用结构化事件生成执行日志面板；如果用户希望切换到原生终端，应先结束或释放当前会话的控制权，再通过 Agent 支持的恢复方式接管。同一原生会话不能默认由两个运行实例同时写入。

### **6.3 Agent Profile**

一个 Agent 和一个 Agent Profile 应该是两个不同的概念。

例如 Codex 是一种 Agent，但用户可能具有不同的账户、模型配置和执行策略。

**Codex**

已安装

**Codex · Default**

默认订阅配置 · 日常开发

可用

**Codex · Review**

高推理配置 · 代码审查

可用

**Codex · API**

API 计费配置

未启用

**Kimi Code**

已安装

**Kimi · Default**

批量开发与测试任务

可用

Agent Profile 配置示例，实际账户隔离能力取决于各 Agent 支持的配置方式。

Profile 主要负责可执行文件路径、环境变量、配置目录、模型设置、认证状态、成本策略、最大并发数、任务角色偏好、权限策略以及备用 Agent。

这样调度系统选择的是一个具体 Profile，而不是笼统地选择 Codex 或 Kimi。

### **6.4 任务管理（Task Engine）**

任务应该成为整个协作系统的核心实体。

一个 Task 可以包含多个 SubTask，一个 SubTask 可以经历多次执行尝试，每次尝试又可以关联不同的 Agent Session。

```
Task
 ├── SubTask A
 │    └── Attempt 1 → Codex Session
 ├── SubTask B
 │    ├── Attempt 1 → Kimi Session
 │    └── Attempt 2 → Claude Session
 └── SubTask C
      └── Attempt 1 → Codex Session
```

为什么必须这样设计？

因为 Agent 会出现额度耗尽、执行失败、任务理解错误、上下文过长、进程崩溃等情况。

**任务必须独立于 Agent 会话存在。**

会话可以终止，可以更换，任务本身及其执行成果不能丢失。

任务状态建议设计为：

### **6.5 Agent 协作模式**

第一阶段建议支持五种协作模式，逐步实现。

**模式一：独立执行（Independent）**

不同 Agent 分别执行不同任务，相互独立。

**模式二：流水线（Pipeline）**

一个 Agent 完成后，将结果交给下一个 Agent。

**模式三：并行协作（Parallel）**

拆分任务，由多个 Agent 同时执行，完成后汇总。

**模式四：额度切换（Fallback）**

Agent 达到额度限制后，由备用 Agent 接续剩余任务。

**模式五：多 Agent 审查（Cross Review）**

多个 Agent 独立审查相同成果，由主 Agent 或用户决定是否修正。

其中我最推荐优先实现的是独立执行、流水线和额度切换。这三种模式不需要复杂的自主决策就能带来明显的实际收益。

### **6.6 Agent 之间的通信**

建议内置一个 **Collaboration MCP Server**。

每个 Agent 都可以通过 MCP 访问工作空间的项目、任务和协作能力，而不是依赖外部程序模拟键盘操作。

| MCP Tool             | 功能            |
| -------------------- | ------------- |
| `project_list`       | 获取可见项目索引      |
| `project_get`        | 获取项目详情        |
| `project_relations`  | 查询相关项目        |
| `agent_list`         | 查询可用 Agent    |
| `task_create`        | 创建子任务         |
| `task_delegate`      | 申请分派任务        |
| `task_get`           | 获取任务状态        |
| `task_update`        | 更新任务进度        |
| `task_result`        | 提交任务结果        |
| `agent_send_message` | 发送协作消息        |
| `artifact_publish`   | 发布执行成果        |
| `handoff_create`     | 创建任务交接包       |
| `review_request`     | 请求其他 Agent 审查 |
| `memory_search`      | 检索共享记忆        |
| `memory_save`        | 保存长期记忆        |

例如 Codex 在执行过程中发现需要对一个复杂的前端页面进行修改，它可以申请将这个子任务交给另一个 Agent。

真正的任务启动、权限验证、额度判断、并发控制和执行隔离，由 IDE 的 Orchestrator 负责，而不是让 Agent 自己无限制地启动进程。

Agent 的协作权限也应该与身份绑定，不能由模型自行填写一个任意 Agent ID 来冒充其他执行者。

### **6.7 任务交接包（Task Handoff）**

这可能是整个多 Agent 协作中最重要的数据结构。

不同 Agent 无法共享完整的原生会话，但可以共享任务执行状态。

例如 Codex 额度已经用完，此时 Kimi 不需要重新分析整个项目，而是读取这样一份交接信息：

```
task_id: task-1024

objective:
  修复 Windows 下的服务启动失败问题

workspace:
  repository: FlyEnv
  branch: task/windows-service-fix
  base_commit: abc123

completed:
  - 已定位服务启动失败的原因
  - 已修改帮助程序启动逻辑
  - macOS 测试已经通过

remaining:
  - 补充 Windows 异常处理
  - 验证启动超时场景
  - 更新测试用例

changed_files:
  - src/main/helper.ts
  - src/main/service.ts

constraints:
  - 保持已有接口兼容
  - 不修改现有配置文件格式

verification:
  - npm run test

status: partially_completed
```

交接包不能只依赖原 Agent 在额度耗尽前主动生成，因为额度限制可能突然发生。

因此执行过程中应该持续保存任务检查点、Agent 主动提交的进度、Git Diff、测试结果和成果文件。额度耗尽时，由系统结合已有信息生成可验证的交接包。

这里保存的是**任务执行记录**，而不是完整的 AI 会话历史。

## **七、费率与额度管理**

我认为这个功能应当做成真正的任务路由系统，而不仅仅是在设置页面显示 Token 用量。

### **7.1 Agent 能力与成本模型**

每个 Profile 维护以下属性：任务能力偏好、用户评价、历史成功率、平均耗时、额度状态、当前运行任务数、预计边际成本以及是否允许自动切换。

不建议将某个 Agent 永久定义成高级或者低级 Agent。模型能力、订阅额度、价格都在变化，而且不同 Agent 在不同项目中的表现也不同。

初期可以由用户手动配置偏好，后期通过实际任务结果逐步形成自己的评价体系。

### **7.2 可配置的调度策略**

下面是一个调度权重示例，可以调整查看不同策略下的路由倾向。

## **Agent 调度策略模拟**

质量优先均衡成本优先

任务能力

40

成本优势

30

额度充足度

20

执行速度

10

**Agent B**\
优先调度

87.0

**Agent C**\


76.0

**Agent A**\


65.0

以上是虚拟 Agent 的模拟数据，并非真实产品能力或费率测试。实际调度前还需要排除不可用、无权限或达到并发上限的 Profile。

### **7.3 额度限制后的自动切换**

系统应当能够区分额度耗尽、API 限流、认证失效、网络故障、余额不足和模型服务异常。

不同原因对应不同的处理策略。例如临时限流可以延迟重试，额度耗尽则根据用户授权执行 Handoff，认证失效则提醒用户重新登录。

需要特别注意的是，并不是所有订阅制 Agent 都提供稳定的额度查询 API。因此额度信息应该具有来源、更新时间和可信状态，无法查询时显示未知，不能伪造一个精确的剩余额度百分比。

同样，多 Agent 协作不一定天然节省成本。上下文交接、重复分析和反复审查都会增加消耗。因此需要限制最大协作次数、任务预算、重试次数和审查轮次。

## **八、代码与工作空间隔离**

如果多个 Agent 同时修改相同项目，非常容易互相覆盖代码。

建议支持三种工作空间模式：

| 模式                  | 实现           | 适用场景            |
| ------------------- | ------------ | --------------- |
| Shared Workspace    | 原始本地目录       | 人工操作、单 Agent 开发 |
| Isolated Workspace  | Git Worktree | 多 Agent 并行修改    |
| Read-only Workspace | 受限执行环境       | 分析、审查、调研        |

Git Worktree 可以在不重新完整 Clone 仓库的情况下，为不同任务创建独立工作目录。

[image](https://www.google.com/s2/favicons?domain=https://git-scm.com\&sz=32)

git-worktree Documentation



不过我不建议强制所有任务使用 Worktree。真实开发环境中可能存在未提交的代码、本地数据库、环境配置文件、编译依赖、非 Git 项目等。

应该允许同一个任务使用多个仓库，并为每个仓库分别决定是否创建 Worktree。

另外，Git Worktree 只隔离代码工作目录，不是安全沙箱，也不能隔离端口、数据库、Redis 等外部服务。

这方面其实可以与 FlyEnv 形成很好的结合，例如根据任务创建独立端口、数据库、站点域名和启动组。但它更适合作为可选集成，不应该成为这个新产品的强制依赖。

## **九、AI 记忆系统**

对于这一部分，我建议直接复用 FlyEnv AI Memory 的设计理念，甚至可以考虑抽取其核心代码，形成一个独立的记忆服务。

不需要在两个项目中分别维护一套记忆系统。

### **9.1 记忆作用域**

记忆分类可以沿用之前 FlyEnv AI Memory 中的设计：

**偏好**

Preference

**事实**

Fact

**事件**

Event

**流程经验**

Experience

**项目状态**

Project State

**决策**

Decision

**观察**

Observation

**笔记**

Note

### **9.2 上下文构建器（Context Builder）**

记忆系统不应该只是一个提供 `search` 和 `save` 的数据库。

每次 Agent 开始新任务时，系统应该根据当前项目、任务目标、相关仓库、近期决策和历史经验，构建最小必要上下文。

```
Context Builder
 ├── Global Instructions
 ├── Project Registry Index
 ├── Project Instructions
 ├── Related Projects
 ├── Relevant Memories
 ├── Task Specification
 ├── Handoff Context
 └── Execution Constraints
```

不同 Agent 可以获取语义一致的基础上下文，但不必强制它们使用完全相同的系统 Prompt。

同时需要控制上下文的 Token 预算，避免长期记忆本身成为额外负担。

### **9.3 记忆冲突与数据安全**

多个 Agent 同时更新记忆时，需要保留来源、时间、版本、适用项目、可信状态和关联任务。

例如 Codex 认为某个项目使用 MySQL，Kimi 发现该项目已经迁移到 PostgreSQL。系统不应该简单地采取最后写入者覆盖旧数据的策略，而应该允许修正、废弃和关联历史记忆。

项目记忆不能默认晋升为全局记忆。跨项目共享需要明确的作用域控制，尤其是涉及不同客户、私有仓库和商业项目时。

### **9.4 记忆服务独立化**

我比较推荐最终形成这样的关系：

这样两个产品不仅可以复用技术，还能复用用户积累的记忆。当然，是否能够直接抽取现有实现，需要结合 FlyEnv AI Memory 的实际源码进一步评估。

## **十、桌面端 UI 设计**

我建议不要直接模仿 VS Code 的布局，而应该设计成一个 Agent 工作指挥中心。

### **主工作界面**

iframe

可交互的界面布局概念稿，可以切换终端、任务、Changes 和 Memory 等页面。数据均为演示数据。

建议整个产品包含以下主要页面：

| 页面        | 核心用途               |
| --------- | ------------------ |
| Dashboard | 全局项目、任务、Agent 运行状态 |
| Projects  | 项目管理与项目关系          |
| Workspace | 终端、会话、代码变更         |
| Tasks     | 任务列表、看板、任务依赖       |
| Agents    | 安装检测、Profile、额度、状态 |
| Workflows | 多 Agent 协作流程模板     |
| Memory    | 全局记忆、项目记忆          |
| Inbox     | 权限确认、任务完成、额度异常     |
| Settings  | 系统配置、MCP、执行策略      |

其中 Inbox 很值得做。多个 Agent 同时运行时，用户最需要知道的不是每个 Agent 正在输出什么，而是**哪些 Agent 当前需要自己处理**。

例如等待权限授权、需要确认技术方案、任务已经完成、代码合并冲突或额度耗尽。统一集中到一个通知中心，比频繁切换多个终端有效得多。

## **十一、技术选型**

### **11.1 桌面框架**

结合你已有的 FlyEnv 开发经验，我仍然更倾向于使用 Electron + Vue 3 + TypeScript。

| 对比维度         | Electron | Tauri 2        | Qt / C++ |
| ------------ | -------- | -------------- | -------- |
| 内置终端生态       | 成熟       | 需要 Rust PTY 集成 | 需要更多适配   |
| 跨平台开发        | 成熟       | 较成熟            | 成熟       |
| Agent SDK 集成 | 方便       | 可能需要桥接         | 成本较高     |
| 安装包体积        | 较大       | 小              | 视实现而定    |
| 基础资源占用       | 较高       | 通常较低           | 通常较低     |
| 开发效率         | 高        | 中高             | 中低       |
| FlyEnv 技术复用  | 高        | 中              | 低        |
| 推荐程度         | 首选       | 备选             | 暂不考虑     |

这个产品主要的资源消耗可能来自多个 Agent 进程、项目构建和测试，而不仅仅是 GUI。因此第一阶段更重要的是开发效率、稳定性和兼容性。

Microsoft 的 node-pty 仓库本身就提供了 Electron + xterm.js 的终端集成示例。

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub



### **11.2 推荐技术栈**

| 模块            | 技术选型                           |
| ------------- | ------------------------------ |
| 桌面框架          | Electron                       |
| 前端            | Vue 3 + TypeScript             |
| 构建            | Vite / electron-vite           |
| 状态管理          | Pinia                          |
| UI            | Tailwind CSS + Reka UI         |
| 终端显示          | xterm.js                       |
| PTY           | node-pty                       |
| Agent Runtime | 独立 Node.js 进程                  |
| 进程通信          | IPC / Named Pipe / Unix Socket |
| Agent 协议      | ACP / Agent SDK / JSON-RPC     |
| MCP           | MCP TypeScript SDK             |
| Git           | Git CLI                        |
| Diff 查看       | Monaco Diff Editor             |
| 工作流图          | Vue Flow                       |
| 任务调度          | 自行实现轻量 DAG 调度器                 |
| 数据校验          | Zod                            |
| 本地元数据         | Classic Level 等嵌入式 KV 存储       |
| 长期记忆          | PostgreSQL + 可选 Qdrant         |
| 自动化测试         | Vitest + Playwright            |

考虑到你之前对于 SQLite 数据可靠性和多 Agent 并发访问的顾虑，我倾向于将普通桌面应用元数据与长期记忆数据库分开。

项目、任务、会话索引等元数据由本地 Daemon 统一写入嵌入式存储，使用原子批次、定期备份、数据迁移及故障恢复机制。不要让多个 Agent 直接操作底层数据库文件。

长期记忆则复用 FlyEnv AI Memory 所使用的服务架构。

这样既不需要让所有用户为了启动桌面应用先安装 PostgreSQL，也不会限制高级记忆系统的扩展。

### **11.3 进程架构**

这样 Electron 本身只负责桌面 GUI。真正的核心能力由独立 Daemon 提供。

未来如果需要添加 CLI、Web UI、远程工作空间或者移动端监控，也可以连接到同一个 Daemon，而不用重新实现后端。

安全上需要默认开启 Electron 的 Context Isolation 和 Sandbox，不向 Renderer 暴露任意命令执行接口。

[image](https://www.google.com/s2/favicons?domain=https://www.electronjs.org\&sz=32)

Electron



Agent 使用的是本机用户权限，因此还需要工作目录授权、环境变量过滤、敏感信息保护、本地 Socket 身份验证、危险操作确认以及明确的沙箱策略。

## **十二、项目代码结构**

建议从一开始就使用 Monorepo，避免所有逻辑都耦合到 Electron 主进程中。

```
agent-workspace/
├── apps/
│   ├── desktop/
│   ├── daemon/
│   └── cli/
│
├── packages/
│   ├── core/
│   ├── shared-types/
│   ├── event-bus/
│   ├── storage/
│   │
│   ├── project-manager/
│   ├── session-manager/
│   ├── terminal-engine/
│   ├── workspace-manager/
│   ├── git-manager/
│   │
│   ├── agent-core/
│   ├── agent-codex/
│   ├── agent-claude/
│   ├── agent-kimi/
│   ├── agent-opencode/
│   ├── agent-custom/
│   │
│   ├── task-engine/
│   ├── orchestrator/
│   ├── scheduler/
│   ├── handoff/
│   ├── usage-manager/
│   │
│   ├── context-builder/
│   ├── memory-client/
│   ├── collaboration-mcp/
│   │
│   └── ui/
│
├── workflows/
│   ├── implement-and-review.yaml
│   ├── parallel-development.yaml
│   └── quota-fallback.yaml
│
├── docs/
└── tests/
```

这个是目标模块划分，不需要第一天就创建所有 Package。前期可以合并部分模块，随着功能成熟再拆分。

## **十三、实际使用场景**

假设你现在要开发 FlyEnv 的一个新功能，可以选择如下工作流：

### **Feature Development Workflow**

多 Agent 开发、验证与审查示例

1. **需求分析与方案设计**

   Codex · Architect

   读取项目结构、历史决策和现有代码，输出实施方案及验收标准。
2. **并行实现**

   **Kimi**

   前端功能开发独立 Worktree A

   **Codex**

   后端功能开发独立 Worktree B
3. **代码集成**

   Integration Workspace

   合并各个任务的代码成果，处理潜在冲突。
4. **测试与代码审查**

   Claude / Codex · Reviewer

   对完整变更进行测试和独立审查，必要时将问题返还给实现 Agent。
5. **用户验收**

   检查测试结果、代码变更、剩余风险，确认是否合并。
6. **记忆沉淀**

   保存项目决策、新增架构、开发经验和需要长期保留的信息。

以后用户甚至不需要手动指定 Agent，只需要选择一个 Workflow，例如标准功能开发、低成本开发、Bug 修复、代码审查、跨仓库开发或者文档维护。

Workflow 可以采用 YAML 定义，允许用户自行修改和分享。

```
name: Standard Feature Development

steps:
  - id: plan
    role: architect
    agent: auto
    output: implementation-plan.md

  - id: implement
    role: developer
    agent: auto
    depends_on: [plan]
    workspace: isolated

  - id: review
    role: reviewer
    agent: auto
    depends_on: [implement]
    independent_reviewer: true

  - id: verify
    type: command
    command: npm run test
    depends_on: [review]

  - id: approval
    type: human_approval
    depends_on: [verify]

policy:
  max_parallel_agents: 3
  max_retries: 2
  max_review_rounds: 2
  allow_quota_fallback: true
  require_merge_approval: true
```

这里的核心调度器完全可以是确定性的程序逻辑，不需要再单独调用一个大模型来决定每一步做什么。复杂任务才交给 Coordinator Agent 分解。

## **十四、开发路线与 MVP**

我建议不要一开始就开发一个全自动多 Agent 系统。

先让它成为一个自己每天都愿意使用的工具，再逐渐增强协作能力。

## **开发任务路线图**

0 / 28 已完成

Phase 0

**技术验证**

0/4

PTY 跨平台运行与进程恢复

Codex / Claude / Kimi Session ID 获取

结构化接口与原生会话兼容性

多个 Agent 同时运行稳定性

Phase 1

**Agent 工作空间**

0/6

本地项目组与项目管理

多 Agent 检测与 Profile

内置终端、标签页与分屏

原生历史会话索引与恢复

Agent 状态与通知中心

基础项目上下文 MCP

Phase 2

**协作与任务系统**

0/7

任务与子任务管理

Agent 统一事件协议

结构化执行与任务分派

任务交接包

Git Worktree 管理

流水线与代码审查

额度切换与异常恢复

Phase 3

**共享认知与记忆**

0/5

FlyEnv AI Memory 服务接入

全局与项目记忆作用域

Context Builder

项目关系查询

Agent 协作消息

Phase 4

**智能编排与扩展**

0/6

可配置 Workflow 系统

多 Agent 并行依赖调度

成本与额度路由

基于历史表现的 Agent 选择

自定义 Agent 适配器

远程工作空间

&#x20;复制 Markdown 开发任务清单

### **MVP 暂时不做的事情**

| 功能             | 暂缓原因              |
| -------------- | ----------------- |
| 完整代码编辑器        | VS Code 等产品已经非常成熟 |
| 自定义聊天 UI       | 容易重复 Agent 已有能力   |
| 自研大模型 API 聚合   | 偏离核心定位            |
| 完整会话存储与重放      | 交给 Agent 自身负责     |
| 云端账号与同步        | 增加后端维护成本          |
| 复杂的自主 Agent 团队 | 可靠性和费用控制尚未验证      |
| 插件市场           | 核心功能尚未稳定          |
| 强制容器化环境        | 破坏本地开发便捷性         |

第一版的验收标准不应该是接入了多少个 Agent，而应该是：

能够每天使用这个工具管理多个项目，随时恢复之前的 Agent 会话，同时运行多个 Agent，并且不再反复解释项目背景。

第二版则应该做到：让一个 Agent 完成的任务能够可靠地交给另一个 Agent 继续执行，而不需要用户亲自整理上下文。

## **十五、与 FlyEnv 的关系**

我建议做成独立产品，而不是 FlyEnv 的一个大型插件。

## **FlyEnv**

**开发环境管理平台**

运行时管理

数据库与中间件

本地站点与 HTTPS

服务启动组

开发基础设施

## **Multi-Agent IDE**

**开发任务管理平台**

项目与任务管理

Agent 会话管理

多 Agent 协作

上下文与知识管理

开发工作流调度

**共享基础能力**

AI Memory · MCP · 项目环境信息 · 本地服务管理

FlyEnv 解决的是项目如何在本地运行起来的问题。

这个新产品解决的是项目如何在多个 AI Agent 的协作下持续开发的问题。

两者可以通过 MCP 和独立服务连接起来，同时保持各自产品的独立性。

## **十六、总结**

如果把整个产品的价值按照重要程度排列，我会这样排序：

# **01**

**Project Context**

让所有 Agent 都了解你的项目体系。

# **02**

**Session & Terminal**

让所有 Agent 都在同一个工作空间内运行。

# **03**

**Task Orchestration**

让不同 Agent 能够共同完成同一个任务。

# **04**

**Shared Memory**

让开发经验不再依附于某个 Agent。

# **05**

**Cost Optimization**

让已有订阅、额度和模型能力得到合理利用。

目前这个方案属于产品架构和技术预研设计，我查阅了主流 Agent 的公开集成接口，但尚未实际测试各 Agent 在 Windows、macOS、Linux 上的会话恢复、认证复用和协议兼容性，也没有针对 FlyEnv 现有记忆插件进行源码级复用评估。这些应该作为 Phase 0 的重点验证内容。

我认为这个项目最有价值的地方，是将开发工作从以单个 AI Agent 为中心，转换为以开发者自己的项目、任务和长期知识为中心。

AI Agent 会不断更新，模型会不断变化，价格和额度也会不断变化。

但用户的项目、业务知识、开发经验、任务流程和历史决策，应该始终掌握在用户自己手中。

**Agent is replaceable. Your workspace is not.**

这也可以作为整个产品的核心设计理念。