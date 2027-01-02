"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import ProductBrand from "@/components/product-brand";
import { authClient } from "@/lib/auth-client";

const providerNames = { google: "Google", discord: "Discord", twitch: "Twitch" };
type Provider = keyof typeof providerNames;

function signInMessage(code?: string) {
  switch (code?.toLowerCase()) {
    case "account_not_linked": return "Sign in using the method you used to create your account.";
    case "email_not_found":
    case "user_email_not_found":
    case "email_not_verified": return "Verify your email with your sign-in provider, then try again.";
    case "unable_to_get_user_info":
    case "failed_to_get_user_info": return "We couldn’t verify your profile. Check that your email is verified, then try again.";
    case "owner_google_required": return "The workspace owner signs in with Google.";
    default: return "Sign-in failed. Please try again.";
  }
}

export default function Login({
  devLogin,
  providers,
  callbackURL,
  errorCallbackURL,
  callbackError,
}: {
  devLogin: boolean;
  providers: readonly Provider[];
  callbackURL: string;
  errorCallbackURL: string;
  callbackError?: string;
}) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<"local" | Provider | null>(null);
  const busy = pending !== null;
  const [error, setError] = useState(callbackError ? signInMessage(callbackError) : "");
  // Avoid a clickable server-rendered sign-in button before its client handler can start authentication.
  useEffect(() => setReady(true), []);
  async function signIn(provider: "local" | Provider) {
    setError("");
    setPending(provider);
    try {
      if (provider === "local") {
        const response = await fetch("/api/auth/dev-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!response.ok) {
          setError("Development login is unavailable. Check the server configuration.");
          return;
        }
        router.push("/dashboard");
        router.refresh();
      } else {
        const result = await authClient.signIn.social({
          provider,
          callbackURL: callbackURL === "/dashboard" && provider !== "google" ? "/access" : callbackURL,
          errorCallbackURL,
        });
        if (result.error) setError(signInMessage(result.error.code));
      }
    } catch {
      setError(signInMessage());
    } finally {
      setPending(null);
    }
  }
  return (
    <main className="login-page">
      <section className="login-story">
        <div className="brand">
          <ProductBrand size={46} />
        </div>
        <div>
          <h1>One place for<br /><span>Discord &amp; Twitch.</span></h1>
          <p>Check your bots, manage rewards and give moderators the tools they need.</p>
        </div>
      </section>
      <section className="login-content">
        <div className="login-card">
          <h2>Sign in</h2>
          <p>
            {callbackURL === "/dashboard" ? "Choose how to sign in to your community account." : "Sign in to authorize Community Bot for your Twitch channel."}
          </p>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {(providers.length ? providers : ["google"] as const).map((provider, index) => (
            <button key={provider} type="button" className={index === 0 ? "button primary" : "button"}
              disabled={!ready || busy || !providers.length} onClick={() => void signIn(provider)}>
              {pending === provider ? `Opening ${providerNames[provider]}…` : `Continue with ${providerNames[provider]}`}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          ))}
          {!providers.length && (
            <p className="subtle" style={{ marginTop: 14 }}>
              Sign-in becomes available after the operator configures a provider.
            </p>
          )}
          {devLogin && (
            <>
              <div className="rule" />
              <p className="subtle">LOCAL DEVELOPMENT</p>
              <button
                className="button"
                disabled={!ready || busy}
                onClick={() => void signIn("local")}
              >
                {pending === "local" ? "Signing in…" : "Enter development workspace"}
              </button>
              <p className="subtle" style={{ marginTop: 12 }}>
                Use a local test account while developing.
              </p>
            </>
          )}
          <p className="subtle" style={{ marginTop: 30 }}>
            Joining as staff? Link your Twitch or Discord account after sign-in to check your access.
          </p>
          <p className="subtle">Read the <Link className="underline" href="/terms">Terms of Service</Link> and <Link className="underline" href="/privacy">Privacy Policy</Link>.</p>
        </div>
      </section>
    </main>
  );
}
