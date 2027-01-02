# CI and Docker browser tests

Every pull request and push to main runs three jobs in parallel. The TypeScript job audits JavaScript dependencies for high and critical advisories, then runs type checks, unit tests, and application builds. The Rust job runs formatting, Clippy, locked workspace tests, and a Twitch target and rewards fixture against a migrated PostgreSQL database. The Docker job builds the production web and worker images and runs a disposable stack with PostgreSQL. All jobs use test fixtures.

GitHub Actions caches Bun package downloads, Cargo dependencies and debug artifacts, and Docker layers. Docker Compose generates the build definition, including the same image names used by the test stack. Buildx Bake builds those targets together and keeps a separate layer cache for each service. Local Docker builds use the selected engine's own cache. [Docker layer cache documentation](https://docs.docker.com/build/cache/backends/gha/)

The Docker job applies incremental migrations, checks real PostgreSQL constraints, runs mocked-provider sign-in, permission and identity-link integration tests, then opens the application in Chromium. The sign-in fixtures check rejected owner email and existing account collisions, missing or invalid provider emails, discarded Discord and Twitch login tokens, and Viewer access to their own profile. Browser tests use the local development login and session cookie. They cover anonymous access, guided setup, invalid form submissions, secret-free RPC projections, feature controls, role mappings, channel isolation, Channel Points authorization requirements, public-page opt-in, and mobile overflow. The mobile setup journey also runs in WebKit with an iPhone 13 touch profile.

The production web container is tested with `DEV_LOGIN=true` deliberately set: production must still refuse the development endpoint and omit the development login button.

Playwright is pinned to `1.64.1`, matching `mcr.microsoft.com/playwright:v1.64.1-noble`. The official image supplies Chromium, WebKit, and their OS dependencies. Both projects run sequentially with one worker. Browser navigation to external providers is blocked; OAuth redirects are checked without following them. These checks do not authorize any Twitch or Discord account.

## Run locally

With rustup installed, run `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, and `cargo test --locked --workspace` from the repository root. The repository toolchain file selects the compiler and components for this checkout.

The Twitch PostgreSQL fixture requires a disposable database named `community_bot_twitch_fixture`. Point `DATABASE_URL` at that database and run `bun run db:migrate` from the repository root. Run the fixture against the same URL.

```sh
TWITCH_TEST_DATABASE_URL="$DATABASE_URL" cargo test --locked -p community-bot-twitch \
  rewards::tests::postgres_scopes_chat_and_atomically_recovers_rewards -- --ignored --exact
```

To check the static guide as it will appear on GitHub Pages, run `GITHUB_ACTIONS=true bun run --cwd apps/docs build`. The build checks local assets, page links and redirect targets in `apps/docs/out`. The project path is `/community-bot/`. A local build without that variable uses `/`. Both builds stay local.

The Documentation workflow publishes from `main` when the guide, its shared packages, the lockfile or its build configuration changes. The dashboard and bot workers deploy separately.

Use a dedicated Compose project and disposable credentials. The following environment file is untracked; provide the bootstrap values from `.env.example` without any real integration credentials. A fresh volume is required for the initial anonymous/public-page assertions.

On macOS, optionally create the isolated Colima profile first:

```sh
colima start --profile community-bot-test --cpu 2 --memory 3 --mount-inotify --activate=false
```

The commands below select that profile for this shell. To use an existing engine, set `DOCKER_CONTEXT` to its name from `docker context ls`. Creating the profile leaves your default Docker context in place.

Run the commands in order and stop if any build or check fails.

```sh
export DOCKER_CONTEXT=colima-community-bot-test
export COMPOSE_PROJECT_NAME=community-bot-e2e-local
export COMPOSE_FILE=compose.yaml:compose.e2e.yaml
export COMPOSE_ENV_FILES=.env.local-test
E2E_EXPECTED_REVISION="$(git rev-parse HEAD)"
export E2E_EXPECTED_REVISION
export SOURCE_COMMIT="$E2E_EXPECTED_REVISION"

