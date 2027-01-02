"use client";

import { PageHeading, Panel, StatusBadge } from "@/components/dashboard-ui";
import { InlineSpinner, LoadingState } from "@/components/loading-state";

import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@community-bot/api/routers/index";
import { canAccess } from "@community-bot/core/permissions";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { trpc, queryClient } from "@/utils/trpc";

type Reward = inferRouterOutputs<AppRouter>["rewards"]["get"]["rewards"][number];
const value = (form: FormData, key: string) => String(form.get(key) ?? "");
const refreshData = async () => { await queryClient.invalidateQueries(); };

export default function Rewards() {
  const access = useQuery(trpc.access.me.queryOptions());
  const query = useQuery(trpc.rewards.get.queryOptions(undefined, { refetchInterval: 10000 }));
  const configure = useMutation(trpc.rewards.configure.mutationOptions({ onSuccess: refreshData }));
  const refresh = useMutation(trpc.rewards.refresh.mutationOptions({ onSuccess: refreshData }));
  const create = useMutation(trpc.rewards.create.mutationOptions({ onSuccess: refreshData }));
  const resolve = useMutation(trpc.rewards.resolve.mutationOptions({ onSuccess: refreshData }));
  const data = query.data;
  if ((query.isPending || access.isPending) && !query.error && !access.error) return <LoadingState label="Loading channel points…" />;
  if (query.error || access.error || !data || !access.data) return <p role="alert" className="notice error">{query.error?.message || access.error?.message || "Channel points are unavailable."}</p>;
  const admin = canAccess(access.data, "features:manage", "twitch");
  const manage = canAccess(access.data, "redemptions:manage", "twitch");
  const ready = data.enabled && data.configured && data.authorized && data.eligible === true;
  const pending = data.redemptions.filter((item) => item.status === "pending");
  const error = configure.error || refresh.error || create.error || resolve.error;
  return <>
    <PageHeading title="Channel points"
      description={admin ? "Create rewards and review redemptions on the primary Twitch channel." : "Review the primary Twitch channel’s rewards and pending redemptions."}
      actions={ready && manage && <button className="button" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
        {refresh.isPending && <InlineSpinner />}{refresh.isPending ? "Refreshing…" : "Refresh from Twitch"}
      </button>} />
    {ready && refresh.isSuccess && !error && <p role="status" className="notice success">Rewards refreshed from Twitch.</p>}
    {resolve.isSuccess && !error && <p role="status" className="notice success">
      {resolve.variables.status === "fulfilled" ? "Redemption fulfilled." : "Redemption canceled and points refunded."}
    </p>}
    {error && <p role="alert" className="notice error">{error.message}</p>}
    <Panel className="reward-connection">
      <div className="panel-header">
        <h2>Creator permission</h2>
        <StatusBadge good={ready}>
          {!data.enabled ? "Connection disabled" : !data.configured ? "Creator setup needed" :
            !data.authorized ? "Authorization needed" : data.eligible === false ? "Creator not eligible" :
            ready ? "Authorized & eligible" : "Checking eligibility"}
        </StatusBadge>
      </div>
      {!data.enabled
        ? <p>Connect a Twitch Affiliate or Partner account to manage Channel Points.</p>
        : !data.twitchAppConfigured ? <p>Save the Twitch application before authorizing rewards.</p>
        : data.reason && <p>{data.reason}</p>}
      {access.data.owner ? <div className="actions">
        {!data.enabled ? <button className="button primary" disabled={configure.isPending} onClick={() => configure.mutate({ enabled: true })}>
          {configure.isPending ? "Enabling…" : "Enable reward connection"}
        </button> : <>
          {data.twitchAppConfigured
            ? <a className="button primary" href="/api/twitch/connect/broadcaster?returnTo=rewards">{data.authorized ? "Review creator authorization" : "Authorize rewards on Twitch"}</a>
            : <Link className="button primary" href="/dashboard/settings#twitch-connection">Set up Twitch</Link>}
          <button className="button" disabled={configure.isPending} onClick={() => configure.mutate({ enabled: false })}>
            {configure.isPending ? "Disabling…" : "Disable reward connection"}
          </button>
        </>}
      </div> : !ready && <p className="subtle">Ask the creator to enable rewards and authorize their Twitch account.</p>}
    </Panel>
    {(ready || pending.length > 0) && <Panel className="reward-queue" aria-labelledby="queue-title">
      <header className="panel-header">
        <h2 id="queue-title">Redemption queue</h2>
        <span className="subtle">{pending.length} pending</span>
      </header>
      {!pending.length && <p>You're caught up. New redemptions will appear here.</p>}
      {pending.map((item) => {
        const reward = data.rewards.find((reward) => reward.rewardId === item.rewardId);
        const blocked = !ready ? "Reconnect Twitch rewards before reviewing this request."
          : !manage ? "Your role can only view this request."
          : item.actionState === "processing" ? "This request is already being processed."
          : !reward ? "Refresh from Twitch to check whether this reward is still available."
          : !reward.isManaged ? "Manage this redemption in the app that created the reward." : null;
        const saving = resolve.isPending && resolve.variables.redemptionId === item.redemptionId;
        return <article key={item.redemptionId}>
          <div>
            <h3>{reward?.title || "Channel reward"}</h3>
            <p className="subtle">{item.userLogin} · {new Date(item.receivedAt).toLocaleString()} · {item.actionState}</p>
            {item.input && <p>{item.input}</p>}
            {blocked && <p className="subtle">{blocked}</p>}
          </div>
          <div className="actions">
            <button className="button primary" disabled={!!blocked || resolve.isPending}
              onClick={() => resolve.mutate({ redemptionId: item.redemptionId, status: "fulfilled" })}>
              {saving && resolve.variables.status === "fulfilled" ? "Fulfilling…" : "Mark fulfilled"}
            </button>
            <button className="button" disabled={!!blocked || resolve.isPending}
              onClick={() => resolve.mutate({ redemptionId: item.redemptionId, status: "canceled" })}>
              {saving && resolve.variables.status === "canceled" ? "Refunding…" : "Cancel & refund"}
            </button>
          </div>
        </article>;
      })}
    </Panel>}
    {admin && <section className="panel" hidden={!ready}>
      <h2>Create a reward</h2>
      <p className="subtle mb-5">Choose a title and a points cost. You can add a chat reply after creating the reward.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!ready || create.isPending) return;
        const form = new FormData(event.currentTarget);
        create.mutate({ title: value(form, "title"), prompt: value(form, "prompt"),
          cost: Number(value(form, "cost")), userInputRequired: form.get("userInputRequired") === "on" });
      }}>
        <fieldset disabled={!ready || create.isPending} className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
          <label className="field">Reward title<input name="title" maxLength={45} required placeholder="Hydrate the wolf" /></label>
          <label className="field">Points cost<input name="cost" type="number" min={1} step={1} required defaultValue={100} /></label>
          <label className="field full">Viewer prompt<input name="prompt" maxLength={200} placeholder="Optional instructions for your viewers" /></label>
          <label className="checkbox"><input type="checkbox" name="userInputRequired" />Ask the viewer for a message</label>
        </fieldset>
        <div className="form-footer">
          <button className="button primary" disabled={!ready || create.isPending}>{create.isPending && <InlineSpinner />}{create.isPending ? "Creating…" : "Create reward"}</button>
          {create.isSuccess && <span className="subtle" role="status">Reward created. Find it below.</span>}
        </div>
      </form>
    </section>}
    {(ready || data.rewards.length > 0) && <>
      <h2 className="section-title">Your rewards</h2>
      <div className="grid gap-5">{data.rewards.length ? data.rewards.map((reward) =>
        <RewardEditor key={reward.rewardId} reward={reward} editable={admin && ready && reward.isManaged} />
      ) : <div className="empty-state">No rewards yet.</div>}</div>
    </>}
  </>;
}

