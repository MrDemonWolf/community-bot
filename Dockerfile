# syntax=docker/dockerfile:1.19
FROM oven/bun:1.4.3-alpine AS manifests
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/docs/package.json apps/docs/package.json
COPY packages/api/package.json packages/api/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/twitch/package.json packages/twitch/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/env/package.json packages/env/package.json
COPY packages/ui/package.json packages/ui/package.json

FROM manifests AS installed
RUN bun install --frozen-lockfile

FROM installed AS dependencies
COPY --exclude=workers --exclude=Cargo.* --exclude=rust-toolchain.toml \
    --exclude=Dockerfile --exclude=.github . .
ENV NEXT_TELEMETRY_DISABLED=1

FROM dependencies AS migrate
CMD ["bun", "run", "db:migrate"]

FROM node:22-alpine AS web-source
WORKDIR /app
COPY --from=installed /app ./
COPY --exclude=workers --exclude=Cargo.* --exclude=rust-toolchain.toml \
    --exclude=Dockerfile --exclude=.github --exclude=tests . .
ENV NEXT_TELEMETRY_DISABLED=1

FROM web-source AS dev-web
ARG SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT
COPY --from=manifests /usr/local/bin/bun /usr/local/bin/bun
ENV NODE_ENV=development
EXPOSE 3001
WORKDIR /app/apps/web
CMD ["node", "node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "0.0.0.0", "--port", "3001"]

FROM web-source AS web-build
ARG SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT
WORKDIR /app/apps/web
# Build fixtures are public placeholders, never deployment credentials.
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build \
    BETTER_AUTH_SECRET=build-only-placeholder-at-least-32-characters \
    BETTER_AUTH_URL=http://localhost:3001 OWNER_EMAIL=build@example.invalid \
    APP_ENCRYPTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= \
    node node_modules/next/dist/bin/next build

FROM node:22-alpine AS web
WORKDIR /app
ENV NODE_ENV=production PORT=3001 HOSTNAME=0.0.0.0
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3001
CMD ["node", "apps/web/server.js"]

FROM mcr.microsoft.com/playwright:v1.64.1-noble AS e2e
WORKDIR /app
# The browser runner needs only Playwright, not the application dependency tree.
COPY --from=installed /app/node_modules/.bun/@playwright+test@1.64.1/node_modules/@playwright/test ./node_modules/@playwright/test
COPY --from=installed /app/node_modules/.bun/playwright@1.64.1/node_modules/playwright ./node_modules/playwright
COPY --from=installed /app/node_modules/.bun/playwright-core@1.64.1/node_modules/playwright-core ./node_modules/playwright-core
COPY package.json ./
COPY tests/e2e ./tests/e2e
ENV CI=true
CMD ["node", "node_modules/@playwright/test/cli.js", "test", "--config=tests/e2e/playwright.config.ts"]

# Match rust-toolchain.toml. Keep compiled dependencies in an exportable layer.
FROM rust:1.99.0-bookworm AS rust-dependencies
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY workers/common/Cargo.toml workers/common/Cargo.toml
COPY workers/discord/Cargo.toml workers/discord/Cargo.toml
COPY workers/twitch/Cargo.toml workers/twitch/Cargo.toml
ARG CARGO_BUILD_JOBS=2
RUN mkdir -p workers/common/src workers/discord/src workers/twitch/src \
    && touch workers/common/src/lib.rs \
    && printf 'fn main() {}\n' | tee workers/discord/src/main.rs > workers/twitch/src/main.rs \
    && cargo build --release --locked --jobs "$CARGO_BUILD_JOBS" --bin community-bot-discord --bin community-bot-twitch \
    && cargo clean --release -p community-bot-worker -p community-bot-discord -p community-bot-twitch

FROM rust-dependencies AS rust-build
COPY workers/ ./workers/
RUN cargo build --release --locked --jobs "$CARGO_BUILD_JOBS" --bin community-bot-discord --bin community-bot-twitch \
    && install -sD target/release/community-bot-discord /out/community-bot-discord \
    && install -sD target/release/community-bot-twitch /out/community-bot-twitch

FROM debian:bookworm-slim AS worker-runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
ENV PORT=3003
USER 65534:65534
STOPSIGNAL SIGTERM

FROM worker-runtime AS discord
COPY --from=rust-build /out/community-bot-discord /usr/local/bin/community-bot-discord
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s CMD ["curl", "--fail", "--silent", "--max-time", "4", "http://127.0.0.1:3003/healthz"]
CMD ["community-bot-discord"]

FROM worker-runtime AS twitch
COPY --from=rust-build /out/community-bot-twitch /usr/local/bin/community-bot-twitch
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s CMD ["curl", "--fail", "--silent", "--max-time", "4", "http://127.0.0.1:3003/health"]
CMD ["community-bot-twitch"]
