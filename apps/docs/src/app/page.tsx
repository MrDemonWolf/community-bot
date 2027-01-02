import Link from "next/link";

export default function Start() {
  return <>
    <h1>Run your first chat command</h1>
    <p className="lead">Connect one Twitch channel or Discord server first. You can add other channels and servers to the same community later.</p>
    <div className="chat-example" role="group" aria-label="Example Twitch conversation">
      <p><strong>Viewer</strong> <code>!uptime</code></p>
      <p><strong>Your bot</strong> Bot uptime: 2h 14m.</p>
    </div>
    <p className="example-note">In Twitch chat, the reply comes from the bot account you connect.</p>
    <h2>1. Open the dashboard</h2>
    <div className="cards">
      <Link className="card" href="/dokploy/">
        <strong>Deploy on Dokploy →</strong>
        <p>Keep your bot online. You’ll need an HTTPS domain and Google owner login.</p>
      </Link>
      <Link className="card" href="/local/">
        <strong>Run locally on your Mac →</strong>
        <p>Try the dashboard with a local PostgreSQL database. No Google credentials needed.</p>
      </Link>
    </div>
    <div className="callout"><p><strong>New version, new database.</strong> This rewrite starts with an empty PostgreSQL database. Do not point it at an old deployment database. Keep the old database and its encryption key backed up until you have a migration plan.</p></div>
    <h2>2. Connect one service</h2>
    <p>In <strong>Guided setup</strong>, keep the bot name on <strong>Automatic</strong> and choose a command prefix. Select <strong>Save and continue to Discord</strong>. For Twitch only, choose <strong>Skip Discord</strong>. Enter credentials in the private dashboard.</p>
    <div className="cards">
      <Link className="card" href="/discord/"><strong>Connect Discord →</strong><p>Use your existing verified bot. Set its status and activity.</p></Link>
      <Link className="card" href="/twitch/"><strong>Connect Twitch →</strong><p>Link the creator and bot accounts. Try your first command.</p></Link>
    </div>
    <h2>3. Check the result</h2>
    <ol><li>Open the dashboard and choose <strong>Join</strong> on the service you configured.</li><li>Wait for a fresh <strong>connected</strong> status. The dashboard refreshes every five seconds.</li><li>Check the Discord presence, or type <code>!uptime</code> in your Twitch chat.</li></ol>
    <div className="callout"><p><strong>Saved does not mean connected.</strong> Saving credentials prepares the bot. Join asks the worker to connect. Its fresh heartbeat confirms it actually connected.</p></div>
    <h2>Make chat your own</h2>
    <p>Give viewers a reply to <code>!schedule</code> or post a reminder while you’re live. <Link href="/chat/">Set up Twitch commands and timers</Link> alongside Fossabot.</p>
    <h2>Invite your team</h2>
    <p>Viewers can sign in to manage their own profile and linked accounts. The owner controls credentials, connections and Admin appointments. Admins can manage Mods. <Link href="/features/">Set up staff access</Link> before sharing bot controls.</p>
    <details><summary>How do I change the name on my dashboard?</summary>
      <p>Open <strong>Settings → Preferences → Bot name source</strong>. Automatic uses the Twitch bot name first, then the Discord bot name after its first successful connection. Until a name is available, you’ll see Community Bot.</p>
      <p>To choose one account, select <strong>Twitch bot</strong> or <strong>Discord bot</strong>. To type your own label, select <strong>Custom name</strong>. Save your preferences to update the dashboard and your public page. Your chat accounts keep their names.</p>
    </details>
    <details><summary>What runs where?</summary>
    <table><thead><tr><th>Part</th><th>Job</th></tr></thead><tbody>
      <tr><td><code>apps/web</code></td><td>Next.js staff dashboard, private Viewer accounts and optional public channel page.</td></tr>
      <tr><td><code>workers/discord</code></td><td>One Rust worker for Discord presence, server commands and selected announcements.</td></tr>
      <tr><td><code>workers/twitch</code></td><td>One Rust worker for Twitch chat, live timers and primary channel rewards.</td></tr>
      <tr><td>PostgreSQL</td><td>Settings, encrypted tokens, login sessions, and service heartbeats.</td></tr>
      <tr><td><code>apps/docs</code></td><td>This public guide. No database or private credentials needed.</td></tr>
    </tbody></table>
    <p>The dashboard uses TypeScript, tRPC, Better Auth and Drizzle. Both workers read settings from PostgreSQL.</p>
    </details>
    <h2 id="previous-version">Coming from the previous version?</h2>
    <p>This guide covers the single-creator rewrite. Some older tools, including giveaways and song requests, belong to the <a href="https://github.com/MrDemonWolf/community-bot/tree/6cea493/apps/docs/content/docs">archived guide</a>. Keep your other bots running for those features.</p>
  </>;
}
