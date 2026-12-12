# Changelog

Changes are grouped by release. **Unreleased** covers changes awaiting a production release.

## Unreleased

### Added

- A single-creator Next.js dashboard for independent Discord and Twitch workers.
- Better Auth Google login, explicitly enabled local development login, and platform-scoped staff permissions.
- Dashboard setup for encrypted bot credentials, Discord status, and quick connection controls.
- Twurple EventSub and Helix integration, uptime commands, and Channel Point reward management.
- Custom Twitch commands and live-only timers in Features, with paused drafts, admin access checks and a names-only public listing.
- A commands and timers guide and GitHub Pages redirects for the previous documentation URLs.
- Shared feature, command, and permission definitions across the dashboard and workers.
- Personal staff pictures from linked Twitch/Discord accounts or a built-in upload cropper, with compressed storage below 1 MB per person.
- Mobile bottom navigation, a grouped More menu, shared skeleton loaders, and action spinners.
- Light, Dark, and System appearance preferences shared by settings, the footer, and the public offline page.
- Searchable public chat commands, copy feedback, and a manual clipboard fallback.
- An opt-in public channel page and an installable PWA with a public offline page.
- Public Privacy Policy and Terms of Service pages, essential-cookie information, and a footer linked to the deployed source commit.
- Beginner guides for local development and Dokploy, plus Docker/database/browser CI checks.

### Changed

- Clear submitted credential fields and keep secret writes out of the browser mutation cache; saved credentials remain write-only in the dashboard.
- Simplified bot status labels and platform setup guidance after a focused Mobbin review.
- Moved Settings sections into the main sidebar, with one selected panel and a compact mobile section picker.
- Keep sidebar account controls visible and release the photo editor's focus and scroll locks when leaving its section.
- Added a responsive public channel cover and overlapping official brand icon.
- Rebuilt on Better-T-Stack with Bun, Next.js, tRPC, Better Auth, Drizzle, and PostgreSQL.
- Added automatic bot naming to setup and Preferences. The dashboard and public page can use the Twitch bot, Discord bot, or a custom name.
- Moved platform configuration into the dashboard and split Discord and Twitch into separate processes.
- Blended the sidebar into the gray workspace with blue navigation icons and a raised selected row. Mobile tabs use the same accents.
- Grouped personal and workspace settings, with section-aware navigation and clearer profile photo controls.
- Refined the overview's workspace tools and public channel layout, separating live stream information from bot connection status.
- Reworked the dashboard into compact connection rows and made the public page a commands-first reference after deeper bot and Mobbin research.
- Adopted the website's v6 palette and locally served Montserrat, Roboto, and JetBrains Mono fonts across the dashboard and docs.
- Rebuilt privacy and terms as readable documents with summaries and responsive contents navigation.
- Documented security, queue, token-refresh, and accessibility invariants in developer comments.

### Removed

- The former bot implementation and TMI/IRC chat connection. An external private local backup preserves the old repository.

### Deployment notes

- This rewrite needs a fresh PostgreSQL database. Its migrations do not upgrade the former Supabase schema.
- On an existing rewrite database, migration `0004` switches the starter name `WolfAide` to Automatic. Choose **Custom name** to reuse it. Other custom names stay active.
- Production uses Google login and HTTPS. Development login remains unavailable in production.
- Live platform authorization and production rollout are separate from automated tests, which use mocked provider traffic.
