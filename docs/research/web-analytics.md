# 国内外访问的网站如何选分析工具

调研日期为 2026-12-08（UTC）。本站面向中国大陆与海外访客，服务器位于硅谷。首版访问分析需要回答访客从哪里来、哪些文章和作品被浏览、哪些作品获得外链点击。站长希望直接使用成熟工具的看板，公开页面采用无 Cookie 的统计。

## 建议

先用 **Umami Cloud Hobby + 现有 Caddy 同域反向代理**。官方脚本和事件上报都走本站域名，由硅谷 VPS 转发至 Umami Cloud。采集、存储和看板由 Umami 提供，站点只接入官方脚本并为作品外链标注事件。Hobby 当前免费，每月包含 10 万个事件，保留 6 个月数据。访问量接近免费额度、需要更久的历史或希望统计数据留在自己的 VPS 时，再评估升级或自托管。 [官方代理说明](https://docs.umami.is/docs/bypass-ad-blockers) · [Umami 定价](https://umami.is/pricing)

## 方案比较

| 方案 | 大陆访客的采集路径 | 能力和成本 |
| --- | --- | --- |
| 浏览器直连 GA4 | 访客浏览器需要连接 Google 的采集服务。GreatFire 对 `www.google-analytics.com/g/collect` 的最新公开测试显示发生过干扰，样本有限。 | 有现成报表，增强型衡量可自动记录外链点击。默认以 `_ga` Cookie 保存客户端标识，可通过 Consent Mode 关闭分析存储。 |
| 浏览器直连 Umami Cloud | 浏览器直连 Umami 的脚本域名和采集网关。GreatFire 对 Umami 部分地址也记录了间歇性问题。 | 接入工作量最低，有现成看板和自定义事件。Hobby 有用量和数据保留期限。 |
| Caddy 转发到 Umami Cloud | 浏览器只访问本站域名，由 VPS 请求 Umami 的脚本和上报网关。大陆侧少一条跨域直连依赖，仍依赖网站本身可达及 VPS 到 Umami 的连接。 | 增加两条 Caddy 转发规则，沿用云端看板和存储。Hobby 用量和数据保留期限仍适用。 |
| 在现有 VPS 自托管 Umami | 浏览器同样走本站域名，由 Caddy 转发到本机 Umami。 | 可使用官方 Docker 镜像与 PostgreSQL。自行管理版本、备份、恢复、容量和数据保留，分析负载与网站共享 VPS 资源。 |

GA4 同样可以走服务端。Google 的官方方案需要创建 Tag Manager 服务端容器并部署标签服务器。本站现阶段需要的是基础流量和作品外链统计，Umami Cloud 已提供适配的同域代理入口和看板，所需部署组件更少。 [GA4 默认收集](https://support.google.com/analytics/answer/11593727?hl=en) · [GA4 外链点击](https://support.google.com/analytics/answer/9216061?hl=en) · [Google 服务端标记](https://developers.google.com/tag-platform/tag-manager/server-side/overview) · [Umami 自托管安装](https://docs.umami.is/docs/install)

## 本站接入与验证

- 生产配置已经用 Caddy 把网站流量转发到 Next.js。可在 Caddy 为官方脚本和采集请求分别加一条规则，设置追踪脚本的上报地址为本站，且只转发指定脚本路径和采集路径。 [Caddy 配置](../../caddy/Caddyfile) · [生产 Compose 配置](../../compose.prod.yaml) · [Caddy 反向代理文档](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) · [Umami 代理说明](https://docs.umami.is/docs/bypass-ad-blockers)
- 在公开页面记录浏览和来源，排除网址查询参数。作品外链记录作品 slug，便于在看板里按作品筛选。保持无 Cookie 的配置，事件属性只传业务标识。Umami Cloud 可短暂处理 IP 和浏览器信息来计算访客统计和粗略位置，标准分析记录里没有原始 IP 字段。核对 Caddy 的转发头和看板中的访客地理位置，避免把 VPS 的位置误当成访客所在地。 [追踪配置](https://docs.umami.is/docs/tracker-configuration) · [事件文档](https://docs.umami.is/docs/track-events) · [指标定义](https://docs.umami.is/docs/metric-definitions) · [隐私说明](https://umami.is/privacy)
- 如果改选自托管，优先为 Umami 单独建库和角色。现有备份脚本只导出 `$POSTGRES_DB`，新增的数据库需要自己的备份和恢复验证。硅谷 VPS 的实际资源余量尚未测量。 [现有备份脚本](../../scripts/backup-postgres.sh)
- 上线时从大陆和海外网络各打开一篇文章、点击一次作品外链，确认浏览器加载和上报都走本站域名，并在看板核对页面浏览、来源和作品事件。GreatFire 的数据只覆盖其探测路径，其中 GA4 采集路径的近期结论只有一次有效探测。本次未对本站做跨境端到端试验，也未测量 VPS 到 Umami 网关的延迟。 [GreatFire 的 GA4 采集路径探测](https://en.greatfire.org/https/www.google-analytics.com/g/collect) · [GreatFire 的 Umami 域名探测](https://en.greatfire.org/domain/umami.is)
- SEO 继续使用 Google Search Console 查看收录和 Google 搜索曝光、点击。Umami 用于看进站后的行为，也能观察带有可识别来源的 AI 引荐访问。 [Google Search Central 指南](https://developers.google.com/search/docs/monitor-debug/google-analytics-search-console)
