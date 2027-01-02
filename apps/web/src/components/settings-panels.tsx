"use client";

import { InlineSpinner } from "@/components/loading-state";

import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@community-bot/api/routers/index";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { coreInput } from "@community-bot/api/validation";
import type { BotNameSource } from "@community-bot/core/bot-name";
import { trpc, trpcClient, queryClient } from "@/utils/trpc";

export type Settings = inferRouterOutputs<AppRouter>["settings"]["get"];
type PresenceInput =
  inferRouterInputs<AppRouter>["settings"]["updateDiscordPresence"];
const text = (form: FormData, key: string) => String(form.get(key) ?? "");

export function CoreSettings({ settings, onSaved }: { settings: Settings; onSaved?: () => void }) {
  const errorId = useId();
  const sourceId = useId();
  const [draftSource, setDraftSource] = useState<BotNameSource | null>(null);
  const [customName, setCustomName] = useState<string | null>(null);
  const source = draftSource ?? settings.botNameSource;
  const names = settings.botNames;
  const nameHelp = {
    auto: "Uses the Twitch bot first, then Discord.",
    twitch: names?.twitch ? "Uses the linked Twitch bot account." : "Shows Community Bot until you connect your Twitch bot account.",
    discord: names?.discord ? "Uses the verified Discord bot account." : "Shows Community Bot until you choose Join and the Discord bot connects.",
    custom: "Your Twitch and Discord accounts keep their original names.",
  };
  const [invalid, setInvalid] = useState<{ name: string; message: string } | null>(null);
  const [message, setMessage] = useState("");
  const save = useMutation(
    trpc.settings.updateCore.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries();
        if (onSaved) return onSaved();
        setMessage("Saved. Your preferences are up to date.");
      },
    }),
  );
  return (
    <form
      onChange={() => {
        setMessage("");
        setInvalid(null);
        if (save.isError) save.reset();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        setMessage("");
        const form = new FormData(event.currentTarget);
        const result = coreInput.safeParse({
          botNameSource: source,
          ...(source === "custom" ? { botName: text(form, "botName") } : {}),
          commandPrefix: text(form, "commandPrefix"),
          publicDescription: text(form, "publicDescription"),
          publicPageEnabled: form.get("publicPageEnabled") === "on",
        });
        if (!result.success) {
          const issue = result.error.issues[0]!;
          const name = String(issue.path[0]);
          setInvalid({ name, message: issue.message });
          const field = event.currentTarget.elements.namedItem(name);
          if (field instanceof HTMLElement) field.focus();
          return;
        }
        setInvalid(null);
        save.mutate(result.data);
      }}
    >
      <div className="preference-fields">
        <div className="field">
          <label htmlFor={sourceId}>Bot name source</label>
          <select
            id={sourceId}
            name="botNameSource"
            value={source}
            onChange={(event) => setDraftSource(event.target.value as BotNameSource)}
            aria-describedby={sourceId + "-help"}
          >
            <option value="auto">Automatic</option>
            <option value="twitch">Twitch bot{names?.twitch && ` · ${names.twitch}`}</option>
            <option value="discord">Discord bot{names?.discord && ` · ${names.discord}`}</option>
            <option value="custom">Custom name</option>
          </select>
          <small id={sourceId + "-help"} aria-live="polite">
            {nameHelp[source]}{source === "auto" && <> Currently <strong>{names?.auto || "Community Bot"}</strong>.</>}
          </small>
        </div>
        {source === "custom" && <label className="field">
          Bot display name
          <input
            name="botName"
            aria-invalid={invalid?.name === "botName" || undefined}
            aria-describedby={invalid?.name === "botName" ? errorId : undefined}
            value={customName ?? names?.custom ?? ""}
            onChange={(event) => setCustomName(event.target.value)}
            autoComplete="off"
            maxLength={40}
            required
          />
        </label>}
        <label className="field">
          Command prefix
          <input
            name="commandPrefix"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid?.name === "commandPrefix" || undefined}
            aria-describedby={invalid?.name === "commandPrefix" ? errorId : undefined}
            defaultValue={settings.commandPrefix}
            maxLength={5}
            required
          />
          <small>Use 1–5 characters without spaces. Enter ! for !uptime.</small>
        </label>
        <label className="field full">
          Public channel description
          <textarea
            name="publicDescription"
            aria-invalid={invalid?.name === "publicDescription" || undefined}
            aria-describedby={invalid?.name === "publicDescription" ? errorId : undefined}
            defaultValue={settings.publicDescription}
            maxLength={280}
            placeholder="A little about your community."
          />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            name="publicPageEnabled"
            defaultChecked={settings.publicPageEnabled}
          />
          <span>Enable my public channel page<small>Show commands and connection status to viewers.</small></span>
        </label>
      </div>
      {invalid && <p id={errorId} role="alert" className="notice error">{invalid.message}</p>}
      <Feedback error={save.error?.message} success={message} />
      <div className="form-footer">
        <button className="button primary" disabled={save.isPending}>
          {save.isPending && <InlineSpinner />}{save.isPending ? "Saving…" : onSaved ? "Save and continue to Discord →" : "Save preferences"}
        </button>
      </div>
    </form>
  );
}

