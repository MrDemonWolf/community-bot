"use client";

import { PageHeading, Panel, roleNames } from "@/components/dashboard-ui";
import { InlineSpinner, LoadingState } from "@/components/loading-state";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Platform } from "@community-bot/core/permissions";
import { queryClient, trpc } from "@/utils/trpc";

const staffRoles = ["admin", "moderator", "vip", "subscriber"] as const;
const starterRoles = ["moderator", "vip", "subscriber"] as const;
const platformNames = { discord: "Discord", twitch: "Twitch" };
type StaffRole = (typeof staffRoles)[number];
type TwitchRole = "moderator" | "lead_moderator" | "vip" | "subscriber";

const isPerk = (role: string) => role === "vip" || role === "subscriber";

async function reload() {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: trpc.access.config.queryKey() }),
    queryClient.invalidateQueries({ queryKey: trpc.access.moderatorMappings.queryKey() }),
    queryClient.invalidateQueries({ queryKey: trpc.access.me.queryKey() }),
  ]);
}

export default function StaffAccess({ owner, platforms }: { owner: boolean; platforms: Platform[] }) {
  const config = useQuery(trpc.access.config.queryOptions(undefined, { enabled: owner }));
  const moderatorMappings = useQuery(trpc.access.moderatorMappings.queryOptions(undefined, { enabled: !owner }));
  const roles = useQuery(trpc.access.discordRoles.queryOptions(undefined, { enabled: platforms.includes("discord") }));
  const [provider, setProvider] = useState<Platform>(platforms.includes("discord") ? "discord" : "twitch");
  const [twitchRole, setTwitchRole] = useState<TwitchRole>("moderator");
  const [targetRole, setTargetRole] = useState<StaffRole>("moderator");
  const [message, setMessage] = useState("");
  const configure = useMutation(trpc.access.configure.mutationOptions({ onSuccess: async () => { setMessage("Role sync settings saved."); await reload(); } }));
  const save = useMutation(trpc.access.saveMapping.mutationOptions({ onSuccess: reload }));
  const remove = useMutation(trpc.access.deleteMapping.mutationOptions({ onSuccess: reload }));
  const data = config.data;
  const mappings = owner ? data?.mappings : moderatorMappings.data;
  const status = owner ? config : moderatorMappings;
  if (status.isPending) return <LoadingState label="Loading staff access…" kind="form" />;
  if (status.error || !mappings) return <p className="notice error" role="alert">{status.error?.message || "Access settings unavailable."}</p>;
  const error = configure.error || save.error || remove.error;
  const availableRoles = provider === "twitch" && isPerk(twitchRole) ? staffRoles.filter(isPerk) : staffRoles;

  function saveMapping(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    const form = new FormData(event.currentTarget);
    save.mutate({
      provider,
      sourceRoleId: String(form.get("sourceRoleId") ?? ""),
      role: owner ? targetRole : "moderator",
      scopes: owner ? platforms.filter((platform) => form.has(platform)) : [provider],
    }, { onSuccess: () => setMessage("Role mapping saved.") });
  }

  async function addStarterMappings() {
    setMessage("");
    try {
      for (const role of starterRoles) {
        if (mappings?.some((mapping) => mapping.provider === "twitch" && mapping.sourceRoleId === role && mapping.role === role)) continue;
        await save.mutateAsync({ provider: "twitch", sourceRoleId: role, role, scopes: ["twitch"] });
      }
      setMessage("Twitch starter mappings saved. Review the list above.");
    } catch { setMessage(""); }
  }

  return <>
    <PageHeading title="Staff access" description={owner
      ? "Set who can work on your bot. Your staff sign in with Google and link their Twitch or Discord accounts."
      : "Choose which roles get Mod access on the platforms you manage."} />
    {error && <p role="alert" className="notice error">{error.message}</p>}
    {message && <p role="status" className="notice success">{message}</p>}
    <p className="notice"><strong>Mappings apply automatically.</strong> Everyone with a matching verified role gets the access you pick here.</p>
    {owner && data && <Panel>
      <h2>Enable role checks</h2>
      <p>Role checks use your primary Twitch channel and the server in Discord connection settings.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        setMessage("");
        const form = new FormData(event.currentTarget);
        configure.mutate({
          permissionSyncTwitch: form.has("permissionSyncTwitch"),
          permissionSyncDiscord: form.has("permissionSyncDiscord"),
          twitchLeadModeratorIds: String(form.get("twitchLeadModeratorIds") ?? "").split(/[\s,]+/).filter(Boolean),
        });
      }}>
        <div className="role-checks">
          <label className="checkbox"><input name="permissionSyncDiscord" type="checkbox" defaultChecked={data.permissionSyncDiscord} />Check Discord server roles</label>
          <label className="checkbox"><input name="permissionSyncTwitch" type="checkbox" defaultChecked={data.permissionSyncTwitch} />Check Twitch community roles</label>
        </div>
        <details className="optional-settings">
          <summary>Twitch lead moderators ({data.twitchLeadModeratorIds.length} saved)</summary>
          <div className="field">
            <label htmlFor="twitch-lead-ids">Twitch user IDs</label>
            <textarea id="twitch-lead-ids" aria-describedby="twitch-lead-help" name="twitchLeadModeratorIds" defaultValue={data.twitchLeadModeratorIds.join("\n")} placeholder="One numeric Twitch user ID per line…" spellCheck={false} />
            <small id="twitch-lead-help">Ask trusted moderators to copy their Twitch ID from My accounts. Each ID must belong to a verified channel moderator. Save a mapping below to choose their dashboard role.</small>
          </div>
        </details>
        <div className="form-footer"><button className="button primary" disabled={configure.isPending}>
          {configure.isPending && <InlineSpinner />}{configure.isPending ? "Saving…" : "Save role checks"}
        </button></div>
      </form>
      {data.permissionSyncTwitch && <p className="notice mt-5">
        {data.twitchAppConfigured
          ? <>Twitch role checks need creator permission. <a href="/api/twitch/connect/broadcaster?returnTo=staff">Reauthorize the creator account</a> after enabling them.</>
          : <>Save your Twitch application in <Link href="/dashboard/settings#twitch-connection">Twitch connection settings</Link> before authorizing role checks.</>}
      </p>}
      {!data.discordOAuthConfigured && <p className="notice mt-5">To let staff link Discord, save the application ID, server ID and client secret in <Link href="/dashboard/settings#discord-connection">Discord connection settings</Link>.</p>}
    </Panel>}
    <h2 className="section-title">Map an existing role</h2>
    <Panel>
      <form onSubmit={saveMapping}>
        <div className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
          <label className="field">Where the role comes from
            <select value={provider} onChange={(event) => { setProvider(event.target.value as Platform); setTwitchRole("moderator"); setTargetRole("moderator"); }}>
              {platforms.includes("discord") && <option value="discord">Discord server role</option>}
              {platforms.includes("twitch") && <option value="twitch">Twitch native role</option>}
            </select>
          </label>
          <label className="field">Existing role
            {provider === "twitch" ? <select name="sourceRoleId" value={twitchRole} onChange={(event) => {
              const role = event.target.value as TwitchRole;
              setTwitchRole(role);
              setTargetRole(role === "lead_moderator" ? "admin" : role);
            }}>
              <option value="moderator">Moderator</option>
              <option value="lead_moderator">Lead moderator</option>
              {owner && <><option value="vip">VIP</option><option value="subscriber">Subscriber</option></>}
            </select> : <input name="sourceRoleId" autoComplete="off" list="discord-roles" required inputMode="numeric" placeholder="Paste a Discord role ID" />}
          </label>
          {provider === "discord" && <datalist id="discord-roles">{roles.data?.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</datalist>}
          {owner ? <>
            <div className="field">
              <label htmlFor="staff-role">Dashboard role</label>
              <select id="staff-role" aria-describedby="staff-role-help" name="role" value={targetRole} onChange={(event) => setTargetRole(event.target.value as StaffRole)}>
                {availableRoles.map((role) => <option key={role} value={role}>{roleNames[role]}</option>)}
              </select>
              <small id="staff-role-help">Admins manage bot tools and Mod access. Mods can mute Twitch replies and handle redemptions.</small>
            </div>
            <fieldset className="field" key={provider}><legend>Apply access to</legend>
              <label className="checkbox"><input name="discord" type="checkbox" defaultChecked={provider === "discord"} />Discord tools</label>
              <label className="checkbox"><input name="twitch" type="checkbox" defaultChecked={provider === "twitch"} />Twitch tools</label>
              <small>VIP and Subscriber unlock command perks. Choose Admin or Mod to grant staff tools.</small>
            </fieldset>
          </> : <p>This mapping grants <strong>{platformNames[provider]} Mod</strong> access.</p>}
        </div>
        <div className="form-footer"><button className="button primary" disabled={save.isPending}>{save.isPending && <InlineSpinner />}{save.isPending ? "Saving…" : "Save role mapping"}</button></div>
      </form>
      {provider === "discord" && roles.error && <p className="subtle mt-4">Discord role names could not be loaded. Paste the role ID from Discord.</p>}
    </Panel>
    <h2 className="section-title">Current mappings ({mappings.length})</h2>
    <Panel>
      {mappings.length ? <ul className="grant-list">{mappings.map((mapping) => <li key={mapping.id}>
        <div><strong>{platformNames[mapping.provider]} · {mapping.provider === "discord" ? roles.data?.find((role) => role.id === mapping.sourceRoleId)?.name || mapping.sourceRoleId : mapping.sourceRoleId.replaceAll("_", " ")}</strong>
          <span className="block">{roleNames[mapping.role]} → {mapping.scopes.map((platform) => platformNames[platform]).join(" + ")}</span>
          {mapping.provider === "twitch" && isPerk(mapping.sourceRoleId) && !isPerk(mapping.role) && <small>Inactive staff mapping</small>}</div>
        <button className="button danger" aria-label={`Remove mapping for ${mapping.provider} ${mapping.sourceRoleId} on ${mapping.scopes.join(" and ")}`} disabled={remove.isPending} onClick={() => { setMessage(""); remove.mutate({ id: mapping.id }, { onSuccess: () => setMessage("Role mapping removed.") }); }}>Remove mapping</button>
      </li>)}</ul> : <p>No mappings yet.</p>}
      {owner && <><div className="rule" /><h3>Use a Twitch starter set</h3>
        <p className="subtle">Adds Twitch moderators as Mods and keeps VIP and Subscriber command perks. Map trusted lead moderators to Admin separately.</p>
        <button className="button" disabled={save.isPending} onClick={() => void addStarterMappings()}>Add Twitch starter mappings</button>
      </>}
    </Panel>
  </>;
}
