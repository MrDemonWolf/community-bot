"use client";

import type { AppRouter } from "@community-bot/api/routers/index";
import { canAccess, type Subject } from "@community-bot/core/permissions";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Panel, StatusBadge } from "@/components/dashboard-ui";
import { LoadingState } from "@/components/loading-state";
import { Modal } from "@/components/modal";
import { queryClient, trpc } from "@/utils/trpc";

type Targets = inferRouterOutputs<AppRouter>["targets"]["list"];
type TwitchChannel = Targets["twitch"]["channels"][number];
type DiscordGuild = Targets["discord"]["guilds"][number];

const refreshTargets = () => queryClient.invalidateQueries({ queryKey: trpc.targets.list.queryKey() });

export function TwitchChannels({ access, active }: { access: Subject; active: boolean }) {
  const query = useQuery(trpc.targets.list.queryOptions(undefined, { enabled: active }));
  const add = useMutation(trpc.targets.addTwitch.mutationOptions({ onSuccess: refreshTargets }));
  const configure = useMutation(trpc.targets.configureTwitch.mutationOptions({ onSuccess: refreshTargets }));
  const remove = useMutation(trpc.targets.removeTwitch.mutationOptions({ onSuccess: async () => { setRemoving(null); await refreshTargets(); } }));
  const [removing, setRemoving] = useState<TwitchChannel | null>(null);
  const [login, setLogin] = useState("");
  const busy = add.isPending || configure.isPending || remove.isPending;
  const error = query.error || add.error || configure.error;
  const manage = canAccess(access, "features:manage", "twitch");
  const mute = canAccess(access, "bot:mute", "twitch");

  return <Panel id="twitch-channels" aria-labelledby="twitch-channels-title" className="scroll-mt-24">
    <div className="panel-header"><div><h2 id="twitch-channels-title">Twitch channels</h2>
      <p>Manage additional Twitch channels. Staff role checks and Channel Points use the primary channel.</p></div></div>
    {active && query.isPending && <LoadingState label="Loading Twitch channels…" kind="form" />}
    {error && <p className="notice error" role="alert">{error.message}</p>}
    {query.data && <>
      {query.data.twitch.primary && <div className="flex flex-wrap items-center gap-2">
        <strong>#{query.data.twitch.primary.login}</strong><StatusBadge good>Primary channel</StatusBadge>
        {access.owner && <Link className="underline" href="/dashboard/settings#twitch-connection">Connection settings</Link>}
      </div>}
      {query.data.twitch.channels.length ? <ul className="mt-4 space-y-4">{query.data.twitch.channels.map((channel) => <li key={channel.id} className="border-t border-[var(--line)] pt-4">
        <h3>#{channel.login}</h3>
        <p className="subtle">{channel.authorized ? channel.enabled ? channel.muted ? "Enabled · replies muted" : "Enabled in settings" : "Authorized · paused" : "Waiting for broadcaster authorization"}</p>
        {access.owner && (channel.authorized ? <details className="optional-settings mb-3">
          <summary>Reconnect broadcaster</summary><AuthorizationLink id={channel.id} />
        </details> : <AuthorizationLink id={channel.id} />)}
        <div className="actions">
          {manage && <button className="button" type="button" disabled={busy || (!channel.authorized && !channel.enabled)}
            onClick={() => configure.mutate({ id: channel.id, enabled: !channel.enabled })}>{channel.enabled ? "Pause channel" : "Enable channel"}</button>}
          {mute && <button className="button" type="button" disabled={busy || !channel.enabled}
            onClick={() => configure.mutate({ id: channel.id, muted: !channel.muted })}>{channel.muted ? "Unmute replies" : "Mute replies"}</button>}
          {manage && <Link className="button" href={`/dashboard/features?tab=commands&channel=${channel.id}`}>Commands</Link>}
          {access.owner && <button className="button danger" type="button" disabled={busy}
            onClick={() => { remove.reset(); setRemoving(channel); }}>Remove channel</button>}
        </div>
      </li>)}</ul> : <p className="subtle mt-4">No secondary channels added.</p>}
    </>}
    {access.owner && <form className="mt-6" onSubmit={(event) => {
      event.preventDefault();
      add.mutate({ login }, { onSuccess: () => setLogin("") });
    }}>
      <label className="field">Twitch channel login
        <input autoComplete="off" autoCapitalize="none" pattern="[A-Za-z0-9_]{1,25}" maxLength={25} required
          value={login} onChange={(event) => setLogin(event.target.value)} placeholder="channel_name" />
      </label>
      <div className="form-footer"><button className="button primary" disabled={busy}>{add.isPending ? "Adding…" : "Add Twitch channel"}</button></div>
    </form>}
    <Modal open={active && Boolean(removing)} onClose={() => { if (!remove.isPending) setRemoving(null); }} labelledBy="remove-channel-title">
      {removing && <div>
        <h2 id="remove-channel-title">Remove #{removing.login}?</h2>
        <p>This permanently deletes the channel’s commands and timers from Community Bot.</p>
        {remove.error && <p className="notice error" role="alert">{remove.error.message}</p>}
        <div className="actions">
          <button type="button" className="button" autoFocus disabled={remove.isPending} onClick={() => setRemoving(null)}>Cancel</button>
          <button type="button" className="button danger" disabled={remove.isPending} onClick={() => remove.mutate({ id: removing.id })}>
            {remove.isPending ? "Removing…" : "Remove channel"}
          </button>
        </div>
      </div>}
    </Modal>
  </Panel>;
}