export function DiscordSettings({ settings }: { settings: Settings }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (isSaving) return;
        setMessage("");
        setError("");
        const form = new FormData(event.currentTarget);
        const input = {
          applicationId: text(form, "applicationId"),
          guildId: text(form, "guildId"),
          ...(text(form, "token") ? { token: text(form, "token") } : {}),
          ...(text(form, "clientSecret") ? { clientSecret: text(form, "clientSecret") } : {}),
        };
        // Credential writes bypass mutation caching; clear DOM secrets once the request payload is captured.
        event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((field) => { field.value = ""; });
        setIsSaving(true);
        try {
          await trpcClient.settings.configureDiscord.mutate(input);
          setMessage("Discord credentials saved. Use Join to connect the service.");
          await queryClient.invalidateQueries();
        } catch (error) {
          setError(error instanceof Error ? error.message : "Could not save Discord credentials. Please try again.");
        } finally {
          setIsSaving(false);
        }
      }}
    >
      <p className="subtle mb-5">
        Use an existing Discord application. You can leave the presence and server member intents off.
      </p>
      <div className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
        <label className="field">
          Application ID
          <input
            name="applicationId"
            defaultValue={settings.discordApplicationId ?? ""}
            inputMode="numeric"
            required
          />
        </label>
        <label className="field">
          Server ID
          <input
            name="guildId"
            defaultValue={settings.discordGuildId ?? ""}
            inputMode="numeric"
            required
          />
          <small>
            Enable Developer Mode in Discord to copy your server ID.
          </small>
        </label>
        <label className="field full">
          Bot token
          <input
            type="password"
            name="token"
            autoComplete="new-password"
            placeholder={
              settings.discordConfigured
                ? "Saved securely · leave blank to keep"
                : "Paste the token from Developer Portal → Bot"
            }
            required={!settings.discordConfigured}
          />
          <small>
            Encrypted before storage. Saved tokens are never sent back to this
            page. Fields clear on submit; re-enter secrets if saving fails.
          </small>
        </label>
        <label className="field full">
          Discord application client secret
          <input type="password" name="clientSecret" aria-label="Discord application client secret" aria-describedby="discord-secret-help" autoComplete="new-password" placeholder={settings.discordOAuthConfigured ? "Saved securely · leave blank to keep" : "Optional · needed for personal Discord account linking"} />
          <small id="discord-secret-help">Optional. Add this secret from OAuth2 in the Developer Portal to let staff link Discord.</small>
        </label>
        <label className="field full">Personal Discord account callback URL<input readOnly value={`${origin}/api/identity/callback/discord`} onFocus={(event) => event.target.select()} /><small>Select and copy this exact URL into your application's OAuth2 redirect URLs.</small></label>
      </div>
      <Feedback error={error} success={message} />
      <div className="form-footer">
        <button className="button primary" disabled={isSaving}>
          {isSaving && <InlineSpinner />}{isSaving ? "Saving…" : "Save Discord credentials"}
        </button>
        <a
          href="https://discord.com/developers/applications"
          target="_blank"
          rel="noreferrer"
          className="button"
        >
          Developer Portal ↗
        </a>
        {settings.discordApplicationId && (
          <a
            className="button"
            target="_blank"
            rel="noreferrer"
            href={`https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(settings.discordApplicationId)}&scope=bot&permissions=0`}
          >
            Invite to server ↗
          </a>
        )}
      </div>
    </form>
  );
}

export function DiscordPresence({ settings }: { settings: Settings }) {
  const [message, setMessage] = useState("");
  const [activityType, setActivityType] = useState(
    settings.discordActivityType,
  );
  const save = useMutation(
    trpc.settings.updateDiscordPresence.mutationOptions({
      onSuccess: async () => {
        setMessage(
          "Presence saved. The Discord service will apply it shortly.",
        );
        await queryClient.invalidateQueries();
      },
    }),
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setMessage("");
        const form = new FormData(event.currentTarget);
        save.mutate({
          status: text(form, "status") as PresenceInput["status"],
          activityType: text(
            form,
            "activityType",
          ) as PresenceInput["activityType"],
          activityText: text(form, "activityText"),
          activityUrl: text(form, "activityUrl"),
        });
      }}
    >
      <div className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
        <label className="field">
          Online status
          <select name="status" defaultValue={settings.discordStatus}>
            <option value="online">Online</option>
            <option value="idle">Idle</option>
            <option value="dnd">Do not disturb</option>
            <option value="invisible">Invisible</option>
          </select>
        </label>
        <label className="field">
          Activity type
          <select
            name="activityType"
            value={activityType}
            onChange={(event) => setActivityType(event.target.value)}
          >
            <option value="playing">Playing</option>
            <option value="listening">Listening to</option>
            <option value="watching">Watching</option>
            <option value="competing">Competing in</option>
            <option value="streaming">Streaming</option>
            <option value="custom">Custom status</option>
          </select>
        </label>
        <label className="field full">
          Activity text
          <input
            name="activityText"
            maxLength={128}
            defaultValue={settings.discordActivityText}
            placeholder="Hanging out with the community"
          />
          <small>Leave blank to clear the activity.</small>
        </label>
        {activityType === "streaming" && (
          <label className="field full">
            Stream URL
            <input
              type="url"
              name="activityUrl"
              required
              defaultValue={settings.discordActivityUrl ?? ""}
              placeholder="https://twitch.tv/yourchannel"
            />
            <small>Use a Twitch or YouTube stream URL.</small>
          </label>
        )}
      </div>
      <Feedback error={save.error?.message} success={message} />
      <div className="form-footer">
        <button className="button primary" disabled={save.isPending}>
          {save.isPending && <InlineSpinner />}{save.isPending ? "Saving…" : "Save Discord presence"}
        </button>
      </div>
    </form>
  );
}

