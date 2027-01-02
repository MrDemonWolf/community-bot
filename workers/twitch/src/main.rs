mod chat;
mod eventsub;
mod oauth;
mod provider;
mod rewards;
mod store;

use std::collections::HashMap;
use std::future::pending;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use chrono::{DateTime, Utc};
use community_bot_worker::{WorkerLease, connect_database, heartbeat};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::sync::watch;
use tokio::time::{self, MissedTickBehavior};

use chat::{
    COMMANDS, ChatEvent, ChatItem, ChatLimit, ReplyGate, Timers, command_list, format_duration,
};
use eventsub::{Desired, Listener, Notification};
use oauth::{Account, AppAccess, CHAT_SCOPES, REWARDS_SCOPES};
use provider::{Provider, Stream, Subscription};
use rewards::{Outcome, Recovery, RewardEvent};
use store::{Credential, Role, Settings, Target};

const CHAT: &str = "channel.chat.message";
const REWARD_ADD: &str = "channel.channel_points_custom_reward_redemption.add";
const REWARD_UPDATE: &str = "channel.channel_points_custom_reward_redemption.update";

#[derive(Default)]
struct Slot {
    account: Option<Account>,
    listener: Option<Listener>,
    failed: Option<(Credential, Instant)>,
}

impl Slot {
    async fn authorize(
        &mut self,
        pool: &PgPool,
        provider: &Provider,
        role: Role,
        credential: Option<Credential>,
        scopes: &[&str],
    ) -> bool {
        let Some(credential) = credential else {
            *self = Self::default();
            return false;
        };
        if let Some(account) = &self.account {
            if account.credential == credential && !account.due() {
                return true;
            }
            if account.credential != credential {
                self.listener = None;
            }
        }
        if self
            .failed
            .as_ref()
            .is_some_and(|(previous, after)| previous == &credential && Instant::now() < *after)
        {
            return false;
        }
        match Account::validate(pool, provider, role, credential.clone(), scopes).await {
            Ok(account) => {
                self.failed = None;
                self.account = Some(account);
                true
            }
            Err(_) => {
                self.failed = Some((credential, Instant::now() + Duration::from_secs(15)));
                self.account = None;
                self.listener = None;
                false
            }
        }
    }

    fn subscribe(&mut self, provider: &Provider, subscriptions: Vec<Subscription>) {
        if subscriptions.is_empty() {
            self.listener = None;
            return;
        }
        let Some(account) = &self.account else {
            return;
        };
        let desired = Desired {
            auth: account.auth.clone(),
            subscriptions,
        };
        if let Some(listener) = &self.listener {
            listener.update(desired);
        } else {
            self.listener = Some(Listener::new(provider.clone(), desired));
        }
    }

    fn ready(&self, kind: &'static str, channel: &str) -> bool {
        self.listener.as_ref().is_some_and(|listener| {
            listener.status().enabled.contains(&Subscription {
                kind,
                channel: channel.to_owned(),
            })
        })
    }

    fn failed(&self) -> bool {
        self.failed.is_some()
            || self
                .listener
                .as_ref()
                .is_some_and(|listener| listener.status().failed)
    }
}

#[derive(Default)]
struct Room {
    replies: ReplyGate,
    timers: Timers,
}

struct Health {
    started_at: DateTime<Utc>,
    state: &'static str,
}

struct Worker {
    pool: PgPool,
    provider: Provider,
    started: Instant,
    started_at: DateTime<Utc>,
    health: watch::Sender<Health>,
    settings: Option<Settings>,
    chat: Slot,
    creator: Slot,
    app: AppAccess,
    recovery: Recovery,
    reward_broadcaster: Option<String>,
    rooms: HashMap<String, Room>,
    limit: ChatLimit,
    last_stream_poll: Option<Instant>,
    primary_stream: Value,
}

enum Delivery {
    Skipped,
    Sent,
    Failed,
}

