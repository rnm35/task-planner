# syntax=docker/dockerfile:1
# Build from the repo root:  docker build -f apps/web/Dockerfile .

FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @taskplanner/web...
COPY packages/shared packages/shared
COPY apps/web apps/web
# Defaults to same-origin /api/v1, which nginx below proxies to the API container.
ARG VITE_API_URL=
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @taskplanner/web build

# NGINX's own non-root variant of the official image: same entrypoint (including the template
# substitution below), but nginx runs as an unprivileged user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY apps/web/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
# Where /api is proxied to; override per environment (see nginx.conf.template).
ENV API_UPSTREAM=api:3000
EXPOSE 8080
