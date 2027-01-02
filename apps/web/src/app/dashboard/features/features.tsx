"use client";

import { LoadingState } from "@/components/loading-state";

import { useMutation, useQuery } from "@tanstack/react-query";
import { canAccess, type Subject } from "@community-bot/core/permissions";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FeatureToggle, PageHeading, Panel, PlatformIcon } from "@/components/dashboard-ui";
import { queryClient, trpc } from "@/utils/trpc";
import ChatTools from "./chat-tools";
import "./chat-tools.css";

export default function Features() {
  const access = useQuery(trpc.access.me.queryOptions());
  const search = useSearchParams();
  const tab = search.get("tab");
  const channelId = search.get("channel");
  const channelSearch = channelId && /^\d{1,20}$/.test(channelId) ? `&channel=${channelId}` : "";
  const kind = tab === "commands" ? "command" : tab === "timers" ? "timer" : null;
  const manageChat = access.data && canAccess(access.data, "features:manage", "twitch");
  return <>
    <PageHeading title="Features"
      description={kind === "command" ? "Reply to a keyword in Twitch chat. Pick names your other bots don’t use."
        : kind === "timer" ? "Post reminders while you’re live on Twitch. Muting or leaving resets the countdown."
        : "Turn tools on or off separately for Discord and Twitch."}
    />
    {manageChat && <nav className="feature-tabs" aria-label="Feature sections">
      <Link href="/dashboard/features" aria-current={!kind ? "page" : undefined}>Platforms</Link>
      <Link href={`/dashboard/features?tab=commands${channelSearch}`} aria-current={kind === "command" ? "page" : undefined}>Commands</Link>
      <Link href={`/dashboard/features?tab=timers${channelSearch}`} aria-current={kind === "timer" ? "page" : undefined}>Timers</Link>
    </nav>}
    {access.isPending && <LoadingState label="Checking access…" />}
    {access.error && <p className="notice error" role="alert">Couldn’t check access. <button className="button" onClick={() => void access.refetch()}>Try again</button></p>}
    {access.isSuccess && !kind && <PlatformFeatures access={access.data} />}
    {access.isSuccess && kind && (manageChat ? <ChatWorkspace kind={kind} channelId={channelId} />
      : <p className="notice" role="status">Only the creator or a Twitch admin can manage {kind}s. <Link href="/dashboard/features">Back to features</Link></p>)}
  </>;
}

function ChatWorkspace({ kind, channelId }: { kind: "command" | "timer"; channelId: string | null }) {
  const router = useRouter();
  const query = useQuery(trpc.targets.list.queryOptions());
  if (query.isPending) return <LoadingState label="Loading Twitch channels…" kind="form" />;
  if (query.error) return <p className="notice error" role="alert">Couldn’t load Twitch channels. <button className="button" onClick={() => void query.refetch()}>Try again</button></p>;
  const { primary, channels } = query.data.twitch;
  const secondary = channels.find((channel) => channel.id === channelId);
  const base = kind === "command" ? "/dashboard/features?tab=commands" : "/dashboard/features?tab=timers";
  if (channelId !== null && !secondary) return <p className="notice" role="status">This channel is unavailable. <Link href={base}>Open the primary channel</Link></p>;
  return <>
    {channels.length > 0 && <label className="field max-w-sm">Twitch channel
      <select value={channelId ?? ""} onChange={(event) => {
        const next = channels.find(({ id }) => id === event.target.value);
        router.push(next ? `${base}&channel=${next.id}` : base);
      }}>
        <option value="">{primary ? `#${primary.login} (primary)` : "Primary channel"}</option>
        {channels.map(({ id, login }) => <option value={id} key={id}>#{login}</option>)}
      </select>
    </label>}
    <ChatTools key={`${kind}:${channelId ?? "primary"}`} kind={kind} channelId={secondary?.id} channelName={secondary?.login ?? primary?.login} />
  </>;
}

function PlatformFeatures({ access }: { access: Subject }) {
  const query = useQuery(trpc.features.list.queryOptions());
  const update = useMutation(trpc.features.update.mutationOptions({
    onSuccess: async (_, { featureId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.features.list.queryKey() }),
        ...(featureId === "uptime" ? [queryClient.invalidateQueries({ queryKey: trpc.features.commandReference.queryKey() })] : []),
        ...(featureId === "channel-points" ? [queryClient.invalidateQueries({ queryKey: trpc.rewards.get.queryKey() })] : []),
      ]);
    },
  }));
  if (query.isPending) return <LoadingState label="Loading features…" />;
  if (query.error) return <p role="alert" className="notice error">Couldn’t load features. <button className="button" onClick={() => void query.refetch()}>Try again</button></p>;
  return <>
    {update.error && <p className="notice error" role="alert">{update.error.message}</p>}
    {update.isSuccess && <p className="notice success" role="status">Feature preference saved. The running services will apply it shortly.</p>}
    {!query.data.length && <p className="empty-state">No features are available for your current roles.</p>}
    <div className="feature-grid">
      {(["discord", "twitch"] as const).map((platform) => {
        const features = query.data.filter((item) => item.platform === platform);
        if (!features.length) return null;
        const label = platform === "discord" ? "Discord" : "Twitch";
        return <Panel key={platform} aria-label={label} className="feature-group">
          <header>
            <PlatformIcon platform={platform} />
            <h2>{label}</h2>
            <span>{features.filter((item) => item.enabled).length} of {features.length} on</span>
          </header>
          {features.map((feature) => {
            const allowed = canAccess(access, feature.capability, platform);
            const saving = update.isPending && update.variables.featureId === feature.id && update.variables.platform === platform;
            return <article key={feature.id} className="feature-row">
              <div>
                <h3>{feature.name}</h3>
                <p>{feature.description}</p>
                {!allowed && <p>Only an admin can change this feature.</p>}
                {feature.setupRequired && <p>The creator needs to enable the reward connection first.</p>}
                {feature.id === "presence" && allowed && <Link href="/dashboard/settings#discord-presence">Edit Discord presence</Link>}
                {feature.id === "channel-points" && canAccess(access, "redemptions:view", "twitch") &&
                  <Link href="/dashboard/rewards">{feature.setupRequired && access.owner ? "Set up channel points" : "Manage channel points"}</Link>}
              </div>
              <FeatureToggle enabled={feature.enabled} saving={saving}
                label={feature.name.startsWith(label) ? feature.name : `${label} · ${feature.name}`}
                disabled={!allowed || update.isPending || (feature.setupRequired && !feature.enabled)}
                onClick={() => update.mutate({ featureId: feature.id, platform, enabled: !feature.enabled, config: feature.config })} />
            </article>;
          })}
        </Panel>;
      })}
    </div>
  </>;
}
