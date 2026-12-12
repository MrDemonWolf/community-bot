# Community Bot guide and Twitch tools · December 12, 2026

Compare the [previous guide](site1366.png) with the [new guide](preview1366.png) and the Twitch tools below. The screenshots capture the local review for [PR #54](https://github.com/MrDemonWolf/community-bot/pull/54).

## What to review

| Surface | Desktop | Phone |
| --- | --- | --- |
| Guide home | [Public before](site1366.png) · [Local after](preview1366.png) | [Start here](preview390.png) · [Compact menu](menu320.png) |
| Guide examples | [Commands and timers](chat1366.png) | [Twitch guide example](chat390.png) · [Bot naming](naming.png) |
| Features | [Before](before1366.png) · [After](after1366.png) | [Before](before390.png) · [After](after390.png) |
| Custom commands | [Light](commands1366.png) · [Dark](darkcommands1366.png) | [Empty](empty390.png) · [Populated](commands390.png) · [Concurrent edit](stale390.png) |
| Live timers | [Timer list](timers1366.png) | [Dark](darktimers390.png) · [Add timer](add-timer390.png) |
| Overview | Enabled names appear in the command reference | [Twitch and Discord formats](reference390.png) |

The local screenshots use disposable data. The existing gray sidebar and blue selection stay in place. The creator and admins with Twitch feature access can open **Features → Commands** or **Features → Timers**. New items start paused. A stale form cannot overwrite a newer version. The public page receives enabled command names without stored responses, timer messages or private drafts.

The new guide starts with a chat example, uses a compact phone menu and keeps the seven guide links usable without JavaScript. Legacy pages point to a current topic or the previous-version note. The [Pages workflow](../../../../.github/workflows/docs.yml) publishes relevant changes on main. [Build details](../../../ci.md) and [worker behavior](../../../features.md) cover the two deployment paths.

## Local checks

- Built the dashboard, Twitch worker, Discord worker and static guide. Tested both root and GitHub Pages paths. The new export check verifies local links, assets and redirect targets. All 42 paths from the earlier docs tree resolved locally.
- Viewed all seven guide pages in Chromium and WebKit at 320, 390, 768 and 1366 pixels. Verified current-page navigation, Skip to content, Escape, keyboard focus return, disclosures, the old docs home and the old timer bookmark.
- Passed workspace and test TypeScript checks, 53 Bun tests, PostgreSQL 17 migrations, both SQL constraint suites, 75 access checks, 28 profile checks, 15 reward checks, redemption and worker reward fixtures, and 51 smoke checks.
- All 12 Playwright journeys passed, including production login restrictions, setup, commands, timers, dashboard navigation, staff, rewards, settings, themes, the public command directory, legal pages and offline behavior. The browser fixture secret was encrypted and both connections remained disabled.
- Tested duplicate names, two tabs editing one reply, offline and slow saves, and a 500-character unbroken message from 320 to 1440 pixels. Inspected the rendered screenshots and ran the Impeccable changed-file check.
- Both compiled workers reported healthy processes and unready connections while paused, with matching database heartbeats. An isolated worker run used real PostgreSQL and simulated Twitch events for 13 cycles covering cooldowns, mute, leave, disconnect, stream changes, offline and unknown status, pause and deletion.

## References inspected

- [StreamElements setup](https://docs.streamelements.com/chatbot/getting-started) and its [command list](https://docs.streamelements.com/_astro/step_1.Cho8_vHi_2sYDaK.webp) and [editor](https://docs.streamelements.com/_astro/step_2.BRDLjp_S_ZokXUx.webp) screenshots informed the separate list and editing flows.
- [Nightbot timers](https://docs.nightbot.tv/control-panel/timers) informed interval wording. [Twitch chat](https://dev.twitch.tv/docs/chat/send-receive-messages/) informed the worker checks. The [earlier design review](../README.md) records the Fossabot references and other product comparisons.

## Release boundaries

Apply the pending database migrations, including `0004_bot_display_names` and `0005_twitch_chat`, before deploying matching web and worker builds. Run one Twitch worker. Its in-memory timers reset on restart and skip missed posts. Choose command names and reminders that do not overlap with Fossabot.

Live Google, Twitch and Discord accounts, delivery to a live channel, physical phones, screen readers, Docker Compose, hosted CI and deployment were outside this local review. All database tests used isolated local data.
