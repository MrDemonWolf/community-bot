# Platform permissions

Sign in with Google or an enabled Discord or Twitch login. Staff access comes from explicitly linked platform identities and mapped roles. There is no per-person approval queue.

## Access rules

| Role | Allowed actions on its granted platform |
| --- | --- |
| Owner | All actions; ownership remains the exact verified `OWNER_EMAIL` |
| Admin | Staff dashboard, mute, join/leave, redemptions, features, Discord presence, same-platform Mod mappings |
| Legacy lead moderator | Existing grants keep staff dashboard, mute, join/leave and redemptions |
| Mod | Staff dashboard, mute and redemptions |
| VIP | VIP command perks; no dashboard controls |
| Subscriber | Subscriber command perks; no dashboard controls |
| Viewer | Public commands, personal account links and profile |

The Owner controls app credentials, OAuth connections, role sync, Admin grants and workspace-wide name, prefix and public-page settings. A grant applies to its explicit target platform. Roles from separate identities combine, and subscriber and VIP perks are independent. UI controls and direct API requests use the same `@community-bot/core/permissions` capability policy.

The initial uptime and command-list commands are public. VIP, subscriber, and restricted command capabilities are available for future features; no exclusive perk command is included yet.

Only the Owner assigns Admin or cross-platform grants. To make a trusted Twitch lead an Admin, the Owner adds that person's Twitch ID under lead moderators and explicitly maps the verified lead source to Admin. Legacy lead grants from verified staff sources keep their previous capabilities until the Owner removes or reassigns them. Twitch Admins can map the verified moderator or designated lead source to Twitch Mod. Discord Admins can map a role from the configured Discord server to Discord Mod. Admins can remove same-platform Mod mappings they are allowed to manage. The Twitch starter preset creates Mod, VIP and subscriber mappings for Twitch only. Twitch VIP and subscriber sources grant command perks. The resolver ignores older mappings from these sources to a staff role.

## Identity linking

