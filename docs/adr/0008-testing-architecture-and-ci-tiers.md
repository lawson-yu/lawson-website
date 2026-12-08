# 测试体系采用 Vitest 与 @playwright/test 渐进迁移，CI 按分支分级并行

测试栈从 Node 原生 `node:test` 与手工调用 `playwright` 渐进迁移至 Vitest、`happy-dom` + React Testing Library 与 `@playwright/test`，新测试统一以 TypeScript 落在 `tests/unit/`、`tests/integration/` 与 `tests/e2e/`。过渡期内新旧两套测试并存，旧 `tests/*.mjs` 按「单元测试 → 数据库集成 → 拆分迁移 E2E」分批迁完即删，避免一次性重写阻塞日常开发。

组件单测严格限定在有复杂客户端状态的 `"use client"` 组件（如后台表单、筛选、分页、弹层），不用于 mock 布局、异步 Server Components、真实路由或 WebGL 点云；跨页流程、3D 降级与响应式体验继续交给 `@playwright/test` 真浏览器验证，纯视觉微调用 `ego-browser` 验收。

CI 补充独立的 `tsc --noEmit` 类型检查并改为分级并行：普通开发分支 `push` 只跑快测层（`lint`、类型检查、`prisma validate`、单元测试与 `@smoke` 冒烟）；`pull_request` 与 `main` 在此基础上并行跑完数据库集成、全量 E2E（含点云降级与之前漏接的移动端套件）及生产构建验证。AI Agent 的本地测试策略外置为项目级测试 Skill，并在 `AGENTS.md` 保留简短入口指针以兜底日常隐式开发场景。

## 考虑过的替代方案

- **保留 `node:test` + 手工 `playwright` 演进**：短期零迁移成本，但缺少组件渲染、用例级 Tag 过滤、失败 Trace/重试与标准并行报告，难以拆解膨胀的单体 E2E 文件。
- **不引入组件单测层**：可省去 `happy-dom` 与 Testing Library 依赖，但复杂后台交互的状态分支只能继续堆进浏览器 E2E，拖慢 Agent 本地迭代反馈。
- **一次性全量迁移现有 1 万行测试**：架构一步到位，但单次改动面过大、回归风险高且长期阻塞业务迭代。
- **每次 `push` 都跑全量 CI 或维持单 Job 串行**：反馈过慢，不利于频繁小步提交；若将点云/备份恢复延迟到 `main` 后再跑，则会让回归漏进主分支。

## 后果

- 过渡期内需要维护新旧两套运行入口并在 CI 中同时执行，直到旧 `tests/*.mjs` 与 `tests/register-paths.mjs` 清零。
- 引入组件单测后必须在代码审查与测试 Skill 中守住边界，防止为异步 Server Components 或 WebGL 编写脆弱的假 mock。
- CI 从单 Job 拆为多 Job 并行后，需要为浏览器依赖配置缓存，并在 PR 阶段把所有全量 Job 设为合并门禁。
