import Link from "next/link";

export const metadata = { title: "Twitch commands and timers" };

export default function Chat() {
  return <>
    <h1>Commands and timers</h1>
    <p className="lead">Commands answer viewers. Timers post reminders while you’re live. You can keep Fossabot running alongside both.</p>
    <div className="chat-example" role="group" aria-label="Example custom command">
      <p><strong>Viewer</strong> <code>!schedule</code></p>
      <p><strong>Your bot</strong> We’re live on Tuesdays at 7 PM Central.</p>
    </div>
    <p className="example-note">The creator and <Link href="/features/">admins with Twitch access</Link> can open both tools from Overview. <Link href="/twitch/">Connect Twitch</Link> before testing chat.</p>
    <h2 id="commands">Add a command</h2>
    <ol>
      <li>Open <strong>Features → Commands</strong>, choose your Twitch channel, then choose <strong>Add command</strong>.</li>
      <li>Enter <code>schedule</code>. The dashboard adds your prefix. Pick a name your other bots don’t answer.</li>
      <li>Write a one-line reply, turn on <strong>Enabled</strong> and choose <strong>Save command</strong>.</li>
      <li>From a viewer or creator account, type <code>!schedule</code> in your Twitch chat. Use your own prefix if you changed it.</li>
    </ol>
    <p>Chat commands work offline too. Enabled command names for the primary channel appear on its public page if you’ve turned that page on. When Twitch uptime commands are on, viewers can use <code>!commands</code> in the primary channel. Secondary channels support custom replies and live timers only.</p>
    <p><strong>During Shared Chat</strong>, the bot ignores commands mirrored from another channel. It sends replies, timer reminders and reward responses only to their own channel.</p>
    <h2 id="timers">Schedule a live reminder</h2>
    <ol>
      <li>Open <strong>Features → Timers</strong>, choose your Twitch channel, then choose <strong>Add timer</strong>.</li>
      <li>Give it a private name like <strong>Stretch break</strong>. Choose an interval from 1 to 1,440 minutes.</li>
      <li>Write the message viewers will see. Turn on <strong>Enabled</strong> and choose <strong>Save timer</strong>.</li>
    </ol>
    <p className="result">A 15-minute timer waits a full 15 minutes after the bot sees your live stream. If several are due together, the bot spaces them at least a minute apart.</p>
    <p>Editing a timer, pausing it, muting chat, leaving the channel or going offline resets the countdown. The bot skips missed posts. It checks stream status about every 30 seconds.</p>
    <div className="callout"><p><strong>Keep messages public-safe.</strong> Commands and timers send plain text to chat. Use one line of up to 500 characters. Keep tokens and private links out of both.</p></div>
    <h2>Change or pause a message</h2>
    <p>Use the switch beside an item to pause it without losing your text. Choose <strong>Edit</strong> to change it or <strong>Delete</strong> to remove it after confirmation.</p>
    <details><summary>Why did two bots reply?</summary>
      <p>Community Bot and Fossabot run independently. Pause the duplicate in one bot, or give your custom command a different name. Check both sets of timers for repeated reminders.</p>
    </details>
    <details><summary>Why didn’t the bot post?</summary>
      <p>Check that the item is on and Twitch shows a recent connected status in Overview. Choose <strong>Unmute replies</strong> if needed. Wait a few seconds between commands. Timers also need a confirmed live stream and a full interval.</p>
    </details>
  </>;
}