The owner signs in with Google using the verified owner address. Viewers can also sign in with [Discord](https://better-auth.com/docs/authentication/discord) or [Twitch](https://better-auth.com/docs/authentication/twitch) when the operator configures the corresponding login credentials. Google and Discord must report a verified email. Discord uses the account ID and verified email flag. Twitch uses the user ID from the authenticated Helix user response and requires a valid email in that response.

Keep one sign-in provider per account. Match returning users by provider and provider account ID. An email collision must send the user back to their original sign-in method without creating a new link. A login identity carries no role evidence. Existing Google users must still use Google, including users who previously linked personal accounts.

Viewers open **My accounts** at `/access` to manage their links, choose a profile picture and see their access. Staff can open the dashboard from that page and manage their picture in **Settings → Profile picture**. Operational routes and RPCs require a workspace grant. Platform accounts are verified through provider OAuth.

Staff identity endpoints are separate from owner broadcaster/bot connections:

- `/api/identity/connect/twitch` and `/api/identity/callback/twitch` use public Twitch identity with no extra scope.
- `/api/identity/connect/discord` and `/api/identity/callback/discord` request `identify guilds.members.read`.
- OAuth state is bound to provider, user, session, app configuration, and a ten-minute server nonce. Successful linking consumes the nonce; unlinking invalidates pending attempts. Conditional database writes prevent configuration changes or disconnects being undone by delayed callbacks.

Each personal platform ID can be linked to only one dashboard account for role checks. Only an explicit link adds that identity to the role resolver. Personal link tokens are encrypted and kept separately from sign-in records. Unlinking a personal identity removes its role evidence without changing the sign-in method. Discord and Twitch login tokens are discarded after the exchange.

## Twitch sources and limits

Staff evidence comes from the primary broadcaster's Twitch channel and the configured Discord server. Additional channels and servers can run bot features using those workspace grants. Using the creator's user token, Twitch role sync checks the linked user's numeric ID through these filtered read endpoints.

| Source | Endpoint | Creator scope |
| --- | --- | --- |
| Moderator | `GET /helix/moderation/moderators` | `moderation:read` |
| VIP | `GET /helix/channels/vips` | `channel:read:vips` |
| Subscriber | `GET /helix/subscriptions` | `channel:read:subscriptions` |

The creator must reconnect to consent when enabling role sync. Changing or disconnecting the primary broadcaster switches role sync off until the Owner enables it again. Staff users do not need those creator scopes. The bot retains its chat scopes. The optional Channel Points feature separately needs creator `channel:manage:redemptions`. [Twitch API reference](https://dev.twitch.tv/docs/api/reference/), [scope reference](https://dev.twitch.tv/docs/authentication/scopes/)

Twitch introduced a `lead_moderator` chat badge, but lead moderators may choose the ordinary moderator badge. Badge presence can be positive evidence for that individual chat message; it is not a reliable list or revocation mechanism. The current documented API has no native Lead Moderator listing endpoint. Community Bot therefore offers **owner-configured lead moderator IDs, intersected with the current verified moderator list**. The UI must call this a Community Bot lead designation, rather than claiming automatic native Lead Moderator detection. [Official Twitch announcement](https://discuss.dev.twitch.com/t/lead-moderator-role-and-chat-badge-introduced/64488), [documented moderator endpoint](https://dev.twitch.tv/docs/api/reference/#get-moderators)

Twitch EventSub message badges can support subscriber/VIP/moderator checks for that authenticated message on its channel. Persistent dashboard roles use REST verification, not remembered chat badges. Shared Chat source badges must not confer privileges in a different channel. [EventSub message reference](https://dev.twitch.tv/docs/eventsub/eventsub-reference/#channel-chat-message-event)

## Discord sources

Staff role checks call `GET /users/@me/guilds/{configuredGuildId}/member` with the linked user's OAuth token and compare returned role IDs to configured mappings. The membership check requires completed screening and avoids the privileged bot `GUILD_MEMBERS` intent. The Owner and Discord Admins can list role names through the bot REST endpoint for that server. Authorization uses immutable role IDs. [Current-user member endpoint](https://docs.discord.com/developers/resources/user#get-current-user-guild-member), [guild member object](https://docs.discord.com/developers/resources/guild#guild-member-object), [Gateway intents](https://docs.discord.com/developers/events/gateway#privileged-intents)

The Discord client secret is saved through owner-only integration configuration. No full guild-list, email, guild-join, or native role-management scope is needed for staff identity checks.

## Expiry and failures

`packages/api/src/access.ts` resolves access per authenticated request. Successful source evidence is cached for at most 60 seconds. Cache keys include linked tokens, source mappings, app configuration, channel/guild, sync toggles, and lead IDs. Removing an identity or mapping invalidates the key immediately on the next request, including existing browser sessions. Roles in cookies are never authoritative.

Expired evidence must be refreshed before an action. Invalid tokens, missing consent, provider errors, and rate limits fail closed for the affected provider. No last-known permission is extended during an outage. Token refresh writes compare the previous encrypted token so a disconnected identity cannot reappear. Sync works independently of chat Join/Leave.

Twitch requires token validation at startup and hourly while maintaining an OAuth session; role queries and user-identity queries also reject invalid/revoked credentials. `user.authorization.revoke` does not support WebSockets: instant revocation callbacks would require a webhook/conduit addition. This implementation promises bounded verification, not instant native-role revocation. [Token validation](https://dev.twitch.tv/docs/authentication/validate-tokens/), [authorization revocation event](https://dev.twitch.tv/docs/eventsub/eventsub-subscription-types/#userauthorizationrevoke)

## Implementation surfaces and checks

The `platformIdentity` and `permissionMapping` tables hold encrypted links and explicit Community Bot grants. Verification rows hold one-time link attempts. These grants control the Community Bot dashboard and API.

- [x] Exercise direct tRPC denial and platform isolation with authenticated fixture sessions.
- [x] Verify filtered upstream evidence, role union, cache expiry, revoked tokens, and missing consent with mocked providers.
- [x] Verify access invalidation after unlink, mapping changes, and sync disable.
- [x] Verify state comparison, unique identity constraints, one-time nonce consumption, unlink races, and superseded callbacks with unit/DB fixtures.
- [x] Exercise redacted staff projections, Owner-only credential and Admin actions, and scoped Mod mapping delegation with direct API fixtures.
- [ ] Exercise HTTP and browser staff flows with real Google/provider sessions.
- [ ] Exercise real Google/provider consent and one mapped staff account before deploying role sync.

Live provider consent and native-role behavior remain separate from fixture test results. Lead designation is an explicit supported fallback until Twitch documents a suitable native API.