function RewardEditor({ reward, editable }: { reward: Reward; editable: boolean }) {
  const [message, setMessage] = useState("");
  const update = useMutation(trpc.rewards.update.mutationOptions({ onSuccess: async () => { setMessage("Reward saved."); await refreshData(); } }));
  return <section className="panel"><div className="panel-header"><div><h3>{reward.title}</h3><p>{reward.cost.toLocaleString()} points · {reward.isManaged ? "Managed by this app" : "Created outside this app"}</p></div><span className={reward.isEnabled ? "status good" : "status"}>{reward.isEnabled ? "Enabled" : "Paused"}</span></div>{!editable ? <><p>{reward.prompt}</p><p className="subtle">{reward.isManaged ? "Your role can view this reward." : "Manage this reward in the app that created it."}</p></> : <form onSubmit={(event) => { event.preventDefault(); setMessage(""); const form = new FormData(event.currentTarget); update.mutate({ rewardId: reward.rewardId, title: value(form, "title"), prompt: value(form, "prompt"), cost: Number(value(form, "cost")), isEnabled: form.get("isEnabled") === "on", userInputRequired: form.get("userInputRequired") === "on", chatResponse: value(form, "chatResponse") || null, autoFulfill: form.get("autoFulfill") === "on" }); }}><div className="grid grid-cols-1 gap-[18px] md:grid-cols-2"><label className="field">Title<input name="title" maxLength={45} required defaultValue={reward.title} /></label><label className="field">Points cost<input name="cost" type="number" min={1} step={1} required defaultValue={reward.cost} /></label><label className="field full">Viewer prompt<input name="prompt" maxLength={200} defaultValue={reward.prompt} /></label><label className="field full">Bot chat response<textarea name="chatResponse" maxLength={500} defaultValue={reward.chatResponse ?? ""} placeholder="Optional message sent when this reward is redeemed" /><small>Leave blank for no automated chat reply.</small></label><label className="checkbox"><input name="userInputRequired" type="checkbox" defaultChecked={reward.userInputRequired} />Require viewer message</label><label className="checkbox"><input name="isEnabled" type="checkbox" defaultChecked={reward.isEnabled} />Reward enabled</label><label className="checkbox"><input name="autoFulfill" type="checkbox" defaultChecked={reward.autoFulfill} />Automatically mark completed after the bot action</label></div>{update.error && <p className="notice error" role="alert">{update.error.message}</p>}<div className="form-footer"><button className="button primary" disabled={update.isPending}>{update.isPending ? "Saving…" : "Save reward"}</button>{message && <span className="subtle" role="status">{message}</span>}</div></form>}</section>;
}
