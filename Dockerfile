FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

FROM base AS deps
WORKDIR /app
# 先复制 Prisma 配置，让 install 期间的 prisma generate 能找到 schema。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma7.config.ts ./
RUN pnpm install --frozen-lockfile

FROM deps AS migrate
COPY prisma/migrations ./prisma/migrations
COPY prisma/initialize-site.sql ./prisma/initialize-site.sql
COPY scripts/validate-production-database.mjs scripts/owner-password.mjs scripts/cleanup-legacy-visitors.mjs scripts/cos-backup.mjs ./scripts/
CMD ["sh", "-ec", "node scripts/validate-production-database.mjs && pnpm exec prisma migrate deploy && pnpm exec prisma db execute --file prisma/initialize-site.sql"]

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# 图片优化主机白名单在构建期写入 next.config，需要媒体基址参与构建。
ARG MEDIA_PUBLIC_BASE_URL=""
ENV MEDIA_PUBLIC_BASE_URL=$MEDIA_PUBLIC_BASE_URL
RUN --mount=type=secret,id=next_server_actions_encryption_key,required=true NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/next_server_actions_encryption_key)" pnpm build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 --ingroup nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
