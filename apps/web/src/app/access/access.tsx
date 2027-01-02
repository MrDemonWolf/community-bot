"use client";

import { InlineSpinner, LoadingState } from "@/components/loading-state";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import ProductBrand from "@/components/product-brand";
import ProfilePictureSettings from "@/components/profile-picture-settings";
import { authClient } from "@/lib/auth-client";
import { PlatformIcon, roleNames, StatusBadge } from "@/components/dashboard-ui";
import { canAccess, type Platform } from "@community-bot/core/permissions";
import { queryClient, trpc } from "@/utils/trpc";
import { useEffect, useState } from "react";

export default function Access({ email, channelAuthorized, publicPageEnabled, configured }: {
  email: string; channelAuthorized: boolean; publicPageEnabled: boolean; configured: Record<Platform, boolean>;
}) {
  const [linked, setLinked] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  useEffect(() => {
    const provider = new URLSearchParams(window.location.search).get("linked");
    if (provider === "twitch" || provider === "discord") setLinked(provider === "twitch" ? "Twitch" : "Discord");
  }, []);
  const query = useQuery(trpc.access.me.queryOptions(undefined, { refetchInterval: 15000 }));
  const disconnect = useMutation(trpc.access.disconnect.mutationOptions({ onSuccess: async () => { setLinked(""); await queryClient.invalidateQueries(); } }));
  const access = query.data;
  const staff = access && canAccess(access, "dashboard:view");
  const linkedAccount = access && (access.identities.twitch.linked || access.identities.discord.linked);
  const canLink = configured.twitch || configured.discord;

  async function signOut() {
    setSignOutError("");
    setSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message ?? "Sign out failed. Please try again.");
      window.location.assign("/login");
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : "Sign out failed. Please try again.");
      setSigningOut(false);
    }
  }

  return <main className="public-page">
    <div className="page-heading"><Link className="brand" href="/access"><ProductBrand /></Link><button className="button" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? "Signing out…" : "Sign out"}</button></div>
    <h1>My accounts</h1><p className="mb-5">Signed in as <strong className="break-all">{email}</strong>.</p>
    {signOutError && <p role="alert" className="notice error">{signOutError}</p>}
    {channelAuthorized && <p role="status" className="notice success">Twitch returned to Community Bot. The workspace owner can check the channel authorization in Settings.</p>}
    {linked && <p role="status" className="notice success">Your {linked} account is linked. Role checks may take up to a minute to refresh.</p>}
    {query.isPending && <LoadingState label="Checking your access…" />}
    {query.error && <p className="notice error" role="alert">{query.error.message} <button className="button" onClick={() => query.refetch()}>Try again</button></p>}
    {disconnect.error && <p className="notice error" role="alert">{disconnect.error.message}</p>}
    {access && <>
      <div className="next-step">
        <ShieldCheck size={25} aria-hidden="true" />
        <div>
          <h2>{staff ? "Your tools are ready" : "Viewer account"}</h2>
          <p>{staff ? "Review your roles below. Each role applies to specific platforms."
            : linkedAccount ? "Manage your profile and linked accounts here. Staff tools appear if you receive a staff role."
            : canLink ? "Manage your profile here. Link Twitch or Discord if you want to check for community roles."
            : "Manage your profile here. Account linking becomes available when the creator connects Twitch or Discord."}</p>
        </div>
        {staff && <Link className="button primary" href="/dashboard">Open dashboard →</Link>}
        {!staff && publicPageEnabled && <Link className="button" href="/channel">Open community page →</Link>}
      </div>
      {!staff && <div className="mb-6"><ProfilePictureSettings /></div>}
      <div id="linked-accounts" className="mb-[26px] grid scroll-mt-6 grid-cols-1 gap-5 xl:grid-cols-2">
        {(["twitch", "discord"] as const).map((provider) => {
          const label = provider === "twitch" ? "Twitch" : "Discord";
          const identity = access.identities[provider];
          const sync = access.sync[provider];
          return <section className="panel" key={provider} aria-label={label}>
            <div className="panel-header">
              <div className="service-name"><PlatformIcon platform={provider} /><h2>{label}</h2></div>
              <StatusBadge good={identity.linked}>{identity.linked ? "Linked" : configured[provider] ? "Not linked" : "Setup needed"}</StatusBadge>
            </div>
            {identity.login && <p>{identity.login}</p>}
            {identity.providerUserId && <AccountID provider={provider} value={identity.providerUserId} />}
            {!configured[provider] && <p className="mb-4">{access.owner
              ? `Configure ${label} to let community members link their accounts.`
              : `Ask the creator to finish setting up ${label}.`}</p>}
            <div className="actions">
              {configured[provider]
                ? <a className="button primary" href={`/api/identity/connect/${provider}`}>{identity.linked ? "Relink account" : `Link ${label}`}</a>
                : access.owner && <Link className="button" href={`/dashboard/settings#${provider}-connection`}>Set up {label}</Link>}
              {identity.linked && <button className="button danger" disabled={disconnect.isPending} onClick={() => disconnect.mutate({ provider })}>Unlink</button>}
            </div>
            {identity.linked && <p className="subtle mt-4 mb-0">Role check: {sync.state}{sync.checkedAt ? ` · ${new Date(sync.checkedAt).toLocaleString()}` : ""}</p>}
          </section>;
        })}
      </div>
      <section className="panel"><h2>Your community roles</h2>{access.owner && <p className="notice success">Creator · Full access to this workspace.</p>}{access.grants.length ? <ul className="grant-list">{access.grants.map((grant, index) => <li key={`${grant.platform}-${grant.role}-${index}`}><strong>{roleNames[grant.role]}</strong><span>{grant.platform} · {grant.source}</span></li>)}</ul> : !access.owner && <p>No mapped roles yet. Your creator can map existing community roles to dashboard tools.</p>}<p className="subtle">VIP and Subscriber roles can unlock command perks.</p><button className="button" disabled={query.isFetching} onClick={() => query.refetch()}>{query.isFetching && <InlineSpinner />}{query.isFetching ? "Checking…" : "Refresh my access"}</button></section>
      <p className="subtle mt-4">See the <Link className="underline" href="/privacy#choices">Privacy Policy</Link> to request access to or deletion of your account data.</p>
    </>}
  </main>;
}

function AccountID({ provider, value }: { provider: "twitch" | "discord"; value: string }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return <div style={{ marginBottom: 18 }}>
    <label className="field">{provider === "twitch" ? "Twitch" : "Discord"} account ID<input readOnly value={value} onFocus={(event) => event.target.select()} /></label>
    <div className="form-footer" style={{ marginTop: 9 }}><button type="button" className="button" aria-label={`Copy ${provider === "twitch" ? "Twitch" : "Discord"} account ID`} onClick={async () => {
      setMessage(""); setError("");
      try { await navigator.clipboard.writeText(value); setMessage("Account ID copied."); }
      catch { setError("Copy failed. Select the account ID above and copy it manually."); }
    }}>Copy account ID</button>{message && <span className="subtle" role="status">{message}</span>}</div>
    {error && <p role="alert" className="notice error" style={{ marginTop: 10 }}>{error}</p>}
  </div>;
}