export function TwitchSettings({ settings, fromSetup = false }: { settings: Settings; fromSetup?: boolean }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);
  const disconnect = useMutation(
    trpc.settings.disconnectTwitch.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries();
      },
    }),
  );
  return (
    <div>
      <p className="subtle mb-5">
        Save one Twitch application. Connect your channel as the creator, then sign in with the bot account that sends chat replies.
      </p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (isSaving) return;
          setMessage("");
          setError("");
          const form = new FormData(event.currentTarget);
          const input = {
            clientId: text(form, "clientId"),
            ...(text(form, "clientSecret")
              ? { clientSecret: text(form, "clientSecret") }
              : {}),
          };
          event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((field) => { field.value = ""; });
          setIsSaving(true);
          try {
            await trpcClient.settings.configureTwitch.mutate(input);
            setMessage("Twitch application saved. Connect the creator and bot accounts below.");
            await queryClient.invalidateQueries();
          } catch (error) {
            setError(error instanceof Error ? error.message : "Could not save Twitch credentials. Please try again.");
          } finally {
            setIsSaving(false);
          }
        }}
      >
        <div className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
          <label className="field">
            Twitch client ID
            <input
              name="clientId"
              defaultValue={settings.twitchClientId ?? ""}
              required
            />
          </label>
          <label className="field">
            Twitch client secret
            <input
              type="password"
              name="clientSecret"
              aria-label="Twitch client secret"
              aria-describedby="twitch-secret-help"
              autoComplete="new-password"
              placeholder={
                settings.twitchAppConfigured
                  ? "Saved securely · leave blank to keep"
                  : "Paste your application secret"
              }
              required={!settings.twitchAppConfigured}
            />
            <small id="twitch-secret-help">Cleared on submit. Re-enter the secret if saving fails.</small>
          </label>
        </div>
        <Feedback error={error} success={message} />
        <div className="form-footer">
          <button className="button primary" disabled={isSaving}>
            {isSaving && <InlineSpinner />}{isSaving ? "Saving…" : "Save Twitch application"}
          </button>
          <a
            href="https://dev.twitch.tv/console/apps"
            target="_blank"
            rel="noreferrer"
            className="button"
          >
            Twitch console ↗
          </a>
        </div>
        <p className="subtle" style={{ marginTop: 15 }}>
          OAuth redirect URL: <code>{origin}/api/twitch/callback</code>
        </p>
        <label className="field">Personal Twitch account callback URL<input readOnly value={`${origin}/api/identity/callback/twitch`} onFocus={(event) => event.target.select()} /><small>Register this additional redirect URL in the same Twitch application so staff can link their own accounts.</small></label>
        <label className="field">Secondary Twitch channels callback URL<input readOnly value={`${origin}/api/twitch/channel/callback`} onFocus={(event) => event.target.select()} /><small>Register this redirect if other broadcasters will authorize their channels.</small></label>
      </form>
      <div className="rule" />
      <div className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
        {(["broadcaster", "bot"] as const).map((role) => (
          <div key={role}>
            <h3>
              {role === "broadcaster" ? "1. Creator account" : "2. Bot account"}
            </h3>
            <p className="subtle mb-3">
              {settings[role].connected
                ? `Connected as ${settings[role].login}`
                : role === "bot"
                  ? "Use your bot's Twitch account on the consent screen."
                  : "The channel your bot account will join."}
            </p>
            <div className="actions">
              {settings.twitchAppConfigured ? (
                <a className="button" href={`/api/twitch/connect/${role}${fromSetup ? "" : "?returnTo=settings"}`}>
                  {settings[role].connected ? "Reconnect" : "Connect"}{" "}
                  {role === "bot" ? "bot" : "creator"}
                </a>
              ) : (
                <button className="button" disabled>
                  Save application first
                </button>
              )}
              {settings[role].connected && (
                <button
                  className="button danger"
                  disabled={disconnect.isPending}
                  onClick={() => disconnect.mutate({ role })}
                >
                  Disconnect {role === "bot" ? "bot" : "creator"}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <Feedback error={disconnect.error?.message} />
    </div>
  );
}

function Feedback({ error, success }: { error?: string; success?: string }) {
  return (
    <>
      {error && (
        <p role="alert" className="notice error" style={{ marginTop: 18 }}>
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="notice success" style={{ marginTop: 18 }}>
          {success}
        </p>
      )}
    </>
  );
}