#[derive(Clone, Copy)]
enum Action<'a> {
    BuiltIn(&'a str),
    Item(&'a ChatItem, Option<&'a str>, Option<&'a str>),
    Reward(&'a Credential),
}

impl Worker {
    async fn report(&self, state: &'static str, detail: &str, metadata: Value) -> Result<()> {
        let identity = self
            .settings
            .as_ref()
            .and_then(|settings| settings.bot_login.as_deref());
        self.health.send_replace(Health {
            state,
            started_at: self.started_at,
        });
        heartbeat(
            &self.pool,
            "twitch",
            state,
            Some(detail),
            identity,
            Some(self.started_at),
            metadata,
        )
        .await?;
        Ok(())
    }

    async fn reconcile(&mut self) -> Result<()> {
        let settings = store::settings(&self.pool).await?;
        let primary = settings.broadcaster_user_id.as_deref();
        if self
            .settings
            .as_ref()
            .and_then(|s| s.broadcaster_user_id.as_deref())
            != primary
        {
            self.primary_stream = Value::Null;
            self.last_stream_poll = None;
        }
        self.settings = Some(settings.clone());
        let mut targets = match settings.twitch_client_id.as_deref() {
            Some(client) => store::targets(&self.pool, client).await?,
            None => Vec::new(),
        };
        secondary_targets(&mut targets, primary);
        let chat_credential = (settings.twitch_enabled && primary.is_some())
            .then(|| settings.credential(Role::Bot))
            .flatten();
        self.chat
            .authorize(
                &self.pool,
                &self.provider,
                Role::Bot,
                chat_credential,
                CHAT_SCOPES,
            )
            .await;
        let active_channels = if let (Some(bot), Some(primary)) = (&self.chat.account, primary) {
            let candidates: Vec<_> = std::iter::once(primary.to_owned())
                .chain(
                    targets
                        .iter()
                        .filter(|target| target.authorized && target.enabled)
                        .take(9)
                        .map(|target| target.broadcaster_id.clone()),
                )
                .collect();
            if self
                .app
                .update(&self.provider, bot, candidates.clone())
                .await
                .is_err()
            {
                eprintln!("[twitch] Could not verify channel authorization.");
            }
            let channels: Vec<_> = candidates
                .into_iter()
                .filter(|channel| self.app.allowed.contains(channel))
                .collect();
            self.chat.subscribe(
                &self.provider,
                channels
                    .iter()
                    .map(|channel| Subscription {
                        kind: CHAT,
                        channel: channel.clone(),
                    })
                    .collect(),
            );
            channels
        } else {
            self.app = AppAccess::default();
            Vec::new()
        };
        self.rooms
            .retain(|channel, _| active_channels.contains(channel));
        for channel in &active_channels {
            let room = self.rooms.entry(channel.clone()).or_default();
            if !self.chat.ready(CHAT, channel)
                || settings.twitch_muted
                || targets
                    .iter()
                    .any(|target| target.broadcaster_id == *channel && target.muted)
            {
                room.timers.reset();
            }
        }
        let primary_ready = primary.is_some_and(|channel| {
            self.app.allowed.contains(channel) && self.chat.ready(CHAT, channel)
        });
        if !primary_ready {
            self.primary_stream = Value::Null;
        }
        if active_channels
            .iter()
            .any(|channel| self.chat.ready(CHAT, channel))
        {
            self.poll_streams(&settings, &active_channels, &targets)
                .await?;
        } else {
            self.last_stream_poll = None;
        }
        let rewards_detail = self.reconcile_rewards(&settings).await.unwrap_or(
            "Channel Points need attention. Check creator authorization and reward permissions.",
        );
        let (state, detail) = if !settings.twitch_enabled {
            (
                "stopped",
                "Bot has left the channel. Join from the dashboard.",
            )
        } else if settings.credential(Role::Bot).is_none() || primary.is_none() {
            (
                "waiting",
                "Connect the Twitch app, creator, and bot account in the dashboard.",
            )
        } else if primary_ready && settings.twitch_muted {
            ("muted", "Listening; chat replies are muted.")
        } else if primary_ready {
            ("connected", "Listening and replying to commands.")
        } else if self.chat.account.is_some()
            && primary.is_some_and(|channel| !self.app.allowed.contains(channel))
        {
            (
                "waiting",
                "Reconnect the Twitch creator and bot accounts to approve channel-only chat delivery.",
            )
        } else if self.chat.failed() {
            (
                "error",
                "Twitch chat connection failed. Check credentials and permissions.",
            )
        } else {
            (
                "connecting",
                "Waiting for Twitch to confirm the chat subscription.",
            )
        };
        let mut metadata = self.primary_stream.as_object().cloned().unwrap_or_default();
        metadata.extend(json!({ "transport": "EventSub WebSocket + Helix", "channel": settings.broadcaster_login,
            "broadcasterId": primary, "rewards": rewards_detail,
            "channels": targets.iter().filter(|target| Some(target.broadcaster_id.as_str()) != primary).map(|target| self.target_status(&settings, target)).collect::<Vec<_>>(),
        }).as_object().into_iter().flatten().map(|(key, value)| (key.clone(), value.clone())));
        metadata.entry("live").or_insert(Value::Null);
        self.report(state, detail, Value::Object(metadata)).await
    }

    fn target_status(&self, settings: &Settings, target: &Target) -> Value {
        let (state, detail) = if !target.enabled || !settings.twitch_enabled {
            ("stopped", "Chat is paused.")
        } else if !target.authorized || !self.app.allowed.contains(&target.broadcaster_id) {
            ("waiting", "Twitch authorization is required.")
        } else if !self.chat.ready(CHAT, &target.broadcaster_id) {
            (
                "connecting",
                "Waiting for Twitch to confirm the subscription.",
            )
        } else if target.muted || settings.twitch_muted {
            ("muted", "Chat replies are muted.")
        } else {
            ("connected", "Listening for chat commands.")
        };
        json!({ "id": target.broadcaster_id, "state": state, "detail": detail })
    }

    async fn poll_streams(
        &mut self,
        settings: &Settings,
        channels: &[String],
        targets: &[Target],
    ) -> Result<()> {
        if self
            .last_stream_poll
            .is_some_and(|checked| checked.elapsed() < Duration::from_secs(30))
        {
            return Ok(());
        }
        self.last_stream_poll = Some(Instant::now());
        let Some(bot) = &self.chat.account else {
            return Ok(());
        };
        let ids: Vec<_> = channels.iter().map(String::as_str).collect();
        let Ok(streams) = self.provider.streams(&bot.auth, &ids).await else {
            // Unknown live state stops sends while preserving timer deadlines from the last confirmed stream.
            self.primary_stream = Value::Null;
            return Ok(());
        };
        let streams: HashMap<_, _> = streams
            .into_iter()
            .map(|stream| (stream.user_id.clone(), stream))
            .collect();
        for channel in channels {
            let stream = streams.get(channel);
            let is_primary = settings.broadcaster_user_id.as_ref() == Some(channel);
            if is_primary && self.chat.ready(CHAT, channel) {
                self.primary_stream =
                    stream.map_or_else(|| json!({ "live": false }), stream_metadata);
            }
            let Some(room) = self.rooms.get_mut(channel) else {
                continue;
            };
            room.timers.stream(stream.map(|stream| stream.started_at));
            if stream.is_none()
                || settings.twitch_muted
                || !self.chat.ready(CHAT, channel)
                || targets
                    .iter()
                    .any(|target| target.broadcaster_id == *channel && target.muted)
            {
                continue;
            }
            let scope = (!is_primary).then_some(channel.as_str());
            let timers = store::timers(&self.pool, scope).await?;
            let room = self.rooms.get_mut(channel).expect("timer room is active");
            if let Some(timer) = room.timers.next(&timers, Instant::now()) {
                self.send(channel, &timer.message, Action::Item(timer, scope, None))
                    .await?;
            }
        }
        Ok(())
    }

    async fn send(&mut self, channel: &str, message: &str, action: Action<'_>) -> Result<Delivery> {
        let Some(bot) = &self.chat.account else {
            return Ok(Delivery::Skipped);
        };
        let settings = store::settings(&self.pool).await?;
        let is_primary = settings.broadcaster_user_id.as_deref() == Some(channel);
        if !settings.twitch_enabled
            || settings.twitch_muted
            || !self.chat.ready(CHAT, channel)
            || settings.credential(Role::Bot).as_ref() != Some(&bot.credential)
        {
            return Ok(Delivery::Skipped);
        }
        let Some(auth) = &self.app.auth else {
            return Ok(Delivery::Skipped);
        };
        if !self.app.allowed.contains(channel)
            || (!is_primary
                && !store::target_active(&self.pool, channel, &bot.auth.client_id).await?)
        {
            return Ok(Delivery::Skipped);
        }
        let active = match action {
            Action::BuiltIn(prefix) => {
                is_primary && settings.uptime_enabled && settings.command_prefix == prefix
            }
            Action::Item(item, scope, prefix) => {
                (is_primary == scope.is_none())
                    && prefix.is_none_or(|prefix| prefix == settings.command_prefix)
                    && store::item_enabled(&self.pool, item, scope).await?
            }
            Action::Reward(creator) => {
                is_primary
                    && settings.rewards_enabled
                    && settings.channel_points_enabled
                    && settings.credential(Role::Broadcaster).as_ref() == Some(creator)
            }
        };
        let now = Instant::now();
        if !active || !self.chat.ready(CHAT, channel) || !self.limit.ready(channel, now) {
            return Ok(Delivery::Skipped);
        }
        self.limit.record(channel, now);
        match self.provider.send_chat(auth, channel, message).await {
            Ok(true) => Ok(Delivery::Sent),
            Ok(false) | Err(_) => {
                eprintln!("[twitch] Twitch did not confirm a chat delivery.");
                Ok(Delivery::Failed)
            }
        }
    }

    async fn on_chat(&mut self, notification: Notification) -> Result<()> {
        let Some(settings) = &self.settings else {
            return Ok(());
        };
        let Some(bot) = &self.chat.account else {
            return Ok(());
        };
        let channel = notification.subscription.channel;
        if settings.twitch_muted
            || !self.app.allowed.contains(&channel)
            || !self.chat.ready(CHAT, &channel)
        {
            return Ok(());
        }
        let event: ChatEvent = serde_json::from_value(notification.event)?;
        if event.broadcaster_user_id != channel {
            return Ok(());
        }
        let Some(name) = event.command(&bot.auth.user_id, &settings.command_prefix) else {
            return Ok(());
        };
        let primary = settings.broadcaster_user_id.as_deref() == Some(&channel);
        let scope = (!primary).then_some(channel.as_str());
        let built_in = primary && COMMANDS.contains(&name.as_str());
        if built_in && !settings.uptime_enabled {
            return Ok(());
        }
        let item = if built_in {
            None
        } else {
            store::custom_command(&self.pool, scope, &name).await?
        };
        if !built_in && item.is_none() {
            return Ok(());
        }
        let room = self.rooms.entry(channel.clone()).or_default();
        if !room
            .replies
            .accept(event.message_id, Instant::now(), settings.cooldown())
        {
            return Ok(());
        }
        let prefix = settings.command_prefix.clone();
        let (reply, action) = if let Some(item) = &item {
            (
                item.message.clone(),
                Action::Item(item, scope, Some(&prefix)),
            )
        } else {
            let reply = match name.as_str() {
                "uptime" | "botuptime" => format!(
                    "Bot uptime: {}.",
                    format_duration(self.started.elapsed().as_secs())
                ),
                "serveruptime" => sysinfo::System::uptime().map_or_else(
                    |_| "Host uptime is unavailable.".to_owned(),
                    |seconds| {
                        format!(
                            "OS-reported host uptime: {} (containers may report their host).",
                            format_duration(seconds)
                        )
                    },
                ),
                "streamuptime" => {
                    let streams = self.provider.streams(&bot.auth, &[&channel]).await?;
                    match streams.first() {
                        Some(stream) => format!(
                            "Stream uptime: {}.",
                            format_duration(
                                (Utc::now() - stream.started_at).num_seconds().max(0) as u64
                            )
                        ),
                        None => "The channel is offline.".to_owned(),
                    }
                }
                _ => command_list(&prefix, &store::custom_names(&self.pool, scope).await?),
            };
            (reply, Action::BuiltIn(&prefix))
        };
        self.send(&channel, &reply, action).await?;
        Ok(())
    }

    async fn reconcile_rewards(&mut self, settings: &Settings) -> Result<&'static str> {
        let enabled = settings.channel_points_enabled && settings.rewards_enabled;
        let credential = enabled
            .then(|| settings.credential(Role::Broadcaster))
            .flatten();
        self.creator
            .authorize(
                &self.pool,
                &self.provider,
                Role::Broadcaster,
                credential,
                REWARDS_SCOPES,
            )
            .await;
        let Some(creator) = &self.creator.account else {
            self.reward_broadcaster = None;
            return Ok(if enabled {
                "Authorize the creator account for Channel Points."
            } else {
                "Channel Points are disabled."
            });
        };
        let auth = creator.auth.clone();
        let credential = creator.credential.clone();
        let broadcaster = &auth.user_id;
        if self.reward_broadcaster.as_ref() != Some(broadcaster) {
            self.recovery = Recovery::default();
            self.reward_broadcaster = Some(broadcaster.clone());
        }
        self.creator.subscribe(
            &self.provider,
            [REWARD_ADD, REWARD_UPDATE]
                .into_iter()
                .map(|kind| Subscription {
                    kind,
                    channel: broadcaster.clone(),
                })
                .collect(),
        );
        let ready = self.creator.ready(REWARD_ADD, broadcaster)
            && self.creator.ready(REWARD_UPDATE, broadcaster);
        if !ready {
            return Ok(if self.creator.failed() {
                "Channel Point subscriptions failed. Check creator authorization."
            } else {
                "Waiting for Twitch to confirm reward subscriptions."
            });
        }
        self.recovery
            .step(&self.pool, &self.provider, &auth)
            .await?;
        let can_reply = settings.twitch_enabled
            && !settings.twitch_muted
            && self.app.allowed.contains(broadcaster)
            && self.chat.ready(CHAT, broadcaster)
            && self.limit.ready(broadcaster, Instant::now());
        if let Some((action, claim)) = self
            .recovery
            .claim_ready(&self.pool, broadcaster, can_reply)
            .await?
        {
            let message = rewards::message(&action);
            let delivery = if message.trim().is_empty() {
                Ok(Delivery::Failed)
            } else {
                self.send(broadcaster, &message, Action::Reward(&credential))
                    .await
            };
            // An ambiguous provider send is never retried. A preflight failure leaves it queued.
            let outcome = match delivery {
                Ok(Delivery::Skipped) | Err(_) => Outcome::NotAttempted,
                Ok(Delivery::Failed) => Outcome::Failed,
                Ok(Delivery::Sent) => Outcome::Sent {
                    fulfilled: action.auto_fulfill
                        && self
                            .provider
                            .fulfill(&auth, &action.reward_id, &action.redemption_id)
                            .await
                            .is_ok(),
                },
            };
            rewards::complete(&self.pool, broadcaster, &action, claim, outcome).await?;
        }
        Ok("Channel Point events connected; pending actions are saved in Rewards.")
    }

    async fn on_reward(&self, notification: Notification) -> Result<()> {
        let event: RewardEvent = serde_json::from_value(notification.event)?;
        if event.broadcaster_user_id == notification.subscription.channel
            && self.reward_broadcaster.as_ref() == Some(&event.broadcaster_user_id)
        {
            rewards::record(&self.pool, event).await?;
        }
        Ok(())
    }
}

fn stream_metadata(stream: &Stream) -> Value {
    json!({ "live": true, "streamId": stream.id, "streamStartedAt": stream.started_at, "title": stream.title,
        "category": stream.game_name, "viewers": stream.viewer_count })
}

fn secondary_targets(targets: &mut Vec<Target>, primary: Option<&str>) {
    targets.retain(|target| Some(target.broadcaster_id.as_str()) != primary);
}

async fn notification(slot: &mut Slot) -> Notification {
    if let Some(listener) = &mut slot.listener
        && let Some(message) = listener.receive().await
    {
        return message;
    }
    pending().await
}

async fn status(
    State(state): State<watch::Receiver<Health>>,
    ready: bool,
) -> (StatusCode, Json<Value>) {
    let health = state.borrow();
    let code = if ready && !matches!(health.state, "connected" | "muted") {
        StatusCode::SERVICE_UNAVAILABLE
    } else {
        StatusCode::OK
    };
    (
        code,
        Json(json!({ "service": "twitch", "state": health.state, "startedAt": health.started_at })),
    )
}

async fn shutdown_signal() -> Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut terminate = signal(SignalKind::terminate())?;
        tokio::select! { _ = terminate.recv() => Ok(()), result = tokio::signal::ctrl_c() => Ok(result?), }
    }
    #[cfg(not(unix))]
    Ok(tokio::signal::ctrl_c().await?)
}

