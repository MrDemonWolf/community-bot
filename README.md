# Community Bot - Discord and Twitch for One Creator

Community Bot brings Twitch chat, Discord announcements and Channel Points
into one Next.js dashboard for one community. Two Rust workers share a
PostgreSQL database. Run one worker per platform, even with multiple channels.

## Features

- **Primary Twitch channel.** Connect the creator and a separate bot.
  Manage chat, live timers, optional Channel Points, role checks and the
  public channel page. Keep Fossabot running with distinct command names.
- **Additional Twitch channels.** The owner adds up to nine channel logins
  in **Settings → Twitch channels**. Each broadcaster authorizes the bot.
  Enable channels separately and choose a channel when editing commands
  or timers. Each has its own mute control.
- **Discord.** Invite the same bot to each server. Enable each destination
  in **Settings → Discord announcements** for primary Twitch go-live posts
  without role mentions. Presence applies to the bot across servers.
- **Accounts.** Viewers can sign in with Google or, when enabled, Discord
  or Twitch. Google and Discord must confirm a verified email. Twitch
  must return an email for the account in its authenticated user response.
  Viewers can link accounts but have no bot controls. The owner manages
  credentials, connections and Admin appointments. Admins operate the
  assigned platforms and manage Mod access. Twitch Mods can mute replies
  and handle the redemption queue.

## Getting Started

