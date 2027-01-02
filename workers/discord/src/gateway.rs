use std::{
    collections::HashSet,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use anyhow::{Result, ensure};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::{
    sync::{oneshot, watch},
    task::JoinHandle,
    time::timeout,
};
use twilight_gateway::{
    CloseFrame, ConfigBuilder, Event, EventTypeFlags, Intents, MessageSender, Shard, ShardId,
    StreamExt,
};
use twilight_http::Client;
use twilight_model::{
    gateway::{
        OpCode,
        payload::{
            incoming::GuildCreate,
            outgoing::{UpdatePresence, update_presence::UpdatePresencePayload},
        },
    },
    user::CurrentUser,
};

use crate::{
    commands::{Gate, Handler},
    config::{Config, Credentials, GuildId},
};

#[derive(Clone, Default)]
pub(crate) struct GatewayStatus {
    pub(crate) connected: bool,
    pub(crate) available: HashSet<GuildId>,
    pub(crate) identity: Option<String>,
    pub(crate) display_name: Option<String>,
    pub(crate) started_at: Option<DateTime<Utc>>,
    pub(crate) session_generation: u64,
}

pub(crate) struct Gateway {
    pub(crate) credentials: Credentials,
    pub(crate) http: Arc<Client>,
    pub(crate) status: watch::Receiver<GatewayStatus>,
    pub(crate) session_limit: Value,
    pub(crate) gate: Arc<Mutex<Gate>>,
    pub(crate) launched: Instant,
    sender: MessageSender,
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

impl Gateway {
    pub(crate) async fn connect(
        pool: &PgPool,
        credentials: Credentials,
        presence: UpdatePresencePayload,
        process_start: Instant,
    ) -> Result<Option<Self>> {
        let token = community_bot_worker::open_secret(&credentials.token_enc)?;
        let token = token.trim();
        ensure!(
            !token.is_empty() && !token.chars().any(char::is_whitespace),
            "Expected a raw Discord bot token"
        );
        let http = Arc::new(
            Client::builder()
                .token(token.to_owned())
                .timeout(Duration::from_secs(10))
                .build(),
        );
        let (user, application, gateway) = timeout(Duration::from_secs(15), async {
            anyhow::Ok(tokio::try_join!(
                async { anyhow::Ok(http.current_user().await?.model().await?) },
                async { anyhow::Ok(http.current_user_application().await?.model().await?) },
                async { anyhow::Ok(http.gateway().authed().await?.model().await?) },
            )?)
        })
        .await??;
        ensure!(
            user.bot
                && user.id.get() == credentials.application_id.get()
                && application.id == credentials.application_id,
            "Discord bot identity mismatch"
        );

        // A pause or credential replacement during REST verification must not log in.
        let latest = Config::load(pool).await?;
        if !latest.is_some_and(|config| {
            config.discord_enabled && config.credentials().ok().as_ref() == Some(&credentials)
        }) {
            return Ok(None);
        }

        let config = ConfigBuilder::new(token.to_owned(), Intents::GUILDS)
            .presence(presence)
            .build();
        let shard = Shard::with_config(ShardId::ONE, config);
        let sender = shard.sender();
        let (stop, stop_requested) = oneshot::channel();
        let (state, status) = watch::channel(GatewayStatus::default());
        let gate = Arc::new(Mutex::new(Gate::default()));
        let commands = Arc::new(Handler {
            pool: pool.clone(),
            started: process_start,
            gate: gate.clone(),
        });
        let task = tokio::spawn(run(
            shard,
            state,
            stop_requested,
            http.clone(),
            commands,
            user,
        ));
        Ok(Some(Self {
            credentials,
            http,
            status,
            gate,
            session_limit: json!(gateway.session_start_limit),
            launched: Instant::now(),
            sender,
            stop,
            task,
        }))
    }

    pub(crate) fn finished(&self) -> bool {
        self.task.is_finished()
    }

    pub(crate) fn update_presence(&self, presence: UpdatePresencePayload) -> bool {
        self.sender
            .command(&UpdatePresence {
                d: presence,
                op: OpCode::PresenceUpdate,
            })
            .is_ok()
    }

    pub(crate) async fn disconnect(mut self) {
        self.gate.lock().unwrap().configure(&[], Duration::ZERO);
        let _ = self.stop.send(());
        if timeout(Duration::from_secs(3), &mut self.task)
            .await
            .is_err()
        {
            self.task.abort();
            let _ = self.task.await;
        }
    }
}

async fn run(
    mut shard: Shard,
    status: watch::Sender<GatewayStatus>,
    mut stop: oneshot::Receiver<()>,
    http: Arc<Client>,
    commands: Arc<Handler>,
    verified_user: CurrentUser,
) {
    let events = EventTypeFlags::READY
        | EventTypeFlags::RESUMED
        | EventTypeFlags::GUILD_CREATE
        | EventTypeFlags::GUILD_DELETE
        | EventTypeFlags::INTERACTION_CREATE
        | EventTypeFlags::GATEWAY_INVALIDATE_SESSION
        | EventTypeFlags::GATEWAY_RECONNECT;
    loop {
        let next = tokio::select! {
            biased;
            _ = &mut stop => break,
            next = shard.next_event(events) => next,
        };
        match next {
            Some(Ok(Event::Ready(ready))) => {
                if !ready.user.bot
                    || ready.user.id != verified_user.id
                    || ready.application.id.get() != verified_user.id.get()
                {
                    eprintln!("discord: gateway identity mismatch");
                    break;
                }
                status.send_modify(|status| {
                    status.connected = true;
                    status.available = ready
                        .guilds
                        .iter()
                        .filter(|guild| !guild.unavailable)
                        .map(|guild| guild.id)
                        .collect();
                    status.display_name = Some(
                        ready
                            .user
                            .global_name
                            .as_deref()
                            .map(str::trim)
                            .filter(|name| !name.is_empty())
                            .unwrap_or(&ready.user.name)
                            .to_owned(),
                    );
                    status.identity = Some(if ready.user.discriminator == 0 {
                        ready.user.name.clone()
                    } else {
                        format!("{}#{:04}", ready.user.name, ready.user.discriminator)
                    });
                    status.started_at.get_or_insert_with(Utc::now);
                    status.session_generation += 1;
                });
            }
            Some(Ok(Event::Resumed)) => {
                status.send_modify(|status| status.connected = true);
            }
            Some(Ok(Event::GuildCreate(guild))) => {
                status.send_modify(|status| match *guild {
                    GuildCreate::Available(guild) => {
                        status.available.insert(guild.id);
                    }
                    GuildCreate::Unavailable(guild) => {
                        status.available.remove(&guild.id);
                    }
                });
            }
            Some(Ok(Event::GuildDelete(guild))) => {
                status.send_modify(|status| {
                    status.available.remove(&guild.id);
                });
            }
            Some(Ok(Event::InteractionCreate(interaction))) => {
                let event = interaction.0;
                let available_guild = event.guild_id.filter(|id| {
                    let status = status.borrow();
                    status.connected && status.available.contains(id)
                });
                let (http, commands) = (http.clone(), commands.clone());
                tokio::spawn(async move {
                    if commands
                        .respond(&http, event, available_guild)
                        .await
                        .is_err()
                    {
                        eprintln!("discord: command response could not be delivered");
                    }
                });
            }
            Some(Ok(
                Event::GatewayClose(_)
                | Event::GatewayInvalidateSession(_)
                | Event::GatewayReconnect,
            )) => {
                status.send_modify(|status| status.connected = false);
            }
            Some(Err(_)) if !shard.state().is_identified() => {
                status.send_modify(|status| status.connected = false);
            }
            Some(Err(_)) => eprintln!("discord: unreadable gateway event"),
            None => break,
            _ => {}
        }
    }

    status.send_modify(|status| status.connected = false);
    if shard.state().is_identified() {
        shard.close(CloseFrame::NORMAL);
        let _ = timeout(Duration::from_secs(2), async {
            while let Some(next) = shard.next_event(EventTypeFlags::empty()).await {
                if matches!(next, Ok(Event::GatewayClose(_))) {
                    break;
                }
            }
        })
        .await;
    }
}
