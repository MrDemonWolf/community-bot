# Community Bot - Discord and Twitch for One Creator

Community Bot is a self-hosted bot and web dashboard for one streamer or
creator. Connect your Discord and Twitch bot accounts to manage chat,
Channel Points, and staff access from one place.

[Read the Community Bot guides](https://mrdemonwolf.github.io/community-bot/)

## Features

- **Twitch chat.** Create custom replies and live-only timers. New commands
  and timers default to paused. Run them alongside Fossabot by using
  distinct command names and reminders.
- **Channel Points.** Create managed rewards, configure chat responses,
  and fulfill or refund redemptions.
- **Discord presence and uptime.** Set your bot’s status and activity.
  Built-in uptime commands work in Twitch chat and Discord.
- **Platform-scoped staff access.** Map existing Twitch and Discord
  roles to dashboard permissions. VIP and subscriber roles grant no
  admin access.
- **Private dashboard.** Sign in with Google, install the dashboard as
  a mobile PWA, and opt in to a public channel page.

## Getting Started

[Local setup](https://mrdemonwolf.github.io/community-bot/local/) ·
[Dokploy deployment](https://mrdemonwolf.github.io/community-bot/dokploy/) ·
[Discord setup](https://mrdemonwolf.github.io/community-bot/discord/) ·
[Twitch setup](https://mrdemonwolf.github.io/community-bot/twitch/)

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

**Migrating from the former Supabase version?** Start with an empty
PostgreSQL database. The initial migration expects the new schema to start
from scratch. Keep a backup of the old database and make an explicit plan
to move any data you need.

**Going to production?** Use `compose.yaml`, HTTPS, Google OAuth, and
a verified `OWNER_EMAIL`. Set `DEV_LOGIN=false`. Run one replica of
each bot worker. Keep `.env` private and back up the PostgreSQL
database, `APP_ENCRYPTION_KEY`, and `BETTER_AUTH_SECRET` securely.
Restoring encrypted integration credentials requires the original
encryption key. [Dokploy deployment guide](https://mrdemonwolf.github.io/community-bot/dokploy/)

## Usage

### Chat commands

The Twitch prefix is configurable. Discord uses guild-scoped slash
commands. The uptime feature switch is independent for each platform.

| Twitch | Discord | Result |
| --- | --- | --- |
| `!uptime`, `!botuptime` | `/uptime`, `/botuptime` | Bot process uptime |
| `!serveruptime` | `/serveruptime` | OS-reported host uptime |
| `!streamuptime` | `/streamuptime` | Current stream duration, or offline |
| `!commands` | `/commands` | Available commands |

Replies have a cooldown. The Twitch worker uses EventSub to listen
for chat messages.

### Dashboard tools

- **Features → Commands or Timers.** The owner and admins with Twitch
  access can create a command such as `!schedule` or schedule a reminder
  for live streams. Turn on each item when it’s ready.
  [Commands and timers](https://mrdemonwolf.github.io/community-bot/chat/)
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
  [Staff access, rewards, and PWA](https://mrdemonwolf.github.io/community-bot/features/)

## Tech Stack

| Layer | Technology |
| --- | --- |
| Dashboard and docs | Next.js 16, React 19, TypeScript |
| Styling | Tailwind CSS 4 and shared UI styles |
| API and data fetching | tRPC 11 and TanStack Query |
| Authentication | Better Auth 1.6.11 and Google OAuth |
| Database | PostgreSQL 17 and Drizzle ORM |
| Discord | discord.js 14.27.0 |
| Twitch | Twurple 8.2.0, EventSub WebSockets, and Helix |
| Tooling | Bun 1.4.3, Turborepo, and Playwright |
| Deployment | Docker Compose, Dokploy, and GitHub Actions |

## Development

### Prerequisites

- Git, Bun 1.4.3, and Node.js 22.
- Docker Compose and a running Docker engine for the container setup.
  Native apps need PostgreSQL reachable through `DATABASE_URL`.

### Setup

1. Install dependencies with `bun install --frozen-lockfile`.
2. Use the local `.env` from Getting Started. Follow the local guide
   for Compose Watch or running the apps natively.
   [Local development guide](https://mrdemonwolf.github.io/community-bot/local/)

### Development Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev:web` | Dashboard on port 3001 |
| `bun run dev:discord` | Discord worker in watch mode |
| `bun run dev:twitch` | Twitch worker in watch mode |
| `bun run dev:docs` | Docs on port 3004 |
| `bun run check-types` | Workspace TypeScript checks |
| `bun run test` | Bun tests |
| `bun run build` | Production builds |
| `bun run db:migrate` | Apply committed PostgreSQL migrations |

### Code Quality

CI runs type checks, Bun tests, PostgreSQL integration checks, Playwright,
and Docker builds. [CI/CD documentation](docs/ci.md)

## Project Structure

```text
apps/
  web/          # Dashboard, onboarding, public page, and PWA
  discord/      # Discord Gateway, presence, and slash command adapter
  twitch/       # Twitch EventSub, Helix, and redemption adapter
  docs/         # Public documentation website
packages/
  api/          # Validated operations and platform permission checks
  auth/         # Google sessions and guarded local login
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
