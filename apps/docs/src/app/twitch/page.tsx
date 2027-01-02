import Link from "next/link";
import CodeBlock from "../../components/code-block";

export const metadata = { title: "Twitch setup" };

export default function Twitch() {
  return <>
    <p className="eyebrow">OPTIONAL CONNECTION · TWITCH</p>
    <h1>Connect Twitch</h1>
    <p className="lead">Connect your primary creator account and a separate bot account. Additional broadcasters can authorize that bot for their own channels.</p>
    <p>Looking for Viewer sign-in? Follow <Link href="/dokploy/">the optional login setup</Link> with a separate Twitch login application and <code>/api/auth/callback/twitch</code>. Signing in does not connect a bot or grant staff access.</p>
    <h2>1. Register the Twitch application</h2>
    <ol><li>Open the <a href="https://dev.twitch.tv/console/apps">Twitch Developer Console</a> and create or select your application.</li><li>Register the exact callback URL shown in Community Bot's Twitch settings. For local development, use:</li></ol>
    <CodeBlock>{`http://localhost:3001/api/twitch/callback`}</CodeBlock>
    <p>For Dokploy, use your HTTPS dashboard hostname instead:</p>
    <CodeBlock>{`https://YOUR-DASHBOARD/api/twitch/callback`}</CodeBlock>
    <p>Copy the application's <strong>Client ID</strong> and generate or retrieve its <strong>Client Secret</strong>. Keep the secret private.</p>
    <p className="result"><strong>Ready when:</strong> the correct callback URL is registered and you have the two application values.</p>
    <h2>2. Save the application in Community Bot</h2>
    <ol><li>Open Settings → Twitch connection. In Guided setup, select <strong>Skip Discord</strong> or <strong>Next: Twitch</strong> to reach the same form. On a phone, find Settings under More.</li><li>Paste the client ID and client secret.</li><li>Choose <strong>Save Twitch application</strong>.</li></ol>
    <p className="result"><strong>Ready when:</strong> the creator and bot Connect buttons become available.</p>
    <div className="callout"><p><strong>Already connected on an older local build?</strong> Reconnect both accounts below so Twitch can grant the updated permissions. Then choose <strong>Join</strong> again.</p></div>
    <h2>3. Connect the creator</h2>
    <ol><li>Choose <strong>Connect creator</strong>.</li><li>On Twitch's consent screen, select your main streamer account and approve <code>channel:bot</code>.</li><li>Back in Community Bot, confirm the creator username matches your channel.</li></ol>
    <h2>4. Connect the bot</h2>
    <ol><li>Choose <strong>Connect bot</strong>.</li><li>On Twitch's consent screen, select the separate bot account. Check its username before approving <code>user:bot</code> and the chat read and write permissions.</li><li>If Twitch shows the creator instead, switch accounts there before authorizing. If needed, sign out of Twitch and sign into the bot account first.</li><li>Back in Community Bot, confirm the bot username is correct.</li></ol>
    <p className="result"><strong>Ready when:</strong> the dashboard lists the correct creator and bot usernames. Reconnect the relevant account if either is wrong.</p>
    <h2>5. Join and try one command</h2>
    <ol><li>Choose <strong>Join</strong> on the dashboard's Twitch panel.</li><li>Wait for a fresh connected heartbeat.</li><li>Open your Twitch channel chat and send <code>!uptime</code>.</li></ol>
    <p className="result"><strong>Done when:</strong> your bot replies with its process uptime. If you changed the prefix, use that prefix instead of <code>!</code>.</p>
    <p>Already using Fossabot? Keep it running and <Link href="/chat/">add a custom command or live timer</Link> for something it doesn’t handle.</p>
    <h2>Add another channel</h2>
    <p>Connect the primary creator and bot first. The owner can add up to nine secondary channels.</p>
    <ol><li>Register the secondary channels callback in the same Twitch application. Copy the value from <strong>Settings → Twitch connection</strong> or use <code>https://YOUR-DASHBOARD/api/twitch/channel/callback</code>.</li>
      <li>In <strong>Settings → Twitch channels</strong>, enter the channel login and choose <strong>Add Twitch channel</strong>.</li>
      <li>Choose <strong>Copy authorization link</strong> and send the generated <code>/api/twitch/channel/&lt;id&gt;</code> link to the broadcaster. The callback URL goes in the Twitch console only.</li>
      <li>The broadcaster signs in to Community Bot with their usual provider and approves <code>channel:bot</code> on the Twitch account that owns that channel. A Viewer account is enough. If the approval expires, open the link again.</li>
      <li>Return to Twitch channels, check the authorization status, and choose <strong>Enable channel</strong>. Create a harmless command for the new channel and try it once in its chat.</li></ol>
    <p>Secondary channels have their own commands, live timers, and mute state. Channel Points, staff role checks, the optional public page, and Discord going-live announcements use the primary channel.</p>
    <p>Use <strong>Pause channel</strong> to keep saved messages. <strong>Remove channel</strong> permanently deletes that channel’s commands and timers.</p>
    <h2>Built-in commands for the primary channel</h2>
    <table><thead><tr><th>Command</th><th>Reply</th></tr></thead><tbody>
      <tr><td><code>!uptime</code>, <code>!botuptime</code></td><td>Time since the Twitch worker started.</td></tr>
      <tr><td><code>!streamuptime</code></td><td>Current broadcast duration, or an offline reply.</td></tr>
      <tr><td><code>!serveruptime</code></td><td>OS-reported host uptime. Containers may share their host's clock.</td></tr>
      <tr><td><code>!commands</code></td><td>The available commands.</td></tr>
    </tbody></table>
    <p>The prefix is configurable. A channel-wide cooldown prevents rapid command replies.</p>
    <h2>What the quick controls do</h2>
    <table><thead><tr><th>Control</th><th>Result</th></tr></thead><tbody>
      <tr><td>Join</td><td>Starts listening to channel chat through EventSub.</td></tr>
      <tr><td>Leave</td><td>Stops listening and replying. Keeps the saved account connections.</td></tr>
      <tr><td>Mute replies</td><td>Keeps listening and stops chat posts. Unmuting starts a fresh countdown for live timers.</td></tr>
    </tbody></table>
    <p>Joining does not promise a Twitch bot badge or presence in the viewer list. Trust the worker's heartbeat to confirm it applied the requested state.</p>
    <h2>If something gets stuck</h2>
    <table><thead><tr><th>What you see</th><th>Do this next</th></tr></thead><tbody>
      <tr><td>Redirect mismatch</td><td>Copy the callback from Community Bot and compare it exactly with your Twitch application, including HTTP versus HTTPS.</td></tr>
      <tr><td>Wrong account connected</td><td>Reconnect that role and check the Twitch consent-screen username before accepting.</td></tr>
      <tr><td>Connected but no reply</td><td>Choose Unmute replies, check the configured prefix, and wait a few seconds between commands.</td></tr>
      <tr><td>Authorization error</td><td>Reconnect the affected account. Twitch may have revoked its permission.</td></tr>
    </tbody></table>
    <details><summary>Reference: login, scopes, and transport</summary><p>The owner signs in with Google. Viewers can also sign in with Discord or Twitch when configured. Twitch separately authorizes the creator and bot. The bot requests <code>user:read:chat</code>, <code>user:write:chat</code> and <code>user:bot</code>. Secondary channel consent comes from the broadcaster. Staff checks add <code>moderation:read</code>, <code>channel:read:vips</code> and <code>channel:read:subscriptions</code> to the primary creator’s permissions. Channel Points adds <code>channel:manage:redemptions</code>. See <Link href="/features/">Staff &amp; features</Link>. The worker uses EventSub WebSockets and Helix. For every channel it sends chat with an app access token and <code>for_source_only=true</code>. Stored creator and bot tokens are encrypted. For secondary channels the app saves authorization status without retaining the broadcaster’s token.</p></details>
    <p className="sources">Official references: <a href="https://dev.twitch.tv/docs/chat/authenticating/">Chat authentication</a> · <a href="https://dev.twitch.tv/docs/chat/send-receive-messages/">EventSub and Helix</a> · <a href="https://dev.twitch.tv/docs/api/reference/chat#send-chat-message">Shared Chat delivery</a> · <a href="https://twurple.js.org/">Twurple for dashboard authorization</a></p>
  </>;
}
