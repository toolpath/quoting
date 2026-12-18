# syntax=docker/dockerfile:1
# The quoting app as one image: the built browser app, served by its Hono API server. The server
# stays TypeScript at runtime (tsx runs it), and the same image runs the migrations:
#
#   node_modules/.bin/tsx server/data/migrate.ts
#
# Build it with `docker compose build` here (compose.yaml), or by hand in this folder:
#
#   docker build --tag toolpath-quoting .
#
# The @toolpath packages come from npm at the versions pnpm-lock.yaml names, so the build needs no
# credentials.
ARG NODE_VERSION=24

# --- base: node, with pnpm at the version package.json names ---
FROM node:${NODE_VERSION}-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# --- deps: only what the server runs with ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- build: every dependency, then the browser app ---
FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# --- prod: the server's source, its dependencies and the built browser app, as an unprivileged user ---
FROM node:${NODE_VERSION}-slim AS prod
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules node_modules
COPY package.json tsconfig.json ./
COPY server server
COPY src src
# The client bundle the server serves (`server/serve.ts`).
COPY --from=build /app/dist dist
# tsx reads the decorator settings from tsconfig.json, and the entities crash at import without
# them: an image that lost them fails here and not at its first start.
RUN node_modules/.bin/tsx -e "import('./server/data/entities/workspace.ts')"
# Where the `fs` storage driver keeps its files, unless STORAGE_LOCAL_DIR says otherwise. Mount a
# volume here.
ENV STORAGE_LOCAL_DIR=/data
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
CMD ["node_modules/.bin/tsx", "server/prod.ts"]
