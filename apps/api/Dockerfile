# syntax=docker/dockerfile:1
# Build from the repo root:  docker build -f apps/api/Dockerfile .

FROM node:25-alpine AS base
RUN corepack enable
WORKDIR /repo

# --- build: install workspace deps, bundle the API (shared package is bundled in) -------------
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @taskplanner/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @taskplanner/api build \
 && pnpm --filter @taskplanner/api deploy --prod --legacy /out

# --- runtime: production dependencies + bundle only, non-root ---------------------------------
FROM node:25-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /repo/apps/api/dist ./dist
USER node
EXPOSE 3000
# `node dist/migrate.js` applies migrations; run it as a release step before starting new instances.
CMD ["node", "dist/server.js"]
