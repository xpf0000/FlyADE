# FlyADE 官方演示数据与产品截图制作任务

## 一、任务目标

为 FlyADE 准备一套完整、真实、精致、可重复使用的英文演示数据，并使用这些数据运行 FlyADE，截取一批高质量的真实产品界面截图。

这些截图将主要用于：

- FlyADE 官方网站视觉设计
- GitHub README
- 产品功能介绍
- 社交媒体宣传
- 产品演示视频
- 后续版本更新宣传

本次任务不需要制作官网，也不需要设计宣传海报。只需要提供足够丰富、高质量、具有一致性的真实产品视觉素材。

请先阅读 FlyADE 当前项目源码，了解实际功能、界面布局、数据存储结构、运行方式、主题系统及各模块之间的关系，再制定并执行演示数据和截图方案。

## 二、核心原则

### 1. 必须使用真实产品界面

- 所有截图均来自实际运行的 FlyADE。
- 不要使用 HTML 仿制 FlyADE 界面。
- 不要自行设计一个不存在的产品界面。
- 不要为了截图而修改正式产品的 UI 样式、布局或交互逻辑。
- 不要展示尚未实现的功能。
- 演示数据可以构造，但界面和功能必须是真实的。

如果某项功能在当前版本中尚未实现，或者无法使用演示数据正常展示，请记录原因，不要伪造界面。

### 2. 完全隔离真实用户数据

当前本地 FlyADE 中包含大量真实项目、中文内容、Agent 会话及其他个人数据。

必须建立独立的 Demo 环境。

- 不得覆盖、修改、清除真实用户数据。
- 不得修改真实 Agent 会话记录。
- 不得使用真实项目目录。
- 不得暴露 API Key、Token、账号、邮箱、本地用户名等敏感信息。
- 不得在真实代码仓库中创建演示分支或 Worktree。
- 不得未经授权调用付费 AI Agent 执行大量任务。
- 尽可能使用独立的数据目录、配置目录、会话目录及临时项目目录。

优先利用现有的开发环境配置、数据目录覆盖机制、测试设施或调试能力。

如有必要，可以增加仅用于开发和截图的 Demo Mode 或演示数据初始化脚本，但不得影响正式版本的正常运行。

### 3. 所有展示内容使用自然的英文

包括但不限于：

- 项目名称
- 项目描述
- 项目分组
- Agent 会话标题
- 用户 Prompt
- Agent 回复
- 终端输出
- 文件名称
- Markdown 文档
- 源代码注释
- Git Commit
- Git 分支
- AI Memory 内容
- Attention 提醒
- 任务描述
- 错误提示
- 系统路径及用户名

FlyADE 的界面语言统一设置为 English。

英文内容必须自然、专业、符合真实开发场景，避免生硬翻译和无意义的占位文本。

## 三、统一的演示项目背景

所有截图围绕同一个虚构的软件开发项目展开，保持数据和任务之间的关联性。

推荐使用以下项目：

**Atlas — A modern project management platform**

Atlas 是一个包含 Web 应用、后端 API、管理后台、移动端和共享组件库的项目管理平台。

### 项目结构

| Project | Technology | Description |
|---|---|---|
| Atlas Web | Next.js, TypeScript | Customer-facing web application |
| Atlas API | Node.js, PostgreSQL | Core backend services and REST API |
| Atlas Admin | Vue, TypeScript | Internal administration dashboard |
| Atlas Mobile | React Native | Mobile application |
| Atlas UI | TypeScript, Tailwind CSS | Shared design system and UI components |
| Atlas Docs | Markdown | Technical documentation and API references |

可以根据 FlyADE 当前支持的项目组织方式，调整具体的数据结构。

项目目录可以使用类似以下结构：

```text
~/Projects/atlas/
├── atlas-web/
├── atlas-api/
├── atlas-admin/
├── atlas-mobile/
├── atlas-ui/
└── atlas-docs/
```

以上路径为展示示例，实际创建时应使用安全、独立的 Demo 目录。

各项目需要包含一定数量的真实源代码文件、配置文件、Markdown 文档及合理的 Git 提交历史。

不需要完整实现一个可上线的 Atlas 系统，但文件和代码内容应足够真实，可以支持截图中的文件浏览、代码编辑、Git Diff、Worktree、文档预览等场景。

不要使用 Lorem Ipsum、Project A、Test Project、Hello World 等低质量演示内容。

## 四、准备真实的日常开发场景

模拟一个开发者同时处理多个 AI Coding Agent、多个关联项目和多个任务的正常工作日。

### Agent 会话示例

| Agent | Project | Session | Status |
|---|---|---|---|
| Claude Code | Atlas Web | Implement activity timeline | Running |
| Codex | Atlas API | Refactor authentication middleware | Needs approval |
| Kimi | Atlas Docs | Update API documentation | Completed |
| OpenCode | Atlas Admin | Fix dashboard filtering | Running |
| Claude Code | Atlas UI | Improve button accessibility | Waiting for input |
| Codex | Atlas Mobile | Investigate navigation issue | Completed |

以上 Agent 和状态仅作为演示方向，请以 FlyADE 实际支持的 Agent 及状态类型为准。

会话标题长度应适中，有明确的开发目标。

### 终端内容

终端中应该包含真实、有上下文关联的 AI Coding 工作过程，例如：

- 分析项目结构
- 阅读相关源代码
- 修改 API 接口
- 修改 TypeScript 类型
- 运行单元测试
- 查看 Git Diff
- 生成 Markdown 文档
- 请求用户确认
- 汇报任务完成情况

例如：

```text
› Refactor the authentication middleware to support
  refresh token rotation.

  I'll first inspect the current authentication flow
  and the related API routes.

  Read src/middleware/auth.ts
  Read src/services/token.ts
  Read tests/auth.test.ts

  Updated 3 files
  Added refresh token validation

  ✓ 24 tests passed

  Ready for review.
```

实际内容应尽量遵循各个 Agent 的原生终端输出风格，不要让所有 Agent 都使用完全相同的格式。

优先通过安全的本地 Fixture、已有测试机制、独立的演示会话数据或可控终端输出完成展示。

不要伪造真实 API 请求成功的结果，不要将演示会话混入真实 Agent 的会话记录。

## 五、截图清单

以下为期望的截图清单。

请首先检查当前 FlyADE 实际实现的功能，根据真实界面增加、调整或合并截图场景。

不要为了机械完成清单而生成低质量或重复的截图。

### A. 官网 Hero 主视觉素材

这是优先级最高的部分。

需要重点展示 FlyADE 作为 AI Coding Workspace 的完整产品形态。

| 文件名 | 展示内容 |
|---|---|
| hero-workspace-dark.png | 深色主题完整工作空间 |
| hero-workspace-light.png | 浅色主题完整工作空间 |
| hero-multi-agent-dark.png | 多个 AI Agent 同时工作的界面 |
| hero-multi-agent-light.png | 多 Agent 工作空间浅色版本 |
| hero-project-overview.png | Atlas 项目及关联项目整体界面 |
| hero-active-workspace.png | 包含真实任务输出和 Attention 状态的工作空间 |

Hero 截图应尽可能展示：

- 多个项目及关联关系
- 至少两个不同的 AI Coding Agent
- 正在执行的真实感任务
- 项目或会话导航
- Attention 状态
- 适量的文件和任务信息

注意视觉平衡，不要为了展示所有功能而强行打开全部面板。

### B. 项目与上下文管理

| 文件名 | 展示内容 |
|---|---|
| projects-overview.png | 多项目管理 |
| project-details.png | 项目详细信息 |
| project-description.png | 完整英文项目说明 |
| project-related-projects.png | 关联项目 |
| project-start-session.png | 基于项目上下文启动 Agent |
| project-context-preview.png | Agent 可使用的项目背景信息 |

项目说明需要体现一个真实的多项目开发场景，例如：

```text
Atlas Web is the customer-facing application for
the Atlas platform.

It consumes REST APIs provided by Atlas API and
uses shared UI components from Atlas UI.

When modifying API contracts, update the shared
TypeScript types and the corresponding API
documentation in Atlas Docs.

Authentication is handled through access tokens
and rotating refresh tokens.
```

### C. Agent 与终端工作空间

| 文件名 | 展示内容 |
|---|---|
| agents-overview.png | 多个 Agent 会话 |
| terminal-claude-code.png | Claude Code 终端 |
| terminal-codex.png | Codex 终端 |
| terminal-kimi.png | Kimi 终端 |
| terminal-split-view.png | 多终端分屏 |
| terminal-multiple-tabs.png | 多会话 Tab |
| terminal-active-task.png | Agent 正在执行任务 |
| terminal-completed-task.png | Agent 完成任务 |

应尽可能保留原生 CLI 的真实使用体验。

终端不能只有一两行空洞的输出。应该展示适量的代码、任务进度、文件修改、工具调用和执行结果。