function AuthorizationLink({ id }: { id: string }) {
  const [origin, setOrigin] = useState("");
  const [feedback, setFeedback] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const url = origin && `${origin}/api/twitch/channel/${id}`;
  return <div className="mb-3">
    <label className="field">Broadcaster authorization link
      <input value={url} readOnly onFocus={(event) => event.target.select()} />
      <small>Send this link to the channel’s broadcaster to authorize or reconnect the bot.</small>
    </label>
    <button className="button" type="button" disabled={!url} onClick={async () => {
      try { await navigator.clipboard.writeText(url); setFeedback("Authorization link copied."); }
      catch { setFeedback("Select the authorization link above and copy it manually."); }
    }}>Copy authorization link</button>
    {feedback && <p className="subtle mt-2" role="status">{feedback}</p>}
  </div>;
}

export function DiscordAnnouncements({ owner, active }: { owner: boolean; active: boolean }) {
  const query = useQuery(trpc.targets.list.queryOptions(undefined, { enabled: active }));
  const add = useMutation(trpc.targets.addDiscord.mutationOptions({ onSuccess: refreshTargets }));
  const configure = useMutation(trpc.targets.configureDiscord.mutationOptions({ onSuccess: refreshTargets }));
  const [guildId, setGuildId] = useState("");
  const [newId, setNewId] = useState("");
  const guilds = query.data?.discord.guilds ?? [];
  const guild = guilds.find((item) => item.id === guildId) ?? guilds[0];
  const primaryId = query.data?.discord.primaryId;
  const error = query.error || add.error || configure.error;

  return <Panel id="discord-announcements" aria-labelledby="discord-announcements-title" className="scroll-mt-24">
    <div className="panel-header"><div><h2 id="discord-announcements-title">Discord announcements</h2>
      <p>Choose where the bot posts when the primary Twitch channel goes live.</p></div></div>
    {active && query.isPending && <LoadingState label="Loading Discord servers…" kind="form" />}
    {error && <p className="notice error" role="alert">{error.message}</p>}
    {guild && <>
      <label className="field">Discord server
        <select value={guild.id} onChange={(event) => { configure.reset(); setGuildId(event.target.value); }}>
          {guilds.map((item) => <option key={item.id} value={item.id}>{item.name}{item.id === primaryId ? " (primary)" : ""}</option>)}
        </select>
      </label>
      <div className="actions mb-4"><StatusBadge good={guild.enabled}>{guild.enabled ? "Enabled in settings" : "Paused"}</StatusBadge>
        <button type="button" className="button" disabled={configure.isPending} onClick={() => configure.mutate({ id: guild.id, enabled: !guild.enabled })}>
          {guild.enabled ? "Pause server" : "Enable server"}
        </button>
      </div>
      {guild.enabled && <AnnouncementChannels key={guild.id} guild={guild} active={active} />}
    </>}
    {!guild && query.data && <p className="subtle">No announcement servers added yet.</p>}
    {owner && <form className="mt-6" onSubmit={(event) => {
      event.preventDefault();
      add.mutate({ id: newId }, { onSuccess: ({ id }) => { setGuildId(id); setNewId(""); } });
    }}>
      <label className="field">Discord server ID
        <input required autoComplete="off" inputMode="numeric" pattern="[0-9]{17,20}" maxLength={20} value={newId} onChange={(event) => setNewId(event.target.value)} />
        <small>Invite the bot to the server first. Copy the server ID from Discord’s Developer Mode.</small>
      </label>
      <div className="actions">
        <button className="button primary" disabled={add.isPending}>{add.isPending ? "Adding…" : "Add Discord server"}</button>
        {primaryId && !guilds.some(({ id }) => id === primaryId) && <button className="button" type="button" disabled={add.isPending}
          onClick={() => add.mutate({ id: primaryId }, { onSuccess: ({ id }) => setGuildId(id) })}>Add primary server</button>}
      </div>
    </form>}
  </Panel>;
}

function AnnouncementChannels({ guild, active }: { guild: DiscordGuild; active: boolean }) {
  const channels = useQuery(trpc.targets.discordChannels.queryOptions({ id: guild.id }, { enabled: active }));
  const setAnnouncement = useMutation(trpc.targets.setAnnouncement.mutationOptions({ onSuccess: refreshTargets }));
  const [selected, setSelected] = useState("");
  const destinations = guild.announcements.filter(({ enabled }) => enabled);
  const available = (channels.data ?? []).filter((channel) => !destinations.some(({ channelId }) => channel.id === channelId));
  const effective = available.some(({ id }) => id === selected) ? selected : available[0]?.id;
  const error = channels.error || setAnnouncement.error;

  return <div>
    <h3>Announcement channels</h3>
    {error && <p className="notice error" role="alert">{error.message}</p>}
    {destinations.length ? <ul className="grant-list">{destinations.map(({ channelId }) => {
      const name = channels.data?.find(({ id }) => id === channelId)?.name;
      return <li key={channelId}>
        <span>{name ? "#" + name : "Channel " + channelId}</span>
        <button type="button" className="button" disabled={setAnnouncement.isPending}
          onClick={() => setAnnouncement.mutate({ guildId: guild.id, channelId, enabled: false })}>Stop announcements</button>
      </li>;
    })}</ul> : <p className="subtle">No announcement channels enabled.</p>}
    {active && channels.isPending && <LoadingState label="Loading Discord channels…" kind="form" />}
    {effective && <form onSubmit={(event) => {
      event.preventDefault();
      setAnnouncement.mutate({ guildId: guild.id, channelId: effective, enabled: true });
    }}>
      <label className="field">Add an announcement channel
        <select value={effective} onChange={(event) => setSelected(event.target.value)}>
          {available.map(({ id, name }) => <option key={id} value={id}>#{name}</option>)}
        </select>
      </label>
      <button className="button primary" disabled={setAnnouncement.isPending}>Enable announcements</button>
    </form>}
    {!available.length && channels.isSuccess && <p className="subtle">No additional text channels are available.</p>}
  </div>;
}
