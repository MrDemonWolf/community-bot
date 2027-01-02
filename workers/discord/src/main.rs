mod announcements;
mod commands;
mod config;
mod gateway;

use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, RwLock},
    time::{Duration, Instant},
};

use anyhow::{Context, Result, ensure};
use axum::{
    Json, Router,
    extract::State,
    http::{StatusCode, header},
    routing::get,
};
use chrono::{DateTime, Utc};
use community_bot_worker::WorkerLease;
use config::{Config, Credentials, GuildId};
use gateway::{Gateway, GatewayStatus};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::{
    net::TcpListener,
    signal,
    sync::watch,
    time::{MissedTickBehavior, timeout},
};
use twilight_model::gateway::payload::outgoing::update_presence::UpdatePresencePayload;

const POLL: Duration = Duration::from_secs(5);
const RETRY: Duration = Duration::from_secs(60);
const NO_STORE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "no-store")];

#[derive(Clone)]
struct Status {
    state: &'static str,
    detail: &'static str,
    guilds: Vec<GuildId>,
    gateway: Option<watch::Receiver<GatewayStatus>>,
    session_limit: Value,
    commands_registered: bool,
}

impl Status {
    fn idle(state: &'static str, detail: &'static str) -> Self {
        Self {
            state,
            detail,
            guilds: Vec::new(),
            gateway: None,
            session_limit: Value::Null,
            commands_registered: false,
        }
    }

    fn report(&self) -> Report {
        let mut report = Report {
            state: self.state,
            detail: self.detail,
            connected: false,
            identity: None,
            started_at: None,
            metadata: json!({}),
        };
        let Some(gateway) = &self.gateway else {
            return report;
        };
        let gateway = gateway.borrow();
        let available: Vec<String> = self
            .guilds
            .iter()
            .filter(|guild| gateway.available.contains(guild))
            .map(ToString::to_string)
            .collect();
        report.connected = gateway.connected && !available.is_empty();
        (report.state, report.detail) = if report.connected {
            if available.len() < self.guilds.len() {
                (
                    "connected",
                    "Connected; some configured servers are unavailable",
                )
            } else if self.commands_registered {
                ("connected", "Connected to Discord")
            } else {
                (
                    "connected",
                    "Connected; command registration is waiting to complete",
                )
            }
        } else if gateway.connected {
            (
                "guild_unavailable",
                "Waiting for an invited, configured server",
            )
        } else if gateway.started_at.is_some() {
            ("reconnecting", "Reconnecting to Discord")
        } else {
            ("connecting", "Waiting for the Discord gateway")
        };
        report.identity.clone_from(&gateway.identity);
        report.started_at = gateway.started_at;
        report.metadata = json!({
            "guildId": self.guilds.first().map(ToString::to_string),
            "guildIds": self.guilds.iter().map(ToString::to_string).collect::<Vec<_>>(),
            "availableGuildIds": available,
            "gatewayReady": gateway.connected,
            "guildAvailable": !available.is_empty(),
            "sessionStartLimit": self.session_limit,
            "commandsRegistered": self.commands_registered,
        });
        report
    }
}

struct Report {
    state: &'static str,
    detail: &'static str,
    connected: bool,
    identity: Option<String>,
    started_at: Option<DateTime<Utc>>,
    metadata: Value,
}

type Health = Arc<RwLock<Status>>;

#[derive(Default)]
struct Registration {
    published: Option<bool>,
    try_after: Option<Instant>,
}

struct Worker {
    pool: PgPool,
    health: Health,
    lease: Option<WorkerLease>,
    gateway: Option<Gateway>,
    started: Instant,
    last_attempt: Option<(Credentials, Instant)>,
    registration: HashMap<GuildId, Registration>,
    presence: Option<(UpdatePresencePayload, u64, Instant)>,
    announcements: announcements::Announcements,
}

impl Worker {
    async fn run(mut self) {
        let mut ticks = tokio::time::interval(POLL);
        ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut shutdown = std::pin::pin!(shutdown_signal());
        loop {
            tokio::select! {
                biased;
                _ = &mut shutdown => break,
                _ = async {
                    ticks.tick().await;
                    if !self.ensure_lease().await {
                        return;
                    }
                    if self.reconcile().await.is_err() {
                        self.disconnect().await;
                        eprintln!("discord: configuration, provider, or database operation failed");
                        let _ = self.publish(Status::idle("error",
                            "Check the bot token, application ID, server invitation, and database connection")).await;
                    }
                } => {}
            }
        }
        let stopping = Status::idle("stopping", "Discord service stopped");
        *self.health.write().unwrap() = stopping.clone();
        self.disconnect().await;
        if let Some(lease) = self.lease.as_mut()
            && timeout(Duration::from_secs(2), lease.check())
                .await
                .is_ok_and(|result| result.is_ok())
        {
            let _ = timeout(Duration::from_secs(3), self.publish(stopping)).await;
        }
    }

