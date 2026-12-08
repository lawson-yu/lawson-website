# 用 better-auth 做站长密码和 Google 登录，访客记录按内容类型分表

本历史决策已由 [0009](0009-owner-auth-and-analytics.md) 取代；以下描述保留当时的设计。

登录用 `better-auth`（锁 1.7.x）。站长通过服务器命令初始化或重设邮箱密码，公开注册和在线密码重设关闭；后台仍以已验证邮箱和站长白名单授权。过渡期间保留 Google 登录，直到站长密码登录在生产通过验收；是否关闭 Google 登录由后续工单决定。账号相关的四张表由 CLI 生成进本仓库的 `schema.prisma`，迁移仍走 `prisma migrate`。站长账号与访客账号共用 `user` 表，邮箱命中白名单的账号可进入后台。会话存数据库（默认 7 天），`signOut` 删会话行，可服务端吊销。

访客记录分 `ArticleVisit` 与 `ProjectVisit` 两张表，各自 `unique(visitorId, articleId/projectId)`，字段为首次访问时间、最近访问时间与次数。写入发生在详情页客户端挂载时调用 Server Action——在 Server Component 渲染时写库会被预取与缓存重复计数。访问记录当时按保留期限定期清理。后台提供「删除该访客」，级联删除账号与全部访问记录。

## 考虑过的替代方案

- **`next-auth` / Auth.js**：v5 已 beta 四年未定版，Auth.js 项目并入 Better Auth；其 Prisma adapter 硬引用 `@prisma/client` 类型，在本项目的 Prisma 7 + 自定义 client output 下编译失败。
- **手写 OAuth（`arctic` + `iron-session`）**：`arctic` 已被作者废弃并在 npm 标记 deprecated；`iron-session` 只能做无状态加密 cookie，无法服务端吊销会话。
- **单张 `Visit` + `targetType`/`targetId`**：失去外键约束与级联。
- **单张 `Visit` + 两个可空外键**：需要 CHECK 约束保证恰好一个非空，而 Prisma 不支持 CHECK，得手写迁移 SQL。

## 后果

- Prisma 必须钉在 7：better-auth 的 adapter 不支持 Prisma 8。
- `user.email` 有唯一约束；将来补 GitHub 登录只是加一个 provider 配置块，不改数据结构。
- `verification` 表由 better-auth 的账号结构提供；当前不开放在线密码重设。
- Google 在中国大陆网络下可能不可达：未登录访客必须能正常读文章，登录只是可选路径。