### D. Attention 与任务状态

| 文件名 | 展示内容 |
|---|---|
| attention-overview.png | 多个 Agent 的 Attention 状态 |
| attention-approval.png | 等待用户审批 |
| attention-question.png | 等待用户输入 |
| attention-completed.png | 任务完成提醒 |
| attention-running-agents.png | 不同 Agent 的并行工作状态 |

Attention 中的项目名称、Agent 名称、任务标题需要与前面准备的演示数据保持一致。

### E. 文件管理与轻量编辑器

| 文件名 | 展示内容 |
|---|---|
| files-overview.png | Atlas 项目的文件浏览 |
| files-code-editor.png | TypeScript 源代码编辑 |
| files-markdown-editor.png | Markdown 编辑 |
| files-markdown-preview.png | Markdown 预览 |
| files-image-preview.png | 图片预览 |
| files-and-terminal.png | 文件和 Agent 终端同时展示 |
| files-task-document.png | 正在编写交给 Agent 的任务文档 |

任务 Markdown 示例：

```markdown
# Improve the Activity Timeline

## Requirements

- Group events by date.
- Add filters for event type and author.
- Support pagination for large projects.
- Reuse components from Atlas UI.
- Preserve existing keyboard navigation.

## Acceptance Criteria

- All existing tests pass.
- The layout works on mobile screens.
- API documentation is updated.
```

### F. 截图与标注功能

| 文件名 | 展示内容 |
|---|---|
| screenshot-capture.png | 截图工具使用过程 |
| screenshot-annotation.png | 截图矩形、箭头或文字标注 |
| screenshot-preview.png | 已截取的图片预览 |
| screenshot-agent-context.png | 将标注截图提供给 Agent |

不要使用风景照片作为主要标注对象。

推荐在 Atlas Demo 项目中准备一个具有实际 UI 内容的英文页面，例如：

- 项目管理 Dashboard
- Activity Timeline
- 登录页面
- 任务列表
- 项目设置页面

通过截图标注指出一个真实的 UI 问题，例如：

- Align these buttons.
- Improve spacing here.
- This filter should be sticky.
- Match the empty-state design.

这样才能体现 FlyADE 截图功能在真实 AI Coding 工作中的价值。

### G. 会话历史与任务交付

| 文件名 | 展示内容 |
|---|---|
| sessions-history.png | 丰富的原生 Agent 会话历史 |
| sessions-search.png | 搜索历史会话 |
| sessions-resume.png | 继续已有会话 |
| results-overview.png | 会话产生的文件及修改结果 |
| results-changed-files.png | 修改文件列表 |
| results-git-diff.png | Git Diff 或实际支持的差异查看界面 |
| results-deliverables.png | 任务交付文档、图片和代码 |

会话历史中应包含多个日期、多种 Agent、不同项目以及不同任务。

例如：

- Implement activity timeline
- Fix OAuth callback handling
- Add project export endpoint
- Update API reference
- Improve dashboard loading states
- Investigate slow database queries
- Refactor shared form components
- Write release notes for v1.4

### H. Git Worktree

| 文件名 | 展示内容 |
|---|---|
| worktree-overview.png | Git Worktree 管理 |
| worktree-parallel-tasks.png | 多个独立任务工作目录 |
| worktree-create.png | 创建 Worktree |
| worktree-agent-session.png | Agent 在独立 Worktree 中工作 |

推荐创建真实的独立 Demo Git 仓库及 Worktree。

分支示例：

```text
main
feat/activity-timeline
fix/auth-refresh-token
feat/dashboard-filters
docs/api-reference
```

避免在真实用户仓库中进行任何 Git 修改。

### I. AI Memory

| 文件名 | 展示内容 |
|---|---|
| memory-overview.png | AI Memory 总览 |
| memory-project.png | 项目记忆 |
| memory-global.png | 全局记忆 |
| memory-details.png | 记忆详细内容 |
| memory-search.png | 记忆搜索 |
| memory-graph.png | 真实的记忆关系图或星图 |
| memory-graph-expanded.png | 记忆关系图大尺寸展示 |
| memory-mcp.png | 实际存在的 MCP 集成界面 |

AI Memory 应准备足够丰富的真实感英文记忆，而不是只有几条测试记录。

如果当前数据结构支持，建议准备 80–150 条有意义、彼此存在关联的记忆，并覆盖实际支持的记忆分类。

例如：

**Preference**

