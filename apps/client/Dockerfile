# AZURE-HOST-001. Next.js client for App Service. Build context: repo root.
#   docker build -f apps/client/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_URL=https://<backend> -t client .
# NEXT_PUBLIC_API_URL is inlined into the browser bundle at build time, so it
# is a build argument, not an App Service setting.

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /repo

FROM base AS build
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch
COPY . .
RUN test -n "$NEXT_PUBLIC_API_URL" \
    && pnpm install --offline --frozen-lockfile --filter "client..." \
    && pnpm --filter client build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
# output: 'standalone' traces the monorepo, so server.js sits under the app's
# own path inside the standalone folder.
COPY --from=build --chown=node:node /repo/apps/client/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/client/.next/static ./apps/client/.next/static
COPY --from=build --chown=node:node /repo/apps/client/public ./apps/client/public
USER node
EXPOSE 3000
CMD ["node", "apps/client/server.js"]