docker compose --parallel 1 build migrate web production-web discord twitch e2e
docker compose up -d --wait --wait-timeout 300 web production-web
docker compose exec -T postgres psql -U community_bot -d community_bot -v ON_ERROR_STOP=1 -q -t < packages/db/tests/constraints.sql
docker compose exec -T postgres psql -U community_bot -d community_bot -v ON_ERROR_STOP=1 -q -t < packages/db/tests/features.sql
docker compose run --rm --no-deps -e ACCESS_TEST=true -e NODE_ENV=development migrate bun tests/access.integration.ts
docker compose run --rm --no-deps -e PROFILE_TEST=true -e NODE_ENV=development migrate bun tests/profile.integration.ts
docker compose run --rm --no-deps -e TARGETS_TEST=true -e NODE_ENV=development migrate bun tests/e2e/targets.integration.ts
docker compose run --rm --no-deps -e REWARDS_TEST=true -e NODE_ENV=development migrate bun tests/e2e/rewards.integration.ts
docker compose run --rm --no-deps -e REWARDS_TEST=true -e NODE_ENV=development migrate bun tests/rewards.integration.ts
docker compose up -d --wait --wait-timeout 180 discord twitch
docker compose run --rm --no-deps e2e
docker compose exec -T postgres psql -U community_bot -d community_bot -v ON_ERROR_STOP=1 -q -f - < tests/e2e/encryption.sql
```

The browser container shares the web container's network namespace so that the URL stays `http://localhost:3001`, as required by the guarded development login. No web, bot, or database ports are published by this test override. Use a different project from your normal development stack.

`SOURCE_COMMIT` supplies the revision displayed by both web images. Local builds use the working tree, so this label does not identify local edits.

Start real workers only after mocked provider fixtures finish and restore disabled settings. Keep workers paused while the reward fixture temporarily enables Channel Points with disposable credentials.

Every browser journey records video. Successful desktop, Channel Points, and mobile views attach screenshots for visual review; failures also retain screenshots and traces in `test-results/`. The HTML report is in `playwright-report/`. CI uploads these for seven days. Fixtures use disposable secrets only.

CI checks that both Rust images serve liveness, report HTTP 503 for readiness while paused, and write fresh PostgreSQL heartbeats. After browser checks, Compose Watch rebuilds both workers after a temporary edit to their shared heartbeat code. The harness verifies that both database rows contain the marker from that edit. It then restores the source, waits for both workers to remove the marker, and checks that the web containers kept running. CI also uploads the static documentation export as a seven-day `docs-preview` artifact.

The Docker job installs Compose `v5.6.0` with Docker's setup action for a consistent Watch and build environment.

After collecting results, remove only the disposable project and its database:

```sh
docker compose -p community-bot-e2e-local down --volumes --remove-orphans
```

## Manual deployment

The `Deploy to Dokploy` workflow is manual and runs only on main with its confirmation checkbox selected. It requires passing CI for that exact commit. Configure the GitHub `production` environment with required reviewers and these environment secrets:

- `DOKPLOY_URL`: the HTTPS origin of your Dokploy instance.
- `DOKPLOY_API_KEY`: a deployment API credential.
- `DOKPLOY_COMPOSE_ID`: the target Compose service ID.

Configure that Dokploy service to use this repository's main branch and `compose.yaml`. Keep Dokploy's automatic Git deployments disabled if you want GitHub's checks and manual approval to be the deployment gate. Avoid configuring a second repository webhook that bypasses the gate.

The workflow checks that main has not advanced before calling Dokploy's documented `POST /api/compose.deploy` endpoint. The endpoint takes a Compose ID and optional deployment details. Dokploy resolves the configured branch when it runs, so a concurrent update can move the deployed revision. Verify the dashboard footer against the approved commit after rollout, along with fresh worker heartbeats, HTTPS, and owner login. Use an image digest or fixed source ref when an immutable rollout or rollback is required. Check migration compatibility before restoring an older version.

This repository configuration does not create GitHub secrets, enable live deployments, or modify Dokploy.

References: [Playwright Docker](https://playwright.dev/docs/docker), [Dokploy Compose deployment API](https://docs.dokploy.com/docs/api/compose), [Dokploy auto deployment](https://docs.dokploy.com/docs/core/auto-deploy).
