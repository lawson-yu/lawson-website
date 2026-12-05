# Next.js 代码规范与 Lawson Website 架构审查

审查基线为 `main` 的 `37bc10a4e315323eb73b7758ab8b959288ddc976`，应用使用 Next.js `16.4.5` App Router、React 19、Prisma 7 和 PostgreSQL。本文采用仓库已有的领域术语和 ADR，目录、接口与实施顺序均为建议。 [依赖与脚本](../../package.json#L7) · [领域词汇](../../GLOSSARY.md) · [架构决策](../adr/)

建议先让搜索和媒体的 HTTP 测试进入 CI，并解决文章和作品首次发布的一致性问题。随后收拢公开详情的可见性条件和 Markdown 阅读规则。仓库已经有清晰的页面与数据入口，后续按业务变化逐步整理即可。

## 1. Next.js 项目怎么组织

| 场景 | 建议 | 依据 |
| --- | --- | --- |
| 路由与布局 | 用 `app/` 表达 URL、布局、加载和错误状态。路由文件负责接收参数、发起查询、决定响应并组装界面。`(group)` 组织路由而不改变 URL，`_folder` 显式排除路由匹配。一个路由独用的组件、样式与函数，放在使用它的路由旁边。 | [Next.js 项目结构](https://nextjs.org/docs/app/getting-started/project-structure) |
| 服务端读取 | Server Component 调服务器查询模块，查询模块控制授权、公开条件与返回字段。页面取本站数据可以直接调用模块。媒体上传、认证回调等需要 HTTP 协议的入口继续使用 Route Handler。 | [Next.js BFF 指南](https://nextjs.org/docs/app/guides/backend-for-frontend#server-components) · [数据访问层](https://nextjs.org/docs/app/guides/data-security#data-access-layer) |
| 客户端交互 | 在需要状态、事件、Effect 或浏览器 API 的组件入口声明 `"use client"`。把交互入口放在树的合适位置，向它传可序列化且必要的数据。服务端查询模块可用 `server-only` 约束导入。 | [Next.js Server 与 Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components) |
| 服务端写入 | Server Action 验证权限和原始表单输入，调用业务操作，按结果映射表单反馈、缓存失效与跳转。将参数形状、允许的状态转换及可预期失败写进模块接口。 | [Next.js 数据变更](https://nextjs.org/docs/app/getting-started/mutating-data) · [服务端写入的数据访问层](https://nextjs.org/docs/app/guides/data-security#using-a-data-access-layer-for-mutations) |
| Cache Components | 由查询模块声明缓存及标签，在成功写入后失效。把 `cookies`、`headers`、`searchParams` 等请求数据在缓存外解析，按需传入可序列化参数。需要写后立即读到新数据时，在 Server Action 用 `updateTag`。容许短暂陈旧时可选 `revalidateTag(tag, 'max')`。 | [use cache](https://nextjs.org/docs/app/api-reference/directives/use-cache) · [Next.js 重新验证](https://nextjs.org/docs/app/getting-started/revalidating) |
| 类型和测试 | 使用 `strict`，在 `FormData`、查询串和第三方响应入口做运行时收窄。用可辨识联合表示有不同处理方式的结果。纯规则用单元测试，事务用真实 PostgreSQL 验证，异步 Server Component 及 Action 的用户行为用 HTTP 或浏览器测试。 | [TypeScript 类型收窄](https://www.typescriptlang.org/docs/handbook/2/narrowing.html) · [Next.js 测试指南](https://nextjs.org/docs/app/guides/testing) |

Next.js 提供路由文件和执行环境的约定，也支持几种代码布局。`features/`、`modules/`、`server/` 的选择取决于项目的依赖关系。本站当前可以沿用 `app`、`server`、`components`、`lib`，在某项能力已经跨多个路由或入口时再建立以领域命名的模块。 [Next.js 项目组织策略](https://nextjs.org/docs/app/getting-started/project-structure#project-organization-strategies)

## 2. 怎么写深模块，什么时候抽公共代码

- **按要隐藏的决策划分模块。** David Parnas 建议先找难以确定或容易变化的设计决策，由一个模块掌握它。本站的例子包括首次发布地址、撤下后恢复精选顺序、Markdown 目录和公开媒体地址。一次决定变化时，优先让它只需要在一个所有者内修改。 [Parnas 原论文，第 4–6 页](https://www.cs.colostate.edu/~france/CS314/Readings/Parnas-decomposition.pdf)
- **用调用者必须理解的规则衡量深度。** John Ousterhout 强调接口应比实现简单。接口包括参数类型，也包括调用顺序、副作用、失败方式和保证。若调用者要亲自检查状态、传事务对象、选缓存标签并自行补偿，复杂度就还在调用侧。可以用删除测试检验：删除模块后，如果同一套规则会分散到多个调用点，它承担了实际职责。 [Ousterhout 的 Stanford 模块设计讲义](https://web.stanford.edu/~ouster/cgi-bin/cs190-winter18/lecture.php?topic=modularDesign)
- **抽离会一起变化的知识。** Sandi Metz 展示了错误抽象如何随新需求不断增加参数与分支。Kent C. Dodds 建议等调用形态和变化方向稳定后再抽象。本站可以统一 Markdown 锚点或精选名次规则，同时让文章的标签与搜索、作品的内链与外链验证各自演化。 [Sandi Metz](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction) · [Kent C. Dodds](https://kentcdodds.com/blog/aha-programming)
- **状态归一个拥有者。** 能从已有 props 或状态计算的值直接推导。抽 Hook 时给它一个具体的状态行为，例如视口订阅。多个组件需要同一份状态时，将状态上移到最近的共同拥有者。 [React 状态设计](https://react.dev/learn/choosing-the-state-structure) · [React 自定义 Hooks](https://react.dev/learn/reusing-logic-with-custom-hooks)
- **测试调用者能观察的结果。** 优先验证持久状态、返回结果、可访问内容或界面反馈。评论、函数名和测试名用领域术语，注释解释事务、缓存或兼容行为的原因。审查时先看设计、并发、失败路径与复杂度，再看命名和已有风格。 [Google 代码审查指南](https://google.github.io/eng-practices/review/reviewer/looking-for.html) · [Google Testing Blog](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html)

| 代码 | 第一个放置位置 | 什么时候提升 |
| --- | --- | --- |
| 只服务一个页面的组件、样式、交互 | 路由自己的 `_components/` 或同级文件 | 出现一个共享的页面行为时，提到拥有该行为的模块 |
| 按钮、表格外壳、输入框 | `components/ui/` | 保持 props 与样式职责稳定，业务数据由上层提供 |
| 公开阅读界面、后台上传界面 | 对应的 `components/public-site/` 或 `components/admin/` | 把领域一致性规则收进具体能力，例如 `reading/` 或 `media/` |
| 无状态的通用转换 | 按能力命名的 `lib/` 文件 | 跨用途共享同一语义且可直接验证时复用 |
| 领域标识、发布规则、查询和缓存 | 最接近该领域的业务模块 | 由这个模块管理策略和副作用。调用者依赖明确的函数与结果 |
| 有真实替换需求的 I/O | 业务模块内的接缝 | 本地与 COS 已经需要不同存储适配器。Prisma 事务可直接用测试库验证 |

一套可直接用于审查 PR 的问题：改一条业务规则需要改几个调用点？调用者能否用一个操作表达目的？客户端拿到了哪些字段？失败和并发时数据能否保持一致？测试能否通过正常入口观察结果？公共模块由谁维护，它的使用方是否会因同一个需求一起改？参照验收条件回答这些问题，比设统一文件行数、强制目录层数或依赖注入模板更容易判断代码质量。 [Google 代码审查指南](https://google.github.io/eng-practices/review/reviewer/looking-for.html) · [Stanford 模块设计讲义](https://web.stanford.edu/~ouster/cgi-bin/cs190-winter18/lecture.php?topic=modularDesign)

## 3. Lawson Website 审查

优先级按业务影响和依赖顺序标记。P1 表示优先处理的正确性或测试门禁问题，P2 表示能消除明确重复或耦合的改动，P3 表示随相关功能修改时整理。

### P1 · 搜索和媒体的 HTTP 集成测试未进入 CI

`test:http` 匹配 `*.http.test.mjs`，`test:integration` 显式调用数据库和访客集成文件。已用当前 Node 的 `globSync` 核对直接匹配，并追查到数据库集成测试会用临时 PostgreSQL 和测试会话启动文章 HTTP 测试。搜索与媒体两套文件仍未接入 CI。前者覆盖历史文章搜索、标签组合与发布后索引更新，后者覆盖生产模式下的上传、公开媒体和移动端编辑。 [测试脚本](../../package.json#L10) · [CI](../../.github/workflows/ci.yml#L15) · [文章套件的间接入口](../../tests/database.integration.mjs#L302) · [搜索集成](../../tests/article-search.http.integration.mjs#L441) · [媒体集成](../../tests/media.http.integration.mjs#L458)

在 CI 显式执行搜索套件，构建后执行使用 `next start` 的媒体套件。沿用现有文章套件的启动方式。以 CI 日志出现搜索、媒体两套的具名测试以及失败能影响 job 结果为验收。若要覆盖实际部署入口，可另用现有 standalone 分支与临时库做启动验证，分别记录构建、`next start` 和 standalone 的结果。 [搜索环境准备](../../tests/article-search.http.integration.mjs#L131) · [媒体的生产启动](../../tests/media.http.integration.mjs#L156) · [standalone 测试分支](../../tests/articles.http.integration.mjs#L87) · [生产容器](../../Dockerfile#L35)

### P1 · 首次发布的校验与持久化要使用同一个有效状态

文章 Action 在读取旧记录后按 `id` 更新，冻结值取自先前读取的记录。两个首次发布请求如果都读到草稿，后写请求仍可覆盖 `slug` 和 `firstPublishedAt`。作品的发布 Action 已对 `firstPublishedAt` 做条件认领，但发布校验与要写入的 `slug` 来自事务外快照，草稿保存也按事务外读到的状态决定能否改 `slug`。保存与发布交错时，校验、冻结与落库可能基于不同版本。这是源码推演，尚未运行数据库并发验证。 [ADR 0003](../adr/0003-content-model-and-urls.md) · [文章动作](../../src/server/article-actions.ts#L87) · [作品保存](../../src/server/actions/projects.ts#L107) · [作品发布](../../src/server/actions/projects.ts#L159)

先让文章和作品各自的发布模块拥有“读取当前状态、验证、写入发布结果”的完整操作，在同一事务中使用条件写入、行锁或版本检查中的一种。并发冲突应返回可供 UI 处理的结果，缓存失效只在提交成功后触发。验收覆盖两次并发首次发布、草稿保存与发布交错、撤下后重新发布，以及两种界面的详情地址和首次发布时间。已有顺序执行的作品流程测试可保留。 [顺序发布测试](../../tests/public-site.http.test.mjs#L3205) · [作品地址冻结断言](../../tests/public-site.http.test.mjs#L3357)

### P2 · 公开详情、sitemap 与访客记账需要共享可见性条件

Proxy 在流式响应前通过轻量查询决定真实的 HTTP 404，公开详情查询和页面组装还有自己的判断。文章 sitemap 没有检查详情页要求的正文语言，作品 sitemap 只检查已发布与站内类型。作品访客记账要求已发布、正文与正文语言非空值，但没有检查站内类型。历史记录缺字段时，或作品由站内详情改为外链且仍保留正文时，这些入口可能给出不同结果。结论来自源码，尚未验证生产流式响应。 [Proxy 的详情探测](../../src/proxy.ts#L23) · [文章公开条件](../../src/server/articles.ts#L65) · [文章详情校验](../../src/app/%5Blocale%5D/articles/%5Bslug%5D/page.tsx#L29) · [作品公开条件](../../src/server/projects.ts#L17) · [作品访客记账](../../src/server/visitors.ts#L92)

在文章、作品各自模块内定义详情资格，供 Proxy 探测、缓存详情、sitemap 和访客记账复用。公开详情入口只接收符合条件的数据。外链作品继续参与列表和首页展示。验证两种界面语言下正常详情、撤下内容、外链作品和缺字段历史记录的 HTTP 状态、sitemap、canonical 及访客记录。 [双语收录 ADR](../adr/0006-bilingual-routing-and-indexing.md)

### P2 · 目录计算与正文渲染应使用同一 Markdown 语义

作品详情从文章路由的 `_components` 导入 `getArticleHeadings`。两个渲染器再按序号把标题列表绑定到 `react-markdown` 的 `h2/h3`。目录按行扫描，渲染器按 Markdown 树识别标题。用当前提取逻辑、`react-markdown` 和 `remark-gfm` 做了独立渲染验证。依次输入 `## 第一节`、引用块 `> ## 引用中的标题` 和 `## 第二节`，输出把 `第二节` 的 ID 赋给了引用内标题，实际第二节没有 ID。 [作品跨路由导入](../../src/app/%5Blocale%5D/projects/%5Bslug%5D/page.tsx#L9) · [标题提取](../../src/app/%5Blocale%5D/articles/%5Bslug%5D/_components/article-markdown.tsx#L12) · [文章渲染](../../src/app/%5Blocale%5D/articles/%5Bslug%5D/_components/article-markdown.tsx#L80) · [作品渲染](../../src/app/%5Blocale%5D/projects/%5Bslug%5D/_components/project-markdown.tsx#L22)

将标题识别、锚点去重和正文渲染放到公开阅读模块，用同一解析树或解析插件为标题生成 ID 和目录。共享接口可以接收正文、目录标签与现有的阅读样式选项，然后输出阅读内容。让文章、作品分别提供作者、标签、外链和返回位置等页面信息。验收覆盖引用块、代码围栏、重复中英文标题、Setext 标题，以及点击目录后聚焦到对应标题。保留现有文章表格滚动与作品代码块的可访问行为。

### P2 · 精选操作共享了排序算法，事务和重新编号还有两套入口

`getFeaturedRankUpdates` 已集中“撤下保留槽位、公开项可互换和数量上限”等规则。两种精选 Action 都读取数据、计算变更、逐条写回。后台行操作在移除或删除时再单独查询并重新编号。布局和写入的名次规则各自改变时，可能出现不同入口处理同一规则的结果不同。 [排序规则](../../src/lib/featured-rank.ts#L9) · [文章精选 Action](../../src/server/article-actions.ts#L188) · [作品精选 Action](../../src/server/actions/projects.ts#L240) · [后台行操作](../../src/server/actions/manage-content.ts#L8)

由精选模块管理顺序计算及事务内应用。优先把“移除后整理槽位”收进同一规则，再评估两套写入路径的重复是否值得合并。可用 `changeFeaturedRank({ id, intent })` 表达操作，由所属领域提供队列和容量，调用者只处理已变更、不可变更或冲突。后台表格当前也根据容量和位置推算按钮是否可用，可以改为消费模块提供的可用命令。保留文章 5 篇、作品 3 件及撤下保留位置的既有约定。验证移除、删除、撤下后恢复、边界移动和事务冲突。 [操作可用性](../../src/components/admin/content-table.tsx#L115) · [ADR 0003](../adr/0003-content-model-and-urls.md)

### P2 · 访客记录要在数据库内合并时间范围

`recordVisitorLogin` 在事务里读取时间范围，在应用内计算后写回固定值。两个交错事务可能各自用旧值覆盖另一笔已提交的结果。访问次数使用原子递增，但访问时间无条件替换，晚到的较早事件会让最近访问时间倒退，进而影响后台顺序和保留期判断。这是源码推演，尚未做数据库并发验证。 [访客时间写入](../../src/server/visitors.ts#L37) · [保留期清理](../../src/server/visitors.ts#L207) · [现有访客集成测试](../../tests/visitors.integration.mjs#L181)

沿用三个记账入口，在数据库一次写入中合并最早和最晚时间，访问 upsert 同步递增次数。处理未记录过登录的空值。扩展现有测试，覆盖乱序事件、并发提交和按时间清理，同时保留文章与作品的访问分表。 [访客记录 ADR](../adr/0005-auth-and-visitor-records.md)

### P2 · 给数据出口明确的视图数据，逐步收拢缓存标签

文章和作品已有领域查询入口，但后台文章编辑器直接以生成的 Prisma `Article`、`Tag` 类型描述客户端 props。公开文章卡片从文章查询模块导入图片 URL 薄包装。文章查询、文章和标签 Action、公共行操作各自写入 `articles` 相关标签。当前细粒度文章标签还与宽标签共同更新，先要明确哪些读写实际需要细粒度失效。 [编辑器类型](../../src/components/admin/article-editor.tsx#L7) · [文章卡片](../../src/app/%5Blocale%5D/articles/_components/article-list-card.tsx#L3) · [图片 URL 包装](../../src/server/articles.ts#L257) · [文章缓存](../../src/server/articles.ts#L151) · [标签更新](../../src/server/tag-actions.ts#L36) · [公共行操作](../../src/server/actions/manage-content.ts#L39)

在编辑页服务端入口产出表单需要的字段，用 `ArticleEditorData` 表达编辑数据。让图片组件直接使用媒体 URL 能力或拿到完整 URL。在下次修改发布链路时，把缓存标签定义与读写约定放到各领域模块内，先保持可观察的缓存时效。验收覆盖已登录编辑、失败回填、发布后更新首页、列表、搜索、详情与 sitemap，以及撤下后公开入口失效。 [站点设置单标签示例](../../src/server/site-settings.ts#L7) · [文章搜索更新测试](../../tests/article-search.http.integration.mjs#L441)

### P3 · 收敛站点设置读取与卡片主入口

- **站点设置。** 写入已有 `validateSiteSettings`，读取返回 Prisma 行，后台和页脚分别断言 `socialLinks` 的类型，首页还要挑选 Hero 字段。可以由读取模块解码社交链接，提供后台编辑值和按界面语言投影的公开值。验证无记录、历史 JSON、英文回填和保存后双语更新。 [读接口](../../src/server/site-settings.ts#L9) · [后台适配](../../src/app/%28admin%29/admin/page.tsx#L16) · [页脚适配](../../src/components/public-site/public-footer.tsx#L8) · [首页 Hero](../../src/app/%5Blocale%5D/page.tsx#L115)
- **卡片主入口。** 外链作品缺 URL 时，列表将其设为不可用，首页遇到有 slug 的记录会生成站内详情链接，访问后得到 404。该场景主要涉及历史或异常数据。提取一个返回站内、外链或不可用的纯函数，两种卡片继续管理自身展示、预览及交互。验证正常站内、正常外链与缺 URL 的记录。 [首页作品](../../src/app/%5Blocale%5D/_components/project-showcase.tsx#L89) · [作品列表](../../src/app/%5Blocale%5D/projects/_components/project-card.tsx#L58)

### P3 · 首页先统一章节测量，再整理资源生命周期

WebGL 时间轴、静态图和触屏过渡各自查找首页章节。它们对同一标记或可缺省章节使用不同的选择器和测量逻辑。先统一稳定的章节标记和坐标读取，表现规则与降级仍由各自消费者管理。验证缺少精选区块和内容延迟插入。 [WebGL 测量](../../src/components/home-character/home-stage/timeline.ts#L64) · [静态图](../../src/app/%5Blocale%5D/_components/home-stage-stills.tsx#L6) · [触屏过渡](../../src/app/%5Blocale%5D/_components/home-particle-transition.tsx#L36)

`CloudScene` 同时管理资源异步加载、WebGL 上下文丢失与恢复、事件订阅、可见性和动画更新。这些行为影响释放顺序。文件内部已有 `cloud-assets`、`timeline`、`cursor` 等实现，`HomeCharacter` 向外只接收 `alt`。后续若需要改生命周期，可让一个首页专用运行时接缝拥有创建、暂停、重新初始化和销毁。公开标题点云已经用 `startCloud` 隐藏自己的生命周期。 [首页运行时](../../src/app/%5Blocale%5D/_components/home-character.tsx#L80) · [首页清理](../../src/app/%5Blocale%5D/_components/home-character.tsx#L240) · [公开标题点云](../../src/components/public-site/public-cloud.tsx#L175)

验证至少覆盖减少动态效果、离开视口、切换页面后清理、上下文恢复与加载失败后重试。现有渲染质量测试适合保护设备分级规则，生命周期仍需要从浏览器观察。 [渲染质量测试](../../tests/render-quality.test.mjs)

### 可以沿用的设计

- `storeUploadedImage` 吸收用途校验、Sharp 归一化、对象 key 和存储选择。生产 COS 与本地文件是有实际用途的两个适配器。保留这个入口，测试可以继续使用局部替身和本地文件。 [媒体实现](../../src/server/media.ts#L205) · [媒体测试](../../tests/media.test.mjs)
- `validateSiteSettings` 给调用者返回可辨识的校验结果，联系入口和社交链接规则集中，适合继续通过该接口测试。`buildDetailMetadata` 也已吸收正文语言、canonical、hreflang 和默认分享图规则。 [站点设置校验](../../src/lib/site-settings.ts#L64) · [详情元数据](../../src/lib/seo.ts#L33) · [元数据测试](../../tests/seo-metadata.test.mjs)
- `ReadingFrame` 和 `ContentTable` 让文章、作品共享实际一致的界面骨架。两个领域仍各有表、字段和发布条件，现有路由也承载不同的返回路径与展示信息。 [阅读框架](../../src/components/public-site/reading-frame.tsx#L12) · [后台表格](../../src/components/admin/content-table.tsx#L30) · [ADR 0003](../adr/0003-content-model-and-urls.md)

## 4. 从一个业务切口开始

建议从文章发布做第一个业务重构。目录示意使用现有 `src/server/`，按需引入文件。公开读取的缓存继续由查询模块管理。文章与作品各自拥有发布入口，等共同规则稳定后再共享窄接口。 [现有文章查询](../../src/server/articles.ts#L14) · [现有文章表单 Action](../../src/server/article-actions.ts#L54) · [ADR 0004](../adr/0004-data-fetching-and-caching.md)

```text
src/
  app/                         路由和页面组装，专用视图留在路由附近
  server/
    articles/
      queries.ts               公开和后台查询的领域接口
      publication.ts           文章发布、撤下和可预期的业务结果
      actions.ts               表单输入、翻译、缓存失效、跳转
  components/
    public-site/reading/       共享目录、锚点及正文渲染
    admin/                     后台表格、上传等已跨页面使用的界面
    ui/                        基础 UI
  lib/                         有清晰语义的纯函数
```

```ts
type PublishArticleResult =
  | { kind: "published"; id: string; slug: string }
  | { kind: "invalid"; fields: readonly ArticlePublicationField[] }
  | { kind: "not-found" }
  | { kind: "slug-taken" }
  | { kind: "concurrent-change" };

declare function publishArticle(
  input: PublishArticleInput,
): Promise<PublishArticleResult>;
```

这是签名草案。`PublishArticleInput` 由实际表单和已存在内容两条调用路径决定。业务模块负责保护发布约束和数据写入。Action 在相应入口检查站长权限，调用后按成功结果失效缓存或跳转，并翻译可预期失败。遇到非预期 I/O 错误时走明确的服务端错误路径，避免把数据库异常当成表单校验结果。 [Next.js 数据变更](https://nextjs.org/docs/app/getting-started/mutating-data) · [TypeScript 可辨识联合](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions)

| 顺序 | 改动 | 完成信号 |
| --- | --- | --- |
| 1 | 接回搜索和媒体的 HTTP 集成用例 | CI 运行两套代表用例，文章套件仍由数据库集成测试启动 |
| 2 | 收拢文章与作品的发布事务 | 能验证首次发布并发、保存与发布交错、冻结地址、撤下后恢复和缓存刷新 |
| 3 | 统一公开详情资格与阅读解析 | 公开条件在 HTTP 状态、详情、收录与记账中一致，目录文本与 DOM ID 对应 |
| 4 | 处理精选、访客时间与后台数据出口 | 同一规则由一个模块负责，乱序和并发写入的结果可验证 |
| 5 | 改动站点设置、卡片主入口与首页交互时深化 | 调用方可消费规范化数据和稳定章节坐标，表现与交互用例通过 |

## 5. 验证与范围

本次由父侧通过源码和代码图谱交叉核对，再由一个独立子代理做只读静态审查。核对范围覆盖公开路由、文章与作品编辑、站点设置、双语与 SEO、访客记录、媒体、首页交互、数据库和 CI。子代理查到文章 HTTP 测试由数据库集成测试间接启动，修正了仅看文件匹配得出的初步判断。图谱是导航线索，样式解析缺口已用源码补查。第三方依赖、生成代码和静态素材本体不在本次审查范围内。

本地 `pnpm lint` 通过，`pnpm test:fast` 通过 25 项。单独运行类型检查时因旧 `.next/types` 失败，重新执行 `pnpm exec next typegen` 后，`pnpm exec tsc --noEmit --incremental false` 通过。完成了测试 glob 核对及 Markdown 独立渲染验证。完整浏览器套件、数据库并发回归及生产构建尚未运行。