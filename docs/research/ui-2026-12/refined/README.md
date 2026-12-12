# Community Bot · Dashboard and setup review

**Next objective** — Try one private stream with the creator and a limited moderator. Keep Fossabot and existing Discord bots in place. This pass used isolated local data.

December 11, 2026, Central time. This pass builds on the [first UI review](../README.md). The [sidebar comparison](../navigation/README.md) and [chat tools review](../stream-tools/README.md) cover later changes.

## See the changes

The left column shows the local app after the first pass. The right column uses the same viewport and fresh setup state. Open any image for full resolution.

| Before | After |
| --- | --- |
| [![Original overview with a setup banner](overview1440-before.png)](overview1440-before.png) | [![Connections and setup links on one screen](overview1440-after.png)](overview1440-after.png) |
| [![Four separate feature cards](features1440-before.png)](features1440-before.png) | [![Switches grouped by platform](features1440-after.png)](features1440-after.png) |
| [![Separate Save and Next actions](setup1440-before.png)](setup1440-before.png) | [![One action saves and advances](setup1440-after.png)](setup1440-after.png) |

| More previews | Screens |
| --- | --- |
| Phone | [Feature cards before](features390-before.png) · [Switches after](features390-after.png) · [Overview](overview-mobile.png) · [WebKit menu](menu-webkit.png) |
| Desktop | [Preferences](preferences.png) · [Dark features](features-dark.png) · [Simulated Twitch requests](queue-example.png) |
| GitHub Pages export | [Desktop guide](docs-desktop.png) · [Phone guide](docs-mobile.png) |

## Findings and fixes

Seven issues addressed. One major, five minor and one cosmetic. No blocker remained in the tested flows. Severity runs from 0 to 4. The review uses [Nielsen Norman Group’s usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and the [W3C focus guidance](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html). These ratings describe the interface and code paths observed here. No user study was conducted.

| Severity | Trigger and effect | Implemented change and verification |
| --- | --- | --- |
| 3 · Error prevention | On the workspace step, Next advanced without submitting edited preferences. | `apps/web/src/app/setup/setup-wizard.tsx:77` uses one save action. An invalid prefix keeps focus in the field. A valid submission advances, and Back shows the saved name and description. |
| 2 · Recovery | A new installation offered OAuth links before the application was saved. The unconfigured server path returned a plain error. | `apps/web/src/app/access/page.tsx:12` checks the same configuration used by linking. Channel Points and role checks direct owners to the missing settings. Staff get an explanation. Tested pre-configuration, saved application and redirect scope. |
| 2 · Recognition | Two identically titled uptime cards made it easy to target the wrong platform. | `apps/web/src/app/dashboard/features/features.tsx:24` separates Discord and Twitch, shows counts and names each switch. Tested click, Space, offline failure and reconnect. |
| 2 · Efficiency | Under the old reward editors, a pending request could be several screens away. | `apps/web/src/app/dashboard/rewards/rewards.tsx:70` puts the queue first. Tested managed, external, processing and missing rewards at 390 and 1440 px with simulated responses. |
| 2 · User control | A numeric lead ID list occupied the top of the staff form even when unused. | `apps/web/src/app/dashboard/access/staff-access.tsx:38` keeps the field mounted inside an optional disclosure. Enter and Space open and close it. The page explains automatic role grants and platform scope. |
| 2 · Orientation | All six guide links had the same appearance on every page. | `apps/docs/src/components/guide-navigation.tsx` marks the active route. Verified exactly one current link on each route and after navigation. See [Next.js layout segment selection](https://nextjs.org/docs/app/api-reference/functions/use-selected-layout-segment) and [W3C current-page guidance](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA26). |
| 1 · Hierarchy | The banner, row actions and duplicate settings link competed with connection status. | `apps/web/src/app/dashboard/dashboard.tsx:47` places setup in the heading, keeps status beside the relevant action and separates quick links from the expandable command table. |

## References inspected

Reviewed public pages and screenshots in Chromium. Private dashboards and paid Tailwind Plus source were outside the review.

- [Tailwind Catalyst dashboard](https://catalyst-demo.tailwindui.com/) and [settings](https://catalyst-demo.tailwindui.com/settings) informed the quieter navigation, form labels and grouped rows. The implementation uses the existing Community Bot styles and components.
- [Moobot guides](https://moo.bot/docs/) and [custom commands](https://moo.bot/docs/custom-twitch-bot-chat-commands) informed the short instructions and visible command examples.
- [StreamElements public commands](https://streamelements.com/streamelements/commands) informed the searchable public catalog and compact reference.
- [Carl-bot](https://carl.gg/) and [MEE6 commands](https://mee6.xyz/en/plugins/custom-commands) informed feature grouping and concrete chat examples.
- [BotRix](https://botrix.live/) informed the separation of platform setup and personal linking. See [earlier Fossabot, Nightbot and StreamElements evidence](../README.md#references-inspected).

## Verification

- [x] Rendered sign-in, setup, overview, commands, features, rewards, staff, personal accounts, profile picture and cropper, appearance, preferences, both connection forms, public channel, More menu, offline UI, privacy, terms and cookies. Inspected screenshot pixels in both themes.
- [x] Ran the Next.js app against disposable PostgreSQL 17 on loopback. Workspace type checks passed for all four projects. The browser harness type check and 44 Bun tests passed.
- [x] Passed 45 access, 15 reward and 28 profile integration checks in a separate disposable database with provider calls mocked.
- [x] Passed all eight Playwright journeys in Chromium and mobile WebKit. Rechecked production login restrictions and the offline PWA after the final web build. Tests live in [dashboard.spec.ts](../../../../tests/e2e/dashboard.spec.ts).
- [x] Checked narrow layouts down to 320 px, the 700/701 px navigation boundary and desktop widths through 1920 px. Simulated connected and stale workers, long names, queue permissions and a reward draft surviving a temporary loss of authorization. Simulated moderator data covered client controls. The access integration suite tests server permissions separately.
- [x] Built the static docs with the GitHub Pages base path. Checked six routes at 320, 390, 768, 802 and 1366 px, navigation, keyboard skip link, expandable details, copy feedback, loaded images and page overflow.
- [x] Preserved the Next.js, Better Auth, tRPC, PostgreSQL and Bun worker architecture. No new runtime dependency. Feature setup and authorization use small configuration flags. The server remains responsible for permission checks.

**Outside this local review** — Live Google, Twitch and Discord sign-in, chat delivery, real reward actions, physical phones, screen readers, hosted CI and deployment.
