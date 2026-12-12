# Community Bot UI review · December 11, 2026

**Next objective** — Validate the release candidate with a real creator and a limited staff account before rollout. Keep live bot connections off until the owner chooses the test channel and server.

This review covers the first local pass on [PR #54](https://github.com/MrDemonWolf/community-bot/pull/54). See the [dashboard refinements](refined/README.md), [selected sidebar](navigation/README.md) and [chat tools](stream-tools/README.md) for the subsequent changes.

See the [navigation and mobile review](navigation/README.md), the [second review of the dashboard, setup and docs](refined/README.md) and the [Twitch tools and guide review](stream-tools/README.md).

## Visual review

| Surface | Before | After |
| --- | --- | --- |
| Dashboard, 1366 px | [Before](dashboard1366-before.png) | [After](dashboard1366-after.png) |
| Dashboard, 375 px | [Before](dashboard375-before.png) | [After](dashboard375-after.png) |
| Documentation, 1366 px | [Before](docs1366-before.png) | [After](docs1366-after.png) |

Also see [public commands on mobile](commands-mobile.png) and [staff access in dark mode](staff-dark.png). These are local browser captures using disposable data. The initial dev cache displayed both navigation layouts. A fresh Next.js compile resolved it before edits. The comparisons use that clean baseline. The docs baseline includes a dev indicator which is absent from the static export.

## Findings and changes

Severity uses 0–4, with 4 blocking the task. No severity 3 or 4 issue remained in the tested flows. The following findings map to [NN/g’s usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and the [W3C focus visibility guidance](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html).

| Severity | Source and observed trigger | Change and rationale |
| --- | --- | --- |
| 2 | `apps/web/src/app/dashboard/dashboard.tsx:40` — a new owner saw waiting and missing-update messages for bots with no credentials. | Show setup first, distinguish missing configuration from stale heartbeats, and retire the prompt on completion. Visibility of system status. |
| 2 | `apps/web/src/app/dashboard/rewards/rewards.tsx:32` — Refresh was available with rewards disabled. | Require an eligible, authorized connection and management rights. Show successful refresh feedback and distinguish an empty list from setup. Error prevention. |
| 2 | `apps/web/src/components/settings-panels.tsx:43` — an invalid prefix left the user at the submit button. | Reuse the existing schema, focus the first invalid field, associate its error and clear stale feedback on edit. Error recovery. |
| 2 | `apps/web/src/app/setup/setup-wizard.tsx:22` — advancing from the bottom of a long form left the new step above the user's focus. | Move focus to progress and expose a return link. Remove workspace entrance movement and give primary actions more touch space. User control. |
| 2 | `apps/web/src/app/dashboard/access/staff-access.tsx:28` — the effect of assigning roles was easy to miss. | Name the page after its navigation item, explain automatic access and platform scope, link the Discord setting, and identify individual removal controls. Error prevention. |
| 1 | `apps/web/src/public-page.css:3` and `apps/web/src/components/command-directory.tsx:48` — blank cover space pushed commands down, and clearing search disabled the focused control. | Keep the branded overlap, shrink the cover, highlight the targeted section and return focus to search. Efficiency. |
| 1 | `apps/docs/src/app/page.tsx:5` — the first useful command was several sections down. | Show an example and local or Dokploy paths early. Keep implementation details expandable. Recognition over recall. |

Login now reports the active sign-in method. Features has retry and empty states. Personal accounts, staff access and rewards use task names. Dashboard focus clearance accounts for sticky navigation. The existing Next.js, Tailwind, Better Auth, tRPC, PostgreSQL and separate Bun workers remain in place. See [design notes](../../design.md), [permissions](../../staff-permissions-design.md) and [competitor notes](../bot-competitors.md). Passwords, passkeys, manual approval, custom permissions, editable commands, timers and Rust remain separate work. No placeholder controls advertise those features.

## References inspected

Public pages and documentation viewed in Chromium on December 11, 2026, Central time. No third-party private dashboards were accessed.

- [Fossabot commands](https://fossabot.com/szkajpur/commands) — search above a compact command table. Kept one search and omitted the role filter because the current public list is unrestricted.
- [Fossabot homepage](https://fossabot.com/) — a chat example beside the main introduction informed the docs example.
- [Nightbot setup](https://docs.nightbot.tv/setup) — short setup sections and clear Join instructions informed the connection steps.
- [StreamElements getting started](https://docs.streamelements.com/chatbot/getting-started) and [command screenshot](https://docs.streamelements.com/_astro/step_1.Cho8_vHi_2sYDaK.webp) — visible primary action beside the list and explicit empty state. The image is documentation evidence only.

## Verification

- Local PostgreSQL 17 with the repository migrations, loopback dev login and standalone production server. No existing Docker services were started.
- Four workspace type checks, separate browser harness type check, 44 Bun tests, production web build, GitHub Pages docs export and whitespace checks passed.
- Playwright suite in `tests/e2e/dashboard.spec.ts` covers anonymous routes, production login guards, setup and credential clearing, feature changes, staff mappings, Channel Points prerequisites, profile cropping, appearance persistence, mobile menus, keyboard focus, privacy, terms, cookies, public visibility, command search and copy fallback, and offline PWA behavior. The first Chromium run caught a sub-44px setup action. The full rerun passed all seven journeys, including mobile WebKit.
- Inspected wide and narrow screenshots in both themes. A simulated 40-character bot name produced no page overflow from 320 to 1440 px, including 700 and 701 px. Corrected a split heading at 320 px. Mocked empty and failed feature lists recovered through retry. All six exported docs routes loaded at the GitHub Pages base path, with no missing images or horizontal page overflow at 320, 375, 768, 802 and 1366 px.
- No live OAuth, Twitch redemption, Discord delivery, screen reader session, physical phone installation, Docker orchestration, hosted CI or deployment was verified.
