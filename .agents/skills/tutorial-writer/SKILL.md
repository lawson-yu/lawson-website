---
name: tutorial-writer
description: 个人经验分享与实战图文教程编排器，先按需挖经验并确认规划单，再产出结构清晰、去 AI 味、图文穿插的通用 Markdown 交付包。
argument-hint: "主题、个人想法、参考文章链接或本地笔记/代码路径"
disable-model-invocation: true
---

面向个人博客（优先适配个人网站目录与元数据）、知乎、公众号与 Newsletter 的图文教程编排器（Orchestrator），通过**弹性两阶段流程**产出可直接发布的通用 Markdown 交付包。

## 核心原则

- **生态委托（Single Source of Truth）**：逻辑图绘制、位图生成与界面截屏分别委托给对应共享 Skill，本 Skill 负责编排、分流与验收。
- **实证优先**：涉及具体工具、API、命令或版本号时，先查官方文档或本地代码核实；仅对无副作用命令执行本地实测取真实输出；缺失的真实软件界面或私密输出统一使用 `> [待补实操截图/结果：说明]` 占位块。
- **规划单门禁**：获得用户对文章规划单的明确确认后，再创建目录、写入正文与生成图片。

## 弹性两阶段工作流

### 阶段一：经验挖掘与「文章规划单」门禁

1. 消化用户输入的主题、参考文章、笔记或代码上下文，核实其中的关键技术事实与版本边界。
2. **按需轻访谈**：若输入仅为宽泛主题、缺少个人视角或实操背景，先提出 2–3 个简短问题，挖掘目标读者、真实踩坑或核心观点、以及希望读者做出的成果；若输入已包含充分素材或明确参考，直接跳过追问。
3. 起草规划单前，加载 [`references/writing-playbook.md`](references/writing-playbook.md)，按其中的「文章规划单模板」产出精简规划单，完整列出：
   - 发布元数据草案（标题 `title`、一句话摘要 `excerpt`、`slug`、语言 `language`、封面 `cover`、标签 `tags`）
   - 定位与起手骨架（实操 / 方法论 / 复盘或混搭）、预计篇幅与输出目录（默认当前工作目录下的 `<slug>/`）
   - 来源署名开关、默认视觉与开关（概念图风格、概念图/信息图分工、自动实操截屏开关）
   - 章节大纲与配图清单（编号、类型 `[信息图]`/`[概念图]`/`[实操截图]`、生成引擎、位置与用途）
4. 输出规划单后立即暂停，等待用户明确确认或局部微调。

*完成标准*：用户明确确认规划单（或微调后版本）后，再进入阶段二；确认前保持只读，仅输出规划单。

### 阶段二：成稿、出图与确定性验收

1. **创建独立交付包目录**：
   ```text
   <slug>/
   ├── index.md              # 正式 Markdown 正文（顶部含 YAML Frontmatter，相对路径引用 ./assets/NN-name.png）
   └── assets/
       ├── NN-name.png       # 全平台兼容静态 PNG 配图
       └── src/              # diagram-design 原始 HTML 源码（便于后续改字重导）
           └── NN-name.html
   ```
2. **撰写正文与 Frontmatter**：严格按确认后的大纲与 [`references/writing-playbook.md`](references/writing-playbook.md) 中的阅读体验硬底线写作，并在 `index.md` 顶部写入标准 YAML Frontmatter（可直接拖入本网站后台编辑器自动填充元数据与封面）：
   ```yaml
   ---
   title: "文章或作品标题"
   excerpt: "一句话摘要"
   slug: "url-slug"
   language: "zh"
   cover: "./assets/01-cover.png"
   tags:
     - Tag1
   ---
   ```
3. **生成与嵌入配图**：生成任何图片前，加载 [`references/visual-pipeline.md`](references/visual-pipeline.md)，按配图清单与三类分流降级链（`[信息图]` 委托 `diagram-design`、`[概念图]` 按内置生图/`chatgpt-image`/英文 Prompt 降级、`[实操截图]` 默认占位且仅显式开启时截屏）完成配图与嵌入。
4. **运行确定性验收脚本（必做）**：执行 [`scripts/verify_tutorial.py`](scripts/verify_tutorial.py)：
   ```bash
   python3 .agents/skills/tutorial-writer/scripts/verify_tutorial.py <tutorial-dir>
   ```
   修复全部 Error，并逐条核查 Warning。
5. **独立审稿核查（长文/实操教程推荐）**：委托干净上下文的只读子代理（无子代理环境则按清单自查），专查跨章节命令/端口冲突、照抄可复现性、冗余重复与去 AI 味；修复高价值问题后重跑 `verify_tutorial.py`。
6. **交付汇报**：向用户输出 `index.md` 路径、可直接复用的发布元数据（标题、摘要、标签）、已生成的配图清单，以及脚本汇总的全部 `[待补...]` 占位项。

*完成标准*：交付包完整落盘、`verify_tutorial.py` 退出码为 0，且所有待补项已清晰列出。

## 依赖与运行环境

- **必选**：Python 3（运行 `verify_tutorial.py`）；共享 Skill `diagram-design`（生成并导出高清信息图 PNG）。
- **可选（按需降级）**：宿主内置生图工具（如 `image-generator`）或 `chatgpt-image`（概念位图）；`ego-browser` 或 `orca-computer-use`（仅规划单显式开启实操截屏时使用）。