    async fn ensure_lease(&mut self) -> bool {
        if let Some(lease) = self.lease.as_mut() {
            if timeout(Duration::from_secs(3), lease.check())
                .await
                .is_ok_and(|result| result.is_ok())
            {
                return true;
            }
            self.disconnect().await;
            self.lease = None;
        }
        self.lease = timeout(Duration::from_secs(3), WorkerLease::acquire("discord"))
            .await
            .ok()
            .and_then(Result::ok)
            .flatten();
        if self.lease.is_none() {
            *self.health.write().unwrap() =
                Status::idle("waiting", "Waiting for the Discord worker lease");
        }
        self.lease.is_some()
    }

    async fn reconcile(&mut self) -> Result<()> {
        let config = Config::load(&self.pool).await?;
        let Some(config) = config.filter(|config| config.discord_enabled) else {
            self.disconnect().await;
            self.last_attempt = None;
            return self
                .publish(Status::idle("disconnected", "Discord is paused"))
                .await;
        };
        if config.discord_token_enc.is_none() {
            self.disconnect().await;
            return self
                .publish(Status::idle(
                    "needs_setup",
                    "Add the bot token in Connections",
                ))
                .await;
        }
        let credentials = config.credentials()?;
        let guilds = config.guilds()?;
        let disabled = config.disabled_guilds()?;
        let cooldown = config.cooldown()?;
        let desired_presence = config.presence()?;
        if self.gateway.as_ref().is_some_and(|gateway| {
            gateway.credentials != credentials
                || gateway.finished()
                || (gateway.status.borrow().started_at.is_none()
                    && gateway.launched.elapsed() >= Duration::from_secs(45))
        }) {
            self.disconnect().await;
        }

        if self.gateway.is_none() {
            if self
                .last_attempt
                .as_ref()
                .is_some_and(|(previous, time)| *previous == credentials && time.elapsed() < RETRY)
            {
                return self
                    .publish(Status::idle(
                        "error",
                        "Discord connection unavailable; retrying shortly",
                    ))
                    .await;
            }
            self.last_attempt = Some((credentials.clone(), Instant::now()));
            self.publish(Status::idle("connecting", "Verifying bot identity"))
                .await?;
            self.gateway = Gateway::connect(
                &self.pool,
                credentials,
                desired_presence.clone(),
                self.started,
            )
            .await?;
            self.presence = Some((desired_presence, 1, Instant::now()));
            return Ok(());
        }
        let Some(gateway) = &self.gateway else {
            return Ok(());
        };
        let current = gateway.status.borrow().clone();
        self.registration
            .retain(|id, _| guilds.contains(id) || disabled.contains(id));
        let available: Vec<GuildId> = guilds
            .iter()
            .copied()
            .filter(|id| current.connected && current.available.contains(id))
            .collect();
        gateway.gate.lock().unwrap().configure(
            if config.commands_enabled {
                &available
            } else {
                &[]
            },
            cooldown,
        );
        if current.connected {
            self.last_attempt = None;
            if let Some(name) = &current.display_name
                && config.discord_bot_display_name.as_ref() != Some(name)
            {
                sqlx::query(
                    "UPDATE settings SET discord_bot_display_name = $1, updated_at = now()
                    WHERE id = 'singleton' AND discord_enabled
                      AND discord_application_id = $2 AND discord_token_enc = $3",
                )
                .bind(name)
                .bind(gateway.credentials.application_id.to_string())
                .bind(&gateway.credentials.token_enc)
                .execute(&self.pool)
                .await?;
            }

            let now = Instant::now();
            if self
                .presence
                .as_ref()
                .is_none_or(|(presence, generation, last)| {
                    *generation != current.session_generation
                        || (*presence != desired_presence && now.duration_since(*last) >= POLL)
                })
                && gateway.update_presence(desired_presence.clone())
            {
                self.presence = Some((desired_presence, current.session_generation, now));
            }
            for id in available
                .iter()
                .chain(disabled.iter().filter(|id| current.available.contains(id)))
            {
                let enabled = config.commands_enabled && available.contains(id);
                let registration = self.registration.entry(*id).or_default();
                if registration.published != Some(enabled)
                    && registration
                        .try_after
                        .is_none_or(|deadline| now >= deadline)
                {
                    registration.try_after = Some(now + RETRY);
                    let commands = commands::registration(enabled);
                    let interaction = gateway.http.interaction(gateway.credentials.application_id);
                    if timeout(
                        Duration::from_secs(3),
                        interaction.set_guild_commands(*id, &commands),
                    )
                    .await
                    .is_ok_and(|response| response.is_ok())
                    {
                        registration.published = Some(enabled);
                        registration.try_after = None;
                    } else {
                        eprintln!("discord: guild command registration failed");
                    }
                    break;
                }
            }
            match timeout(
                Duration::from_secs(5),
                self.announcements.send_one(&self.pool, gateway, &available),
            )
            .await
            {
                Ok(Ok(())) => {}
                Ok(Err(_)) | Err(_) => {
                    eprintln!("discord: could not check Twitch announcement targets")
                }
            }
        }
        let registered = !available.is_empty()
            && available.iter().all(|id| {
                self.registration
                    .get(id)
                    .and_then(|registration| registration.published)
                    == Some(config.commands_enabled)
            });
        self.publish(Status {
            state: "connecting",
            detail: "Waiting for Discord",
            guilds,
            gateway: Some(gateway.status.clone()),
            session_limit: gateway.session_limit.clone(),
            commands_registered: registered,
        })
        .await
    }