#[tokio::main]
async fn main() -> Result<()> {
    let port = std::env::var("TWITCH_PORT")
        .or_else(|_| std::env::var("PORT"))
        .unwrap_or_else(|_| "3005".into())
        .parse::<u16>()
        .context("TWITCH_PORT must be a TCP port number")?;
    let pool = connect_database().await?;
    let mut lease = WorkerLease::acquire("twitch")
        .await?
        .context("Another Twitch worker already owns the workspace")?;
    let started_at = Utc::now();
    let (health, receiver) = watch::channel(Health {
        started_at,
        state: "starting",
    });
    let router = Router::new()
        .route("/health", get(|state| status(state, false)))
        .route("/ready", get(|state| status(state, true)))
        .with_state(receiver);
    let socket = tokio::net::TcpListener::bind((std::net::Ipv4Addr::UNSPECIFIED, port)).await?;
    let server = tokio::spawn(async move { axum::serve(socket, router).await });
    let mut worker = Worker {
        pool,
        provider: Provider::new()?,
        started: Instant::now(),
        started_at,
        health,
        settings: None,
        chat: Slot::default(),
        creator: Slot::default(),
        app: AppAccess::default(),
        recovery: Recovery::default(),
        reward_broadcaster: None,
        rooms: HashMap::new(),
        limit: ChatLimit::default(),
        last_stream_poll: None,
        primary_stream: Value::Null,
    };
    let mut ticks = time::interval(Duration::from_secs(5));
    ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let shutdown = shutdown_signal();
    tokio::pin!(shutdown);
    loop {
        tokio::select! {
            biased;
            result = &mut shutdown => { result?; break; }
            _ = ticks.tick() => {
                lease.check().await?;
                if worker.reconcile().await.is_err() {
                    worker.chat = Slot::default();
                    worker.creator = Slot::default();
                    worker.primary_stream = Value::Null;
                    if worker.report("error", "Twitch worker could not refresh its database state.", json!({ "live": null })).await.is_err() {
                        eprintln!("[twitch] Could not update worker state.");
                    }
                }
            }
            message = notification(&mut worker.creator) => {
                if worker.on_reward(message).await.is_err() { eprintln!("[twitch] Could not save a Channel Point event."); }
            }
            message = notification(&mut worker.chat) => {
                if worker.on_chat(message).await.is_err() { eprintln!("[twitch] Could not process a chat command."); }
            }
        }
    }
    worker.chat = Slot::default();
    worker.creator = Slot::default();
    let _ = worker
        .report(
            "stopped",
            "Twitch worker shut down.",
            json!({ "live": null }),
        )
        .await;
    server.abort();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn promoted_primary_does_not_inherit_a_previous_secondary_mute() {
        let mut targets = vec![
            Target {
                broadcaster_id: "100".into(),
                authorized: false,
                enabled: true,
                muted: true,
            },
            Target {
                broadcaster_id: "200".into(),
                authorized: true,
                enabled: true,
                muted: true,
            },
        ];
        secondary_targets(&mut targets, Some("100"));
        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].broadcaster_id, "200");
        assert!(targets[0].muted);
    }
}
