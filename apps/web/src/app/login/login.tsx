"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import ProductBrand from "@/components/product-brand";
import { authClient } from "@/lib/auth-client";

export default function Login({
  devLogin,
  googleConfigured,
}: {
  devLogin: boolean;
  googleConfigured: boolean;
}) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<"local" | "google" | null>(null);
  const busy = pending !== null;
  const [error, setError] = useState("");
  // Avoid a clickable server-rendered sign-in button before its client handler can start authentication.
  useEffect(() => setReady(true), []);
  async function signIn(local: boolean) {
    setError("");
    setPending(local ? "local" : "google");
    try {
      if (local) {
        const response = await fetch("/api/auth/dev-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!response.ok)
          throw new Error(
            "Development login is unavailable. Check the server configuration.",
          );
        router.push("/dashboard");
        router.refresh();
      } else {
        const result = await authClient.signIn.social({
          provider: "google",
          callbackURL: "/dashboard",
        });
        if (result.error)
          throw new Error(result.error.message || "Google sign-in failed.");
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Sign-in failed. Please try again.",
      );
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
            Use Google to open your community workspace.
          </p>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button primary"
            disabled={!ready || busy || !googleConfigured}
            onClick={() => signIn(false)}
          >
            {pending === "google" ? "Opening Google…" : "Continue with Google"} <ArrowRight size={17} aria-hidden="true" />
          </button>
          {!googleConfigured && (
            <p className="subtle" style={{ marginTop: 14 }}>
              Google sign-in needs configuration. Set the Google OAuth
              credentials and owner email in your deployment first.
            </p>
          )}
          {devLogin && (
            <>
              <div className="rule" />
              <p className="subtle">LOCAL DEVELOPMENT</p>
              <button
                className="button"
                disabled={!ready || busy}
                onClick={() => signIn(true)}
              >
                {pending === "local" ? "Signing in…" : "Enter development workspace"}
              </button>
              <p className="subtle" style={{ marginTop: 12 }}>
                Use a local test account without connecting Google.
              </p>
            </>
          )}
          <p className="subtle" style={{ marginTop: 30 }}>
            Joining as staff? Link your Twitch or Discord account after sign-in to check your access.
          </p>
        </div>
      </section>
    </main>
  );
}