    async fn disconnect(&mut self) {
        if let Some(gateway) = self.gateway.take() {
            gateway.disconnect().await;
        }
        self.registration.clear();
        self.presence = None;
        self.announcements = announcements::Announcements::default();
    }

    async fn publish(&self, status: Status) -> Result<()> {
        let report = status.report();
        *self.health.write().unwrap() = status;
        community_bot_worker::heartbeat(
            &self.pool,
            "discord",
            report.state,
            Some(report.detail),
            report.identity.as_deref(),
            report.started_at,
            report.metadata,
        )
        .await?;
        Ok(())
    }
}

async fn health(
    State(health): State<Health>,
) -> (
    StatusCode,
    [(header::HeaderName, &'static str); 1],
    Json<Value>,
) {
    let alive = health.read().unwrap().state != "stopping";
    (
        if alive {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        NO_STORE,
        Json(json!({ "alive": alive })),
    )
}

async fn readiness(
    State(health): State<Health>,
) -> (
    StatusCode,
    [(header::HeaderName, &'static str); 1],
    Json<Value>,
) {
    let report = health.read().unwrap().report();
    (
        if report.connected {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        NO_STORE,
        Json(json!({ "ready": report.connected, "state": report.state })),
    )
}

async fn shutdown_signal() {
    let mut terminate = signal::unix::signal(signal::unix::SignalKind::terminate())
        .expect("could not install SIGTERM handler");
    tokio::select! {
        _ = signal::ctrl_c() => {}
        _ = terminate.recv() => {}
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let started = Instant::now();
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "3003".to_owned())
        .parse()
        .context("Invalid PORT")?;
    ensure!(port != 0, "Invalid PORT");
    let pool = community_bot_worker::connect_database()
        .await
        .map_err(|_| anyhow::anyhow!("Could not connect to PostgreSQL"))?;
    let status = Arc::new(RwLock::new(Status::idle(
        "starting",
        "Waiting for dashboard configuration",
    )));
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, port))).await?;
    let router = Router::new()
        .route("/healthz", get(health))
        .route("/readyz", get(readiness))
        .with_state(status.clone());
    tokio::select! {
        result = axum::serve(listener, router) => result.context("Discord health listener stopped")?,
        _ = (Worker {
            pool, health: status, lease: None, gateway: None, started, last_attempt: None,
            registration: HashMap::new(), presence: None, announcements: announcements::Announcements::default(),
        }).run() => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn paused_service_is_alive_and_unready() {
        let state = Arc::new(RwLock::new(Status::idle(
            "disconnected",
            "Discord is paused",
        )));
        assert_eq!(health(State(state.clone())).await.0, StatusCode::OK);
        let (status, _, Json(body)) = readiness(State(state)).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body, json!({"ready": false, "state": "disconnected"}));
    }

    #[test]
    fn unavailable_guild_does_not_report_connected() {
        let (sender, receiver) = watch::channel(GatewayStatus {
            connected: true,
            ..GatewayStatus::default()
        });
        let mut status = Status::idle("connecting", "Waiting");
        let guild = GuildId::new(1);
        status.guilds = vec![guild];
        status.gateway = Some(receiver);
        assert_eq!(status.report().state, "guild_unavailable");
        sender.send_modify(|state| {
            state.available.insert(guild);
        });
        assert!(status.report().connected);
        sender.send_modify(|state| state.connected = false);
        assert!(!status.report().connected);
    }
}
