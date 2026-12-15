# 配图生成管线、视觉风格与降级链

在阶段二执行配图生成与嵌入时加载本文件。

## 1. 配图总原则

- **全静态 PNG 交付**：所有配图均导出为本地静态 PNG 嵌入（逻辑图统一由 `diagram-design` 导出，正文仅引用 PNG），确保个人网站、知乎、公众号与本地编辑器开箱即用。
- **1 张全局图打底 + 关键节点按需穿插**：优先在文章前部放 1 张全景图、流程图或核心概念图建立阅读地图；其余配图只放在逻辑跃迁、方案对比或关键步骤节点。
- **深浅主题通吃**：导出信息图与生成插图时保持清晰对比度与适度留白边框（如干净卡片边距），确保在深色主题个人网站和浅色背景知乎/公众号中都清晰耐看。
- **命名与引用**：
  - 图片按出现顺序两位编号：`01-cover.png`、`02-workflow.png`（对应 HTML 源码同名存放在 `assets/src/NN-name.html`）。
  - 正文统一使用相对路径并填写描述性 alt 文本：
    ```markdown
    ![从需求拆解到落地的四步执行链路](./assets/02-workflow.png)
    ```

## 2. 三类配图分流与降级链

### A. `[信息图]`（流程图 / 步骤链路 / 架构图 / 对比图 / 时间线 / 框架图）

- **固定委托**：加载并遵循共享 Skill `diagram-design`。
- **导出流程**：遵循 `diagram-design` 自身样式规范，将源码写入 `<slug>/assets/src/NN-name.html`，优先执行 `diagram-design/scripts/export_png.py` 导出高清 PNG 至 `<slug>/assets/NN-name.png`。
- **无 Python Playwright 兜底**：若当前 Python 环境缺少 `playwright` 模块，先运行 `diagram-design/scripts/export_svg.py` 导出独立 `.svg`，再通过本机 `Chrome/Chromium --headless=new --force-device-scale-factor=2` 或 `playwright-cli` 截图渲染为 2x 高清 PNG，完成后清理临时 `.svg`。
- **优势与分工**：文字多、逻辑严谨、层级清晰的图一律走此路线，确保中文零乱码且后续改字成本极低。

### B. `[概念图]`（封面头图 / 抽象隐喻插图）

若规划单已关闭概念图，跳过此类图。开启时遵循以下风格与降级链：

- **默认视觉风格 — 极简杂志编辑插画风（Editorial Illustration）**：
  - 视觉基调：类似 Lenny's Newsletter / Stripe Press 质感；干净暖白或微质感纸底，大片克制留白，低饱和高级配色（如深岩蓝、暖陶土、柔和鼠尾草绿），扁平编辑插画与轻微纸纹质感。
  - 构图原则：16:9 宽幅，用单一清晰的视觉隐喻表达文章核心思想；画面干净无水印，**允许加入少量简短、清晰的辅助文字或标注帮助读者理解概念**（若 AI 渲染中文出现乱码或错字，再回退为无文字视觉隐喻插画，或将文字较多的逻辑图交由 `diagram-design` 绘制）。
  - 风格覆盖：若用户在规划单中指定了其他风格（如干净手绘白板草图风、现代极简 3D 科技风），按用户指定风格构造 Prompt。
- **跨环境降级链**：
  1. **优先级 1 — 宿主内置生图工具**：若当前 Agent 具备内置生图能力（如 `image-generator`），直接调用生成并保存至 `<slug>/assets/NN-name.png`（若输出为 `.jpg`/`.webp`，可转换为 `.png` 统一交付，例如 macOS 下用 `sips -s format png`，保持 `index.md` 链接与磁盘文件一致）。
  2. **优先级 2 — 委托 `chatgpt-image`**：若无内置生图工具但环境可用 `chatgpt-image`，加载并委托其生成，保存至 `<slug>/assets/NN-name.png`。
  3. **优先级 3 — 诚实降级为可复制 Prompt 占位**：若当前环境无法生图，跳过图片生成，直接在正文对应位置写入可直接复制的英文 Prompt 占位块：
     ```markdown
     > [待补概念图：封面头图 — 建议 16:9 极简杂志编辑插画风，保存为 `./assets/01-cover.png` 并替换为标准图片引用]
     > Prompt: `<concise English image prompt in minimalist editorial illustration style, clean minimal labels if helpful, no watermarks>`
     ```

### C. `[实操截图]`（真实软件或网页界面）

- **默认状态**：关闭。未在规划单显式开启时，所有需要真实界面的位置统一写 `> [待补实操截图：说明目标界面与需标注重点]` 占位块。
- **显式开启时的环境分流**：
  - **网页界面**：委托 `ego-browser` 打开目标公开页面并截图保存至 `<slug>/assets/NN-name.png`。
  - **本地桌面应用**：若环境可用，委托 `orca-computer-use` 获取窗口截图；不可用时直接降级为占位块。
- **只读与安全边界（硬约束）**：
  - 仅执行公开页面浏览、只读展示或无副作用操作。
  - 遇到账号登录、双因素认证、人机验证（CAPTCHA）、付费扣费、公开发布或修改/删除真实数据，或页面异常弹窗连续阻塞超过 2 次时，**立即停止自动操作**，改写 `> [待补实操截图：原因与需用户自行截取的画面]` 交由用户处理。
