"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ProductBrand from "@/components/product-brand";
import {
  CoreSettings,
  DiscordPresence,
  DiscordSettings,
  TwitchSettings,
} from "@/components/settings-panels";
import { queryClient, trpc } from "@/utils/trpc";

export default function SetupWizard() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("connected"))
      setStep(2);
  }, []);
  const progress = useRef<HTMLOListElement>(null);
  function changeStep(next: number) {
    setStep(next);
    progress.current?.focus();
    progress.current?.scrollIntoView({ block: "start" });
  }
  const router = useRouter();
  const query = useQuery(trpc.settings.get.queryOptions());
  const finish = useMutation(
    trpc.settings.completeSetup.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries();
        router.push("/dashboard");
        router.refresh();
      },
    }),
  );
  const settings = query.data;
  return (
    <div className="setup-page">
      <header className="setup-header">
        <Link href="/dashboard" className="brand setup-brand">
          <ProductBrand />
        </Link>
        <Link href="/dashboard" className="setup-return">Back to overview</Link>
      </header>
      <main className="setup-wrap">
        <h1>One step at a time.</h1>
        <p>
          Set your bot preferences first. You can skip either connection and return later.
        </p>
        <ol ref={progress} tabIndex={-1} className="steps" aria-label={`Setup progress, step ${step + 1} of 3`}>
          {["Your workspace", "Discord", "Twitch"].map((label, index) => (
            <li key={label} aria-current={step === index ? "step" : undefined}>
              {index + 1}. {label}
            </li>
          ))}
        </ol>
        {query.isPending && <p role="status">Loading your settings…</p>}
        {query.error && (
          <p role="alert" className="notice error">
            {query.error.message}{" "}
            <button className="button" onClick={() => query.refetch()}>
              Try again
            </button>
          </p>
        )}
        {settings && (
          <section className="panel">
            {step === 0 && (
              <>
                <h2>A home for your community</h2>
                <p className="mb-5">Choose your bot name, Twitch command prefix and public page settings.</p>
                <CoreSettings settings={settings} onSaved={() => changeStep(1)} />
              </>
            )}
            {step === 1 && (
              <>
                <span className="eyebrow">OPTIONAL CONNECTION</span>
                <h2>Bring your Discord bot</h2>
                <DiscordSettings settings={settings} />
                <details className="optional-settings mt-5">
                  <summary>Customize Discord presence</summary>
                  <DiscordPresence settings={settings} />
                </details>
              </>
            )}
            {step === 2 && (
              <>
                <span className="eyebrow">OPTIONAL CONNECTION</span>
                <h2>Meet your Twitch accounts</h2>
                <TwitchSettings settings={settings} />
              </>
            )}
          </section>
        )}
        {finish.error && (
          <p role="alert" className="notice error">
            {finish.error.message}
          </p>
        )}
        {step > 0 && <div className="setup-links">
          <button
            className="button"
            disabled={finish.isPending}
            onClick={() => changeStep(step - 1)}
          >
            ← Back
          </button>
          {step < 2 ? (
            <button
              className="button primary"
              disabled={!settings}
              onClick={() => changeStep(step + 1)}
            >
              {settings?.discordConfigured ? "Next: Twitch" : "Skip Discord"} →
            </button>
          ) : (
            <button
              className="button primary"
              disabled={finish.isPending || !settings}
              onClick={() => finish.mutate()}
            >
              {finish.isPending ? "Finishing…" : "Open my dashboard →"}
            </button>
          )}
        </div>}
      </main>
    </div>
  );
}
