# AZURE-HOST-001. NestJS backend for App Service. Build context: repo root.
#   docker build -f apps/backend/Dockerfile -t backend .
# The same image runs Prisma migrations (Container Apps ops job), so the
# Prisma CLI and the migrations folder ship with it.

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /repo

FROM base AS build
# Lockfile first: `pnpm fetch` caches the store until the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile --filter "backend..." \
    && pnpm --filter @softsensor/prisma --filter @softsensor/common build \
    && pnpm --filter backend build \
    # pnpm 10 skips dependency build scripts; the migration engine is fetched
    # here so `prisma migrate deploy` needs no download at run time.
    && cd packages/prisma && pnpm exec prisma --version

FROM base AS runtime
ENV NODE_ENV=production \
    SERVER_PORT=4000
COPY --from=build --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/backend
EXPOSE 4000
CMD ["node", "dist/main"]
