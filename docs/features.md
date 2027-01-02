# Shared features

Community Bot runs one creator workspace. The Next.js dashboard configures built-in features. Two Rust workers perform platform actions. It does not download or execute uploaded plugins.

## Where code belongs

| Location | Responsibility |
| --- | --- |
| `packages/core` | Client-safe feature catalog, configuration validators, commands, capability rules, reward templates |
| `packages/db` | Drizzle schema and migrations, identity proofs, encrypted credentials and dashboard queries |
| `packages/twitch` | Dashboard-side creator authorization and Twitch API access |
| `packages/api` | Validated dashboard operations and server-side permission checks |
| `workers/common` | Shared Rust infrastructure, credential decryption and worker leases |
| `workers/twitch`, `workers/discord` | Rust provider connections, event handling, delivery and health |
| `apps/web` | Configure the same feature definitions and display their state |

Drizzle owns the PostgreSQL schema. The Rust binaries read it through SQLx. Keep the TypeScript catalog, public command list and worker command names in sync when changing a command. Test the behavior on both platforms.

## Accounts and destinations

- A Viewer can manage their profile picture and linked identities at `/access` after signing in. Google and Discord must report a verified email. Twitch must return a valid email for the account in the authenticated user response. The owner controls integration secrets, connections, role checks and Admin appointments. Assign both platform scopes for a community-wide Admin. Admins manage same-platform Mod mappings and features. Twitch Mods can mute replies and handle redemptions. Additional channels and guilds do not become sources of staff access.
- Register `/api/auth/callback/google` for Google sign-in and `/api/auth/callback/discord` or `/api/auth/callback/twitch` for optional Viewer sign-in. Register `/api/identity/callback/twitch` and `/api/identity/callback/discord` for personal links, and `/api/twitch/callback` for the primary broadcaster and bot. Use the full dashboard origin for each redirect.
- The primary broadcaster grants `channel:bot`. Enabling staff checks adds `moderation:read`, `channel:read:vips` and `channel:read:subscriptions`. Channel Points adds `channel:manage:redemptions`. The bot grants `user:read:chat`, `user:write:chat` and `user:bot`. Reconnect both accounts on older local installations, then join again.
- For each additional Twitch channel, the owner adds its login and sends the generated `/api/twitch/channel/<id>` link. The signed-in broadcaster approves `channel:bot`. The separate `/api/twitch/channel/callback` verifies the session, state, app, scope and Twitch account ID before recording authorization. Enable the channel separately. The callback does not persist the secondary broadcaster’s exchanged token.
- One Discord bot uses the same presence across servers. Enable servers and opt individual text or announcement channels into primary Twitch go-live posts. The worker checks the current application, server, destination and a fresh matching live stream. It claims the stream ID per destination before sending without mentions. An uncertain send may leave a missing post, so check Discord before intervening.

## Twitch commands and timers

Migration `0005_twitch_chat` adds replies and timers. Migration `0007_platform_targets` keeps primary rows separate from secondary channels. Removing a secondary channel also removes its chat items. The creator and admins with Twitch `features:manage` can change them in **Features**. Saves and deletes check the version the editor opened. Commands reserve all built-in names, use the workspace prefix and share the channel cooldown. Their switches work independently of the uptime switch. The public page lists enabled primary commands. Twitch built-ins, including `!commands`, run only in the primary channel. Secondary channels have their own custom replies and live timers. Discord keeps its built-in slash commands.

Shared Chat has two separate checks. The worker ignores incoming commands mirrored from another broadcaster. For both primary and secondary channels it sends chat through an app access token with `for_source_only=true`, including timers and primary reward replies. A user token cannot enforce this destination restriction. [Twitch Send Chat Message](https://dev.twitch.tv/docs/api/reference/chat#send-chat-message)

The single Twitch worker checks timers alongside each live status check, about every 30 seconds. An enabled timer waits one full interval after the worker sees a live stream or a change. Mute, leave, confirmed offline status, restart and a new stream reset the countdown. Unknown stream status pauses sends. The worker takes the earliest due timer, spaces posts at least one minute apart and skips missed or uncertain deliveries. Run one Twitch replica. A PostgreSQL advisory lock limits active workers to one per platform.

## Add a feature

1. Add its metadata and strict configuration schema in `packages/core/src/features.ts`.
2. Select its supported platforms and required capability. Choose the smallest scope.
3. Store configuration with a platform-qualified ID such as `twitch.uptime`. A Twitch setting must not change Discord behavior.
4. Add a validated server operation when the feature changes data. Check capabilities again in that operation.
5. Implement provider actions in the appropriate Rust worker. Add any schema change through Drizzle first.
6. Add a focused test for the behavior and a browser journey if it introduces a dashboard flow.

Changing a role's permission does not grant the bot new native permissions. Twitch scopes, Discord server permissions, the signed-in person's mapped role, and the feature switch must all allow the action.

## Communication between apps

The dashboard calls tRPC in `apps/web`. Validated operations update PostgreSQL. Each bot reads desired settings every five seconds and writes a heartbeat. The browser never receives bot credentials or calls a worker control port. Workers start and stop independently.

```mermaid
flowchart LR
  UI[Next.js dashboard] --> API[tRPC and capability checks]
  API --> DB[(PostgreSQL)]
  Discord[Discord worker] <--> DB
  Twitch[Twitch worker] <--> DB
```

For a future feature such as announcing a Twitch redemption in Discord, add a durable action row containing its event ID, destination, validated payload, state, and result. The destination worker must atomically claim the row, check the feature and destination permissions again, and record delivery. Reusing the redemption claim pattern avoids calling one bot directly from the other. This general cross-platform action table is a future extension, not an implemented message bridge.

PostgreSQL `LISTEN`/`NOTIFY` can later wake a worker sooner. Keep the action in a table and retain periodic recovery reads: notifications alone are not durable jobs. No Redis or extra message broker is needed for this single-creator workload. [PostgreSQL notification documentation](https://www.postgresql.org/docs/17/sql-notify.html)

gRPC remains an option for separately deployed services in other languages. The dashboard already uses tRPC and the workers coordinate through PostgreSQL. Browser gRPC uses a separate web transport; the official quickstart also configures a proxy. Adding that transport has no current feature benefit here. [gRPC-Web quickstart](https://grpc.io/docs/platforms/web/quickstart/)

## Channel Point actions

Only the primary creator enables rewards and reauthorizes their Twitch account. The bot account keeps its chat scopes. Rewards need an eligible Affiliate or Partner creator and `channel:manage:redemptions`.

Only rewards created by this Twitch application can be edited or fulfilled through it. Other rewards are read-only. Moderators can handle the queue; admins can configure rewards. The creator controls authorization.

Supported chat placeholders are `{user}`, `{input}`, and `{reward}`. Values expand once into one line, capped at 500 characters. No scripts or expressions execute.

Incoming events are saved with a unique redemption ID. One worker claims an automatic response before sending. A confirmed send can optionally fulfill the reward. A failed or uncertain send is left for manual review and is never retried automatically. After downtime, the worker reads outstanding redemptions for managed rewards; completed events from downtime cannot be replayed through EventSub.

Leaving or muting chat pauses automatic chat replies. Reward events can still be collected independently. Refund and fulfillment are explicit actions in the queue. Run one replica of each bot worker.
