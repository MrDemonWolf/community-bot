"use client";

import { LoadingState } from "@/components/loading-state";

import { ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, Terminal, Timer } from "lucide-react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { COMMAND_DEFINITIONS } from "@community-bot/core/commands";
import { canAccess } from "@community-bot/core/permissions";
import { PageHeading, PlatformIcon, StatusBadge } from "@/components/dashboard-ui";
import { trpc, queryClient } from "@/utils/trpc";
import { navigationFor } from "@/components/navigation";

const commandsHref = "/dashboard/features?tab=commands";
const timersHref = "/dashboard/features?tab=timers";
const twitchTools = [
  { id: "commands", href: commandsHref, label: "Twitch commands", icon: Terminal },
  { id: "timers", href: timersHref, label: "Twitch timers", icon: Timer },
] as const;

export default function Dashboard() {
  const accessQuery = useQuery(trpc.access.me.queryOptions());
  const reference = useQuery(trpc.features.commandReference.queryOptions());
  const query = useQuery(trpc.settings.get.queryOptions(undefined, { refetchInterval: 5000 }));
  const control = useMutation(trpc.settings.control.mutationOptions({
    onSuccess: () => queryClient.invalidateQueries({ queryKey: trpc.settings.get.queryKey() }),
  }));
  const settings = query.data;
  if ((query.isPending || accessQuery.isPending) && !query.error && !accessQuery.error) return <LoadingState label="Loading your workspace…" />;
  if (query.error || !settings || accessQuery.error || !accessQuery.data) return <p className="notice error" role="alert">
    Your workspace could not be loaded. <button className="button" onClick={() => { void query.refetch(); void accessQuery.refetch(); }}>Try again</button>
  </p>;
  const access = accessQuery.data;
  const commands = reference.data;
  const builtIns = commands?.discord || commands?.twitch ? COMMAND_DEFINITIONS : [];
  const count = builtIns.length + (commands?.custom.length ?? 0);
  const setupNeeded = access.owner && !settings.setupComplete && !settings.discordConfigured && !(settings.bot.connected && settings.broadcaster.connected);
  const manageTwitchChat = canAccess(access, "features:manage", "twitch");
  const manageDiscordFeatures = canAccess(access, "features:manage", "discord");
  const tools = [
    ...(manageTwitchChat ? twitchTools : []),
    ...navigationFor(access, settings.publicPageEnabled).filter((item) => ["features", "rewards", "staff", "settings"].includes(item.id)),
  ];

  const shortcuts: Record<string, string> = {
    features: "Manage bot features",
    rewards: "Review redemptions",
    settings: "Edit your profile",
    staff: "Manage staff roles",
  };

  return <>
    <PageHeading title="Overview"
      description={setupNeeded ? "Connect Discord or Twitch to get started. You can add the other later." : `${settings.botName} · Connections and tools`}
      actions={setupNeeded
        ? <Link href="/setup" className="button primary">Continue setup <ArrowRight size={16} aria-hidden="true" /></Link>
        : settings.publicPageEnabled && <Link className="button" href="/channel" target="_blank" rel="noreferrer">Public page <ArrowUpRight aria-hidden="true" size={15} /></Link>} />
    {control.error && <p role="alert" className="notice error">{control.error.message}</p>}
    {control.isSuccess && <p role="status" className="notice">Request saved. The service status below will confirm the change.</p>}
    <div className="overview-layout">
      <section className="connections" aria-labelledby="connections-title">
        <header className="connections-heading"><h2 id="connections-title">Connections</h2><p>Updates every 5 seconds</p></header>
        {(["discord", "twitch"] as const).filter((service) => canAccess(access, "dashboard:view", service)).map((service) => {
          const runtime = settings.runtimes.find((item) => item.service === service);
          const configured = service === "discord" ? settings.discordConfigured : settings.broadcaster.connected && settings.bot.connected;
          const accountName = settings.botNames ? settings.botNames[service] : runtime?.identity;
          const enabled = service === "discord" ? settings.discordEnabled : settings.twitchEnabled;
          const state = !configured ? "Setup needed"
            : !runtime ? "Waiting for bot"
            : runtime.stale ? "No recent update"
            : runtime.state.replaceAll("_", " ").replace(/^./, (character) => character.toUpperCase());
          const connected = configured && !runtime?.stale && (runtime?.state === "connected" || runtime?.state === "muted");
          const connect = canAccess(access, "bot:connect", service);
          const mute = service === "twitch" && canAccess(access, "bot:mute", "twitch");
          const reviewTwitch = service === "twitch" && access.owner && configured && enabled && !runtime?.stale
            && (runtime?.state === "waiting" || runtime?.state === "error");
          const setupHint = service === "discord" ? "Add your application ID and bot token." : "Link your creator and bot accounts for chat.";
          return <section className="connection-card" key={service} aria-label={service === "discord" ? "Discord connection" : "Twitch connection"}>
            <div className="connection-summary">
              <PlatformIcon platform={service} />
              <div className="connection-identity">
                <div className="connection-title"><h3>{service === "discord" ? "Discord" : "Twitch"}</h3><StatusBadge good={connected}>{state}</StatusBadge></div>
                {configured && <p>{accountName || "Waiting for bot identity"}{service === "twitch" && settings.channelName && <> · #{settings.channelName}</>}</p>}
              </div>
            </div>
            <div className="connection-body">
              <p className="service-detail">{!configured
                ? access.owner ? setupHint : "The creator needs to finish connecting this service."
                : runtime?.stale ? "This bot hasn't sent a recent update. Its connection cannot be confirmed."
                  : runtime?.detail || (enabled ? "Connection requested. Waiting for the bot to confirm." : "Credentials are ready. Choose Join to request a connection.")}</p>
              {configured && <p className="connection-desired">Requested: {enabled ? "connected" : "paused"}{service === "twitch" && settings.twitchMuted ? " · Replies muted" : ""}{service === "discord" && !enabled ? " · Bot stays in your server" : ""}</p>}
              {configured && service === "twitch" && runtime && !runtime.stale && <StreamDetails metadata={runtime.metadata} />}
              {configured && <p className="connection-freshness">{runtime?.heartbeatAt ? <>Last update <time dateTime={runtime.heartbeatAt}>{new Date(runtime.heartbeatAt).toLocaleTimeString()}</time>{runtime.stale ? " · Out of date" : ""}</> : "No bot update received yet"}</p>}
            </div>
            <div className="actions connection-actions">
              {!configured && access.owner ? <Link className="button" href={`/dashboard/settings#${service}-connection`}>Set up {service === "discord" ? "Discord" : "Twitch"}</Link> : <>
                {connect && <>
                  <button className="button primary" disabled={!configured || control.isPending || enabled}
                    onClick={() => control.mutate({ service, action: "join" })}>Join</button>
                  <button className="button" disabled={!enabled || control.isPending}
                    onClick={() => control.mutate({ service, action: "leave" })}>Leave</button>
                </>}
                {mute && <button className="button" disabled={!configured || control.isPending}
                  onClick={() => control.mutate({ service, action: settings.twitchMuted ? "unmute" : "mute" })}>
                  {settings.twitchMuted ? "Unmute replies" : "Mute replies"}
                </button>}
                {reviewTwitch && <Link className="button" href="/dashboard/settings#twitch-connection">Review Twitch connection</Link>}
              </>}
              {!connect && !mute && <span className="subtle">View only</span>}
            </div>
          </section>;
        })}
      </section>
      {tools.length > 0 && <nav className="workspace-tools" aria-label="Workspace tools">
        <h2>Quick links</h2>
        {tools.map(({ id, href, label, icon: Icon }) => <Link href={href} key={id} className="workspace-tool">
          <Icon size={18} aria-hidden="true" /><span>{shortcuts[id] ?? label}</span><ChevronRight size={16} aria-hidden="true" />
        </Link>)}
      </nav>}
      <details className="command-reference">
        <summary>
          <Terminal size={18} aria-hidden="true" /> Command reference
          {commands && <span className="subtle">{count} {count === 1 ? "command" : "commands"}</span>}
          <ChevronDown size={17} aria-hidden="true" />
        </summary>
        <div className="command-reference-content">
          {reference.isPending && <p role="status">Loading commands…</p>}
          {reference.error && <p role="alert">Couldn’t load commands. <button className="button" onClick={() => void reference.refetch()}>Try again</button></p>}
          {commands && <p>
            {!count && "No commands are enabled. "}
            {(commands.twitch || commands.custom.length > 0) && <>Use <code>{settings.commandPrefix}</code> in Twitch chat. </>}
            {commands.discord && <>Use <code>/</code> in Discord. </>}
            {manageTwitchChat ? <Link href={commandsHref}>Manage Twitch commands</Link>
              : manageDiscordFeatures ? <Link href="/dashboard/features">Manage Discord features</Link>
                : "Ask a workspace admin to configure commands."}
          </p>}
          {commands && count > 0 && <table className="command-list"><thead><tr><th scope="col">Command</th><th scope="col">What it does</th></tr></thead>
            <tbody>{builtIns.map(({ name, description }) => <tr key={name}>
              <td><div className="flex flex-wrap gap-2">{commands.twitch && <code>{settings.commandPrefix}{name}</code>}{commands.discord && <code>/{name}</code>}</div></td><td>{description}</td>
            </tr>)}
            {commands.custom.map((name) => <tr key={name}><td><code>{settings.commandPrefix}{name}</code></td><td>Custom Twitch command.</td></tr>)}</tbody>
          </table>}
        </div>
      </details>
    </div>
  </>;
}

function StreamDetails({ metadata }: { metadata: unknown }) {
  if (!metadata || typeof metadata !== "object") return null;
  const stream = metadata as Record<string, unknown>;
  if (stream.live !== true && stream.live !== false) return null;
  return <div className="connection-stream">
    <StatusBadge good={stream.live}>{stream.live ? "Stream is live" : "Stream is offline"}</StatusBadge>
    {stream.live && <div>
      {typeof stream.title === "string" && <p className="stream-title">{stream.title}</p>}
      <p className="subtle mb-0">{typeof stream.category === "string" ? stream.category : "No category"}
        {typeof stream.viewers === "number" && Number.isFinite(stream.viewers) ? ` · ${stream.viewers.toLocaleString()} viewers` : ""}</p>
    </div>}
  </div>;
}