- Prefer named exports for shared TypeScript utilities.
- Use conventional commit messages.
- Keep UI copy concise and consistent.

**Fact**

- Atlas API uses PostgreSQL.
- Authentication uses rotating refresh tokens.
- Atlas Web consumes components from Atlas UI.

**Decision**

- Replace offset pagination with cursor-based pagination.
- Keep authentication logic in the API layer.
- Standardize API error responses across services.

**Procedure**

- Run API integration tests before updating the Web client.
- Update shared types whenever an API contract changes.

**Project State**

- Activity timeline implementation is in progress.
- Authentication middleware refactoring is ready for review.

如果有 3D 记忆星图功能，请尽可能通过真实记忆节点及其关联关系，使图形达到丰富、有层次、自然聚合的视觉效果。

不要为截图单独绘制一个抽象的 AI 球体，也不要修改实际的记忆图渲染逻辑来制造虚假效果。

### J. Agent 管理及兼容性

| 文件名 | 展示内容 |
|---|---|
| supported-agents.png | FlyADE 实际支持的 Agent 列表 |
| agent-configuration.png | Agent 配置界面 |
| agent-selection.png | 选择 Agent 启动会话 |

Agent 名称、图标及功能应以当前 FlyADE 真实实现为准。

不得展示真实认证信息、Token、账号或敏感环境变量。

## 六、截图视觉质量要求

### 1. 截图尺寸

优先使用 macOS 作为本次演示平台。

推荐窗口逻辑尺寸：

- 标准截图：1440 × 960
- 大尺寸工作空间：1600 × 1000
- 宽屏终端场景：1920 × 1080
- 近方形特写：1200 × 1000

如果系统和应用支持 Retina 或 2x 截图，优先保留高分辨率原图。

不要通过插值放大低分辨率截图来伪造高清素材。

同一类型的截图尽量保持统一的尺寸、窗口比例及 UI 缩放设置。

### 2. 浅色与深色主题

如果 FlyADE 当前支持浅色和深色主题，核心功能截图应各提供一套。

重点包括：

- Hero 工作空间
- 多 Agent 终端
- 项目管理
- Attention
- 文件编辑
- 会话历史
- Git Worktree
- AI Memory

无需为所有次要截图机械地生成两套主题版本。

### 3. 画面构图

每次截图之前，都需要检查：

- 界面是否完整加载。
- 内容是否符合真实工作场景。
- 文字是否被不合理截断。
- 窗口比例是否合适。
- 是否存在过多无意义的空白。
- 是否存在意外弹窗。
- 鼠标光标是否遮挡内容。
- 是否存在开发调试信息。
- 是否存在中文内容。
- 是否暴露真实用户数据。
- 不同模块之间的数据是否一致。

产品界面应该具有一定的信息丰富度，但不要刻意堆满所有区域。

### 4. 保留原始截图

输出必须优先使用无损 PNG。

不要在原始截图上添加：

- 宣传标题
- 水印
- 官网背景
- 渐变背景
- 装饰性阴影
- 3D 透视效果
- 倾斜效果
- 宣传性标注
- 额外边框
- 浏览器 Mockup
- 不属于产品本身的圆角

本次截图是后续视觉设计的原始素材，不是最终宣传图片。

如需透明背景版本或局部裁切版本，可以作为单独的衍生文件输出，不得覆盖原图。

## 七、额外准备 UI 局部素材

除了完整的软件窗口截图，还需要准备一批可用于官网自由组合、局部放大、遮罩和滚动动画的独立素材。

建议从高分辨率原图中裁切以下区域：

- Project Sidebar
- Project Description
- Related Projects
- Agent Tabs
- Claude Code Terminal
- Codex Terminal
- Split Terminal
- Attention Panel
- Approval Item
- Completed Task Item
- File Tree
- Code Editor
- Markdown Editor
- Screenshot Annotation Toolbar
- Session History List
- Changed Files List
- Git Diff
- Worktree List
- Memory Card
- Memory Graph

这些局部素材必须来自真实截图。

裁切时注意：

- 保持原始像素清晰度。
- 保留必要的边缘空间。
- 不要切断重要文字。
- 不要添加外部装饰。
- 记录素材来源及裁切范围。

如果条件允许，同一个局部素材同时提供紧凑裁切版和带上下文的宽松裁切版。

后续官网设计可能会使用完整窗口作为背景，再将某个功能面板单独提取并放大。

## 八、输出目录

建议将本次任务输出组织为：