For the guide that matches this checkout, run `bun install --frozen-lockfile`
and `bun run dev:docs`, then open [localhost:3004](http://localhost:3004).
The [published guide](https://mrdemonwolf.github.io/community-bot/) covers
the previous release until the revised guide is published.

You can try the dashboard locally with a running Docker engine and
Docker Compose.

1. Clone the repo and create a local settings file. Keep an existing
   `.env` if you already have one.

   ```bash
   git clone https://github.com/MrDemonWolf/community-bot.git
   cd community-bot
   if [ ! -e .env ]; then cp .env.example .env; fi
   ```

2. Generate three separate secrets.

   ```bash
   openssl rand -hex 32
   openssl rand -hex 32
   openssl rand -base64 32
   ```

   In `.env`, put the first value in `POSTGRES_PASSWORD` and in the
   password portion of `DATABASE_URL`. Put the second in
   `BETTER_AUTH_SECRET` and the third in `APP_ENCRYPTION_KEY`. Set
   `OWNER_EMAIL` to your email and `DEV_LOGIN=true`. Keep
   `NODE_ENV=development` and `BETTER_AUTH_URL=http://localhost:3001`.

3. Start the local stack. Compose runs the database migration for you.

   ```bash
   docker compose -f compose.yaml -f compose.dev.yaml up --build -d
   ```

4. Open [localhost:3001](http://localhost:3001) and choose
   **Enter development workspace**. Connect either platform, choose
   **Join**, and look for a fresh connected heartbeat.

**First installation?** Start with an empty
PostgreSQL database. The initial migration expects the new schema to start
from scratch. Leave the previous live database, backups and keys untouched.

**Going to production?** Use `compose.yaml`, HTTPS, Google OAuth, and
a verified `OWNER_EMAIL`. Set `DEV_LOGIN=false`. Run one replica of
each bot worker. Keep `.env` private and back up the PostgreSQL
database, `APP_ENCRYPTION_KEY`, and `BETTER_AUTH_SECRET` securely.
Restoring encrypted integration credentials requires the original
encryption key. Configure `LEGAL_OPERATOR_NAME` and `LEGAL_CONTACT_EMAIL`
and review the signed-out `/privacy` and `/terms` pages against the
[launch checklist](docs/legal-review.md) before opening sign-in.
[Dokploy deployment guide](http://localhost:3004/dokploy/)

## Usage

### Optional Viewer sign-in

The owner always signs in with Google. To offer other sign-in methods,
set the matching pair in the private web environment. Register each
callback under your HTTPS dashboard origin in the corresponding login app.

| Provider | Private web settings | Callback path |
| --- | --- | --- |
| Discord | `DISCORD_LOGIN_CLIENT_ID`, `DISCORD_LOGIN_CLIENT_SECRET` | `/api/auth/callback/discord` |
| Twitch | `TWITCH_LOGIN_CLIENT_ID`, `TWITCH_LOGIN_CLIENT_SECRET` | `/api/auth/callback/twitch` |

Use separate login applications from the bot connections. Keep using the
provider you signed up with. Matching email addresses never merge accounts.
In **My accounts** (`/access`), viewers can set their account picture
and link personal identities for role checks, even if they used the same
provider to sign in. Staff tools appear only when a workspace grant applies.

### Twitch authorization

Connect the primary broadcaster with `channel:bot` and the bot account
with `user:bot`, `user:read:chat` and `user:write:chat`. If you already
connected these accounts in an earlier local build, reconnect **both**
under **Settings → Twitch connection**, then choose **Join** again.
During Shared Chat, the bot sends replies, timers and reward messages
only to the channel they belong to.

### Chat commands

The Twitch prefix is configurable. Discord uses guild-scoped slash
commands. The uptime feature switch is independent for each platform.

| Twitch | Discord | Result |
| --- | --- | --- |
| `!uptime`, `!botuptime` | `/uptime`, `/botuptime` | Bot process uptime |
| `!serveruptime` | `/serveruptime` | OS-reported host uptime |
| `!streamuptime` | `/streamuptime` | Current stream duration, or offline |
| `!commands` | `/commands` | Available commands |

These built-ins run in the primary Twitch channel and enabled Discord
servers. Stream uptime follows the primary broadcaster. Secondary Twitch
channels have custom commands and live timers. Cooldowns are per channel.

### Connect another Twitch channel

1. Register `/api/twitch/channel/callback` on your dashboard origin in
   the same Twitch application. Keep `/api/twitch/callback` for the
   primary creator and bot.
2. As owner, add the channel login and choose **Copy authorization link**.
   Send the dashboard-generated `/api/twitch/channel/<id>` link to its
   broadcaster. They sign in and approve `channel:bot` with the matching
   Twitch account. This grants no staff permissions.
3. Choose **Enable channel** after authorization. Test one unique reply
   while the bot is joined. **Remove channel** deletes that channel’s
   commands and timers. Use **Pause channel** to keep them.

### Dashboard tools

- **Features → Commands or Timers.** The owner and admins with Twitch
  access can create a command such as `!schedule` or schedule a reminder
  for live streams. Turn on each item when it’s ready.
  [Commands and timers](http://localhost:3004/chat/)
- **Settings → Preferences → Bot name source.** Automatic uses the
  Twitch bot name first, then the verified Discord bot name, then
  **Community Bot**. You can also choose a platform or enter a custom
  name. The setting controls the dashboard and optional public page.
  Chat messages come from each connected bot account.
- **Overview.** Use **Join** to connect, **Leave** to pause the
  connection, or **Mute replies** to keep Twitch listening while
  suppressing chat messages. A fresh heartbeat confirms the connection.
- **Rewards.** Twitch Affiliates and Partners can authorize managed
  Channel Points. Editing rewards and handling redemptions in the
  dashboard applies to rewards created by Community Bot.
  [Staff access, rewards, and PWA](http://localhost:3004/features/)

## Tech Stack

| Layer | Technology |
| --- | --- |
| Dashboard and docs | Next.js 16, React 19, TypeScript |
| Styling | Tailwind CSS 4 and shared UI styles |
| API and data fetching | tRPC 11 and TanStack Query |
| Authentication | Better Auth 1.7, Google and optional Discord or Twitch sign-in |
| Database | PostgreSQL 17 and Drizzle ORM |
| Discord worker | Rust, Twilight Gateway and HTTP |
| Twitch worker | Rust, EventSub WebSockets and Helix |
| Tooling | Bun 1.4.3, Turborepo, and Playwright |
| Deployment | Docker Compose, Dokploy, and GitHub Actions |

## Development

### Prerequisites

- Git, Bun 1.4.3, and Node.js 22. For native workers, use rustup with
  [Rust 1.99.0](rust-toolchain.toml). Run `rustup show active-toolchain`
  at the repository root to check the selected version.
- Docker Compose and a running Docker engine for the container setup.
  Native apps need PostgreSQL reachable through `DATABASE_URL`.

### Setup

1. Install dependencies with `bun install --frozen-lockfile`.
2. Use the local `.env` from Getting Started. Follow the local guide
   for Docker or native startup. The worker scripts load `.env`.
   Set its database URL to a PostgreSQL address reachable from your
   terminal when running the workers natively.
   [Local development guide](http://localhost:3004/local/)

### Development Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev:web` | Dashboard on port 3001 |
| `bun run dev:discord` | Discord worker with health probes on port 3003 |
| `bun run dev:twitch` | Twitch worker with health probes on port 3005 |
| `bun run dev:docs` | Docs on port 3004 |
| `bun run check-types` | Workspace TypeScript checks |
| `bun run test` | Bun tests |
| `cargo test --locked --workspace` | Rust worker tests |
| `bun run build` | Web and workspace builds |
| `bun run db:migrate` | Apply committed PostgreSQL migrations |

### Code Quality

CI covers TypeScript, Bun and Rust checks, PostgreSQL, Playwright,
and Docker builds. [CI/CD documentation](docs/ci.md)

## Project Structure

```text
apps/
  web/          # Dashboard, onboarding, public page, and PWA
  docs/         # Public documentation website
workers/
  common/       # Shared Rust worker infrastructure
  discord/      # Gateway, presence, slash commands and announcements
  twitch/       # EventSub, Helix, commands, timers and redemptions
packages/
  api/          # Validated operations and platform permission checks
  auth/         # Provider sign-in and guarded local login
  core/         # Shared features, commands, permissions, and validators
  twitch/       # Server-side Twitch creator authorization
  db/           # PostgreSQL schema, migrations, and encrypted credentials
  env/          # Environment validation
  ui/           # Shared Tailwind styles
  config/       # Shared TypeScript configuration
docs/           # Architecture, design, staff permissions, and CI/CD
tests/          # Integration and browser journeys
compose.yaml    # Production services
compose.dev.yaml # Local development override
Dockerfile      # Separate build targets for each service
```

## License

[![GitHub license](https://img.shields.io/github/license/MrDemonWolf/community-bot.svg?style=for-the-badge&logo=github)](LICENSE)

Licensed under the [MIT License](LICENSE), copyright 2026 MrDemonWolf, Inc.

Bundled Montserrat, Roboto, and JetBrains Mono fonts retain their [SIL Open Font License notices](packages/ui/src/fonts).

## Contact

- Discord · [Join my server](https://mrdwolf.net/discord)
- GitHub · [Issues](https://github.com/MrDemonWolf/community-bot/issues)
- Website · [MrDemonWolf](https://www.mrdemonwolf.com)

Made with love by [MrDemonWolf, Inc.](https://www.mrdemonwolf.com)
