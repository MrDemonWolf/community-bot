import Link from "next/link";

export const metadata = { title: "Staff, features, and rewards" };

export default function Features() {
  return <>
    <p className="eyebrow">AFTER BASIC SETUP · ONE CHANGE AT A TIME</p>
    <h1>Share the work.<br />Keep control.</h1>
    <p className="lead">Connect one service first. Then map trusted staff, choose your features, and add Channel Point rewards when you need them.</p>
    <p>Use a verified email and keep using the provider you first signed up with. Accounts with matching email addresses are never merged automatically. Linking a personal identity for role checks does not add a new sign-in method.</p>
    <h2>1. Let people link their own accounts</h2>
    <ol><li>The creator registers the personal-account callback URLs shown in the dashboard's Discord and Twitch application settings. Use <code>/api/identity/callback/discord</code> and <code>/api/identity/callback/twitch</code> on your dashboard origin. Discord also needs its OAuth application client secret.</li><li>A community member signs in with Google or an enabled Discord or Twitch login and opens <code>/access</code>. They can manage their own profile as a Viewer.</li><li>To check for community roles, they choose <strong>Link Twitch</strong> or <strong>Link Discord</strong> and authorize their own account.</li><li>They check the displayed username and their community roles. Staff tools appear after a matching role mapping exists.</li></ol>
    <p className="result"><strong>Ready when:</strong> the member sees the correct linked identity. Linking an account alone does not grant staff access.</p>
    <h2>2. Map one trusted staff role</h2>
    <p>Open <strong>Staff access</strong> at <code>/dashboard/access</code>. The owner manages role checks and grants Admin access. Several people can hold each staff role. Admins can add or remove Mod mappings for their own platform. Role checks use the primary Twitch channel and the configured Discord server.</p>
    <ol><li>Enable the role checks you need, then choose <strong>Save role checks</strong>. Twitch asks the creator to reauthorize the additional read permissions.</li><li>Choose where the role comes from: a Discord role ID or a Twitch native role.</li><li>Choose its Community Bot role and the platform tools it can use. To give an Admin responsibility for the whole community, select both Discord tools and Twitch tools. To limit access, select one platform.</li><li>Choose <strong>Save role mapping</strong>. Ask the member to refresh <code>/access</code>. Role checks may take up to a minute.</li></ol>
    <table><thead><tr><th>Role</th><th>Tools</th></tr></thead><tbody>
      <tr><td>Owner</td><td>Connections, credentials, workspace settings, role mappings, and all platform tools. Keeps access if a provider is unavailable.</td></tr>
      <tr><td>Admin</td><td>Join or leave configured services, manage features, Discord presence, rewards and Mod mappings on assigned platforms.</td></tr>
      <tr><td>Mod</td><td>Mute replies and manage the Twitch redemption queue when scoped to Twitch.</td></tr>
      <tr><td>Viewer</td><td>Private profile and account linking only. No bot controls. VIPs and subscribers can also receive role-based command perks.</td></tr>
    </tbody></table>
    <p>The optional <strong>Add Twitch starter mappings</strong> button grants Mods access and preserves Twitch VIP and Subscriber perks. To appoint trusted Twitch leads as Admins, expand <strong>Twitch lead moderators</strong>, add their numeric user IDs from <strong>My accounts</strong>, and save the role checks. Then map the <strong>Lead moderator</strong> source to the <strong>Admin</strong> role. Each lead must be a verified moderator of the primary channel. An existing legacy Lead moderator mapping keeps its existing permissions until the owner changes the mapping.</p>
    <h2>3. Choose the built-in features</h2>
    <p>Open <strong>Features → Platforms</strong> at <code>/dashboard/features</code>. Each platform has its own switches. The creator and admins with Twitch access can also <Link href="/chat/">manage custom commands and live timers</Link>.</p>
    <ul><li><strong>Discord presence:</strong> the configured status and activity.</li><li><strong>Uptime commands:</strong> the shared command catalog, delivered as Twitch chat commands or Discord slash commands.</li><li><strong>Channel Point redeems:</strong> Twitch rewards and their response actions, disabled by default.</li></ul>
    <p>Enable or disable one feature, then wait for the worker to apply it. A Twitch admin cannot change Discord's switches without Discord access. These modules ship with the application; there are no uploaded scripts or third-party plugin downloads.</p>
    <h2>4. Authorize Channel Points</h2>
    <p>Open <strong>Channel points</strong> at <code>/dashboard/rewards</code>. The primary Twitch channel needs an eligible Affiliate or Partner creator account.</p>
    <ol><li>The creator chooses <strong>Enable reward connection</strong>. If <strong>Set up Twitch</strong> appears, save the Twitch application first.</li><li>Choose <strong>Authorize rewards on Twitch</strong> and sign in with the creator account.</li><li>After the creator is authorized and eligible, choose <strong>Refresh from Twitch</strong>.</li></ol>
    <p className="result"><strong>Ready when:</strong> the page shows authorized and eligible. Opting in requests the reward-management scope; it cannot make an ineligible account eligible.</p>
    <h2>5. Create one small reward</h2>
    <ol><li>An authorized platform admin enters a reward title, a positive points cost, and an optional prompt.</li><li>Choose whether a viewer message is required, then choose <strong>Create reward</strong>.</li><li>In the created reward, add an optional bot chat response. You can use <code>{"{user}"}</code>, <code>{"{input}"}</code>, and <code>{"{reward}"}</code> as placeholders.</li><li>Choose whether to automatically mark it complete after the bot action. Save the reward.</li></ol>
    <div className="callout"><p><strong>Start with manual fulfillment.</strong> Confirm a harmless redeem works before enabling automatic completion. Other applications' rewards stay read-only in Community Bot.</p></div>
    <h2>6. Keep the queue moving</h2>
    <p>Moderators with Twitch access can open the redemption queue and choose <strong>Mark fulfilled</strong> or <strong>Cancel &amp; refund</strong>. Check the viewer’s message and the request status first. If another app created the reward, manage the redemption there.</p>
    <p>Leaving or muting chat pauses automated chat replies. Reward events can still be collected. Failed or uncertain sends stay for manual review and are not retried automatically, preventing duplicate messages.</p>
    <h2>Choose your profile picture</h2>
    <p>Viewers can manage their picture in <strong>My accounts</strong>. Staff use <strong>Settings → Profile picture</strong>. On a phone, Settings is under More. Each person manages their own picture.</p>
    <ol><li>Use your initials, copy the picture from your linked personal Twitch or Discord account, or upload a PNG, JPEG, or WebP file under 10 MB. Link personal accounts under My accounts first.</li><li>For an upload, drag the image to reposition it and adjust Zoom. You can also focus the preview and use arrow keys. Reset crop starts again.</li><li>Choose Save picture. Your saved picture appears in your account controls and the More menu.</li></ol>
    <p>The browser resizes the crop before upload. The server validates it and compresses it to a small WebP image. Each of the three saved sources is capped at 256 KB, keeping total image storage below 1 MB per person. Database backups include these pictures.</p>
    <p>Switching sources keeps your saved upload. Provider pictures are snapshots: select the provider again to refresh its picture. This does not change your picture on Twitch or Discord. Personal pictures stay private, including when the community's public page is enabled.</p>
    <h2>Install the dashboard on your phone</h2>
    <p>Open your production dashboard over HTTPS and sign in. Installation adds a convenient home-screen app; it does not move the bot onto your phone.</p>
    <ol><li><strong>iPhone or iPad:</strong> open the dashboard in Safari, choose Share, then Add to Home Screen.</li><li><strong>Android:</strong> open it in Chrome and use the browser menu's Install app or Add to Home screen action when available.</li><li><strong>Desktop Chrome:</strong> use the install icon in the address bar when available, then confirm installation.</li></ol>
    <p>If the browser does not offer installation, confirm you are on the HTTPS dashboard rather than the public documentation website. The manifest is available at <code>/manifest.webmanifest</code>.</p>
    <div className="callout"><p><strong>Offline means limited access.</strong> An offline banner explains the connection state. Only the static fallback is available offline; private dashboard HTML and API responses are not cached. Discord and Twitch keep running on your server while your phone is offline, but live status and controls need a connection.</p></div>
    <p>The development service worker is disabled to avoid stale code. A local production build on localhost can be eligible for installation. Physical iPhone and Android installation still needs device verification; browser builds alone do not prove it.</p>
    <h2>When something does not appear</h2>
    <table><thead><tr><th>What you see</th><th>Next step</th></tr></thead><tbody>
      <tr><td>Linked account, no dashboard</td><td>Check the creator's mapping, platform scope, and role-check setting. Linking is not a grant of staff access.</td></tr>
      <tr><td>Feature switch disabled</td><td>Check the platform assigned to your role. For Channel Points, the creator must enable the reward connection first.</td></tr>
      <tr><td>Rewards need authorization</td><td>The creator must opt in and reauthorize the creator account before an admin can create rewards.</td></tr>
      <tr><td>Redeem did not send chat</td><td>Check the bot is joined, replies are unmuted, and the reward has a chat response. Review uncertain actions manually.</td></tr>
    </tbody></table>
    <p>Next: <Link href="/dokploy/">deployment and maintenance</Link>. Developer reference: <a href="https://github.com/MrDemonWolf/community-bot/blob/main/docs/features.md">shared feature architecture</a>.</p>
  </>;
}