```text
website-assets/
├── demo-data/
│   ├── README.md
│   ├── fixtures/
│   └── scripts/
├── screenshots/
│   ├── dark/
│   │   ├── hero/
│   │   ├── projects/
│   │   ├── agents/
│   │   ├── attention/
│   │   ├── files/
│   │   ├── capture/
│   │   ├── sessions/
│   │   ├── worktrees/
│   │   └── memory/
│   └── light/
│       └── ...
├── components/
│   ├── dark/
│   └── light/
├── previews/
│   ├── hero-contact-sheet.png
│   ├── dark-contact-sheet.png
│   ├── light-contact-sheet.png
│   └── components-contact-sheet.png
├── manifest.json
└── README.md
```

实际目录位置可以根据当前项目结构调整，避免将大量图片和演示数据意外打包进正式应用。

如果不适合将完整素材提交到 Git 仓库，请通过独立目录或合理的 Git Ignore 配置进行管理。

## 九、截图索引与预览

生成 `manifest.json`，记录每张截图的基本信息。

例如：

```json
{
  "id": "hero-workspace-dark",
  "file": "screenshots/dark/hero/hero-workspace-dark.png",
  "theme": "dark",
  "category": "hero",
  "width": 2880,
  "height": 1920,
  "description": "Atlas workspace with multiple coding agents and attention notifications.",
  "features": [
    "project-management",
    "multi-agent-terminals",
    "attention"
  ],
  "recommendedUsage": [
    "website-hero",
    "readme",
    "product-overview"
  ]
}
```

尺寸信息必须从实际生成的图片读取，不要直接使用示例值。

局部裁切素材还应记录来源截图和裁切范围。

另外生成 Contact Sheet，即带有文件名称的缩略图合集，方便快速查看整批素材并挑选适合官网的截图。

Contact Sheet 只用于素材预览，不用于官网正式展示。

## 十、可重复执行能力

尽可能将 Demo 数据初始化、Demo 环境启动和截图流程自动化。

理想情况下，提供类似以下的开发命令：

```bash
demo:init
demo:start
demo:screenshot
demo:reset
```

具体命令名称、实现语言及截图工具根据当前 FlyADE 项目架构决定。

如果可以通过程序控制窗口尺寸、主题、路由、会话选择及界面状态，应尽可能自动化。

如果部分原生窗口、系统截图工具、终端或交互界面无法稳定自动截图，可以采用半自动方案，但需要记录操作步骤。

不要为了自动截图而改变正式版本的正常逻辑。

所有重置操作必须限制在独立 Demo 环境内，并检查目标目录，避免误删真实数据。

## 十一、执行步骤

请直接执行任务，而不只是输出一份实施计划。

1. 阅读 FlyADE 源码，了解实际功能和数据结构。
2. 检查本地运行方式及截图能力。
3. 建立完全隔离的 Demo 环境。
4. 创建 Atlas 演示项目及相关数据。
5. 准备英文 Agent 会话、文件、Git 数据和 AI Memory。
6. 启动 FlyADE 并使用演示数据。
7. 优先完成高质量 Hero 截图。
8. 按照实际功能逐步完成其他截图。
9. 生成局部 UI 素材。
10. 检查所有截图的视觉质量及隐私安全。
11. 生成 Contact Sheet、manifest.json 和 README。
12. 总结实际完成情况以及无法完成的部分。

如果现有功能与本任务描述存在差异，以实际源码及运行界面为准。

优先保证素材质量，而不是追求截图数量。

## 十二、最终交付标准

最终应提供：

- 一套可复用的英文 Demo 数据。
- 一批真实运行的 FlyADE 高清产品截图。
- 核心功能的浅色和深色主题素材。
- 一批可独立使用的 UI 局部素材。
- 截图预览合集。
- 完整的素材索引。
- Demo 环境和截图流程使用说明。
- 未完成截图及其原因。

截图数量建议为：

- 完整产品截图：40–60 张。
- UI 局部素材：20–40 张。
- 核心 Hero 候选截图：4–6 张。

以上为建议数量，并非硬性要求。

最重要的评价标准是：

**这些截图应该让一个从未使用过 FlyADE 的开发者，能够直接感受到这是一个真实、成熟、具有丰富日常开发能力的 AI Coding Workspace，而不是一个只有几条测试数据的 Demo 应用。**

本次不需要考虑官网最终采用什么布局和设计风格。请将精力集中在真实产品界面、演示数据质量、截图清晰度及素材丰富度上。