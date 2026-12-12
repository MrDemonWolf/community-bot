# Sidebar and mobile navigation

**Next check** — When staging is ready, confirm the names on a physical phone with the intended Twitch and Discord bot accounts. The captures here use local sample accounts.

## Selected design · C

[Desktop and footer](current.png) · [Dark theme](current-dark.png) · [Mobile](current-mobile.png) · [Automatic](name-source.png) · [Custom name](custom-name.png)

The Blended sidebar shares the gray workspace background. Blue icons lead the eye to navigation. The active page gets a raised row and a heavier blue label. Mobile tabs and the More menu use the same colors.

The creator can set **Bot name source** in Guided setup or **Settings → Preferences**. This changes the dashboard and the optional public page. Chat replies keep their platform identities.

| Choice | Label |
| --- | --- |
| Automatic | Twitch bot first, then the verified Discord bot. |
| Twitch bot | The name returned at bot authorization, with the linked login as a fallback. Signing in as the creator has no effect. |
| Discord bot | The name from the verified Discord connection. A pause keeps it. A new token or application clears it until verified. |
| Custom name | The saved label, up to 40 characters. Switching sources keeps it available to the owner. |

If the chosen account has no name yet, the app uses Community Bot and shows the publisher below the logo. Apply [migration 0004](../../../../packages/db/src/migrations/0004_bot_display_names.sql) before starting the updated services. It keeps existing custom names active except for the old starter value, WolfAide. That value remains available under **Custom name** while Automatic takes over.

The implementation uses the [Twitch Users response](https://dev.twitch.tv/docs/api/reference/users) and the [Discord user fields](https://docs.discord.com/developers/resources/user) available from the existing account connections. No additional provider requests are needed.

## Earlier alternatives

[Sidebars side by side](sidebars.png) · [Local comparison](index.html) · [Earlier mobile Home and More](mobile-views.png) · [Phone](phone.png) · [Landscape](landscape-webkit.png) · [Tablet](tablet.png)

The [Light sidebar](light.png) and its [dark theme](dark.png) preceded the selection. [Navy](navy.png) and [Blended](blend.png) were the original visual alternatives. Open the comparison locally with its images in the same folder.

Compare the full desktop including the footer in [A · Light](desktop.png), [B · Navy](desktop-navy.png) and [C · Blended](desktop-blended.png). The [app, login and docs credits](company.png) show how Community Bot identifies MrDemonWolf, Inc. as the publisher. The dashboard keeps the creator’s bot name beside the logo.

## What changed

| Issue | Evidence | Fix |
| --- | --- | --- |
| 2 · Landscape navigation | At 844 × 390, the [old sidebar](landscape-before.png) left 168 px for a settings list measuring 705 px. | Bottom tabs stay visible below 1024 px. In the [WebKit capture](landscape-webkit.png), both connection statuses clear the tabs. |
| 2 · Short menus | The old More sheet needed 593 px while a 320 × 568 viewport allowed 548 px. | The [compact sheet](menu-small.png) measured 461 px with the local creator fixture. The [landscape sheet](menu-landscape.png) uses two columns. Longer lists still scroll. |
| 1 · Desktop hierarchy | At 1024 × 720, several items were outside the [initial settings viewport](settings-before.png). | [Condensed groups](settings.png) keep My accounts beside the profile and leave room for Settings. The main list still scrolls for additional links or shorter windows. |

Severity uses the [first review’s scale](../README.md#findings-and-changes). The desktop grouping is a design choice. The clipping and menu heights were measured in Chromium.

## Checks

- [x] Production web build, GitHub Pages export, four workspace type checks, browser and integration test type checks, 47 unit tests and 10 Playwright journeys passed. Rotation checks account visibility, menu dismissal, scroll unlocking and unsaved form state at the breakpoint.
- [x] Drizzle checked the migration history. Local PostgreSQL 17 checks covered a fresh database, three upgrade cases, constraints, the feature queue and encryption of browser fixtures. The 57 access checks and 51 smoke checks passed.
- [x] Simulated the provider responses to the Twitch authorization callback and the Discord worker. Checked bot versus creator, renames, fallback login, paused Discord, mismatched credentials, disconnect, saving a custom name and switching back to Automatic. The public page omitted the inactive custom name.
- [x] WebKit initially rendered native menus at about 24 px despite a 44 px minimum. An explicit height scaled both Preferences pickers to 44.8 px at a 390 px viewport. Chromium and WebKit also checked the name guide and navigation across all six exported documentation routes at four widths.
- [x] Tested Preferences with a 40-character custom name, a 32-character Discord name and a 25-character Twitch name. Every picker stayed inside the page at 320, 390, 700, 701, 768, 1023, 1024 and 1440 px in Chromium and WebKit.
- [x] Tested 15 dimensions per engine from 320 px to 1180 px with simulated long names. No horizontal page overflow. Tab targets remained at least 44 px tall, and Sign out remained reachable. The broader suite checks desktop widths through 1920 px.
- [x] Compared desktop, dark, portrait, tablet and landscape captures. Tested the local comparison in Chromium and WebKit with keyboard selection, a simulated clipboard and a selectable fallback.
- [x] Checked the publisher link, keyboard focus and page width on eight screens at 320, 390, 768 and 1440 pixels in Chromium and WebKit. Both browsers also checked the link on all six exported guide pages at 320 and 1280 pixels.
- [ ] Physical phones, on-screen keyboards, real device safe areas, screen readers, live provider accounts, hosted CI and deployment were outside this local review.

December 11, 2026, Central time. [Design notes](../../../design.md) · [Browser tests](../../../../tests/e2e/dashboard.spec.ts)
