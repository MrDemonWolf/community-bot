use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use anyhow::{Context as _, Result};
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgPool;
use twilight_http::Client;
use twilight_model::{
    application::{
        command::{Command, CommandType},
        interaction::{Interaction, InteractionData},
    },
    channel::message::{AllowedMentions, MessageFlags},
    http::interaction::{InteractionResponse, InteractionResponseData, InteractionResponseType},
};
use twilight_util::builder::command::CommandBuilder;

use crate::config::GuildId;

const COMMANDS: [(&str, &str); 5] = [
    ("uptime", "How long the bot has been running."),
    ("botuptime", "An alias for bot uptime."),
    (
        "serveruptime",
        "OS-reported host uptime; containers may share their host's clock.",
    ),
    ("streamuptime", "How long the current stream has been live."),
    ("commands", "Show the available commands."),
];

const UNAVAILABLE: &str = "This command is temporarily unavailable. Please try again shortly.";

pub(crate) fn registration(enabled: bool) -> Vec<Command> {
    if enabled {
        return COMMANDS
            .iter()
            .map(|(name, description)| {
                CommandBuilder::new(*name, *description, CommandType::ChatInput).build()
            })
            .collect();
    }
    Vec::new()
}

#[derive(Default)]
pub(crate) struct Gate {
    guilds: HashMap<GuildId, Option<Instant>>,
    cooldown: Duration,
}

impl Gate {
    pub(crate) fn configure(&mut self, guilds: &[GuildId], cooldown: Duration) {
        self.guilds.retain(|guild, _| guilds.contains(guild));
        for guild in guilds {
            self.guilds.entry(*guild).or_default();
        }
        self.cooldown = cooldown;
    }

    pub(crate) fn reserve(
        &mut self,
        guild: Option<GuildId>,
        now: Instant,
    ) -> Result<(), &'static str> {
        let last = guild
            .and_then(|guild| self.guilds.get_mut(&guild))
            .ok_or("This command is not enabled in this server.")?;
        if last.is_some_and(|last| now.duration_since(last) < self.cooldown) {
            return Err("Please wait a moment before trying another command.");
        }
        *last = Some(now);
        Ok(())
    }
}

pub(crate) struct Handler {
    pub(crate) pool: PgPool,
    pub(crate) started: Instant,
    pub(crate) gate: Arc<Mutex<Gate>>,
}

impl Handler {
    pub(crate) async fn respond(
        &self,
        http: &Client,
        interaction: Interaction,
        available_guild: Option<GuildId>,
    ) -> Result<()> {
        let Some(InteractionData::ApplicationCommand(command)) = interaction.data else {
            return Ok(());
        };
        if command.kind != CommandType::ChatInput
            || !COMMANDS.iter().any(|(name, _)| *name == command.name)
        {
            return Ok(());
        }
        let client = http.interaction(interaction.application_id);
        let result = self
            .gate
            .lock()
            .unwrap()
            .reserve(available_guild, Instant::now());
        let response = match result {
            Err(message) => InteractionResponse {
                kind: InteractionResponseType::ChannelMessageWithSource,
                data: Some(InteractionResponseData {
                    content: Some(message.to_owned()),
                    flags: Some(MessageFlags::EPHEMERAL),
                    ..InteractionResponseData::default()
                }),
            },
            Ok(()) => InteractionResponse {
                kind: InteractionResponseType::DeferredChannelMessageWithSource,
                data: None,
            },
        };
        client
            .create_response(interaction.id, &interaction.token, &response)
            .await?;
        if result.is_ok() {
            let reply = self
                .reply(&command.name)
                .await
                .unwrap_or_else(|_| UNAVAILABLE.to_owned());
            client
                .update_response(&interaction.token)
                .content(Some(&reply))
                .allowed_mentions(Some(&AllowedMentions::default()))
                .await?;
        }
        Ok(())
    }

    async fn reply(&self, name: &str) -> Result<String> {
        Ok(match name {
            "uptime" | "botuptime" => {
                format!(
                    "Bot uptime: {}.",
                    duration(self.started.elapsed().as_secs())
                )
            }
            "serveruptime" => {
                let seconds = sysinfo::System::uptime().context("OS uptime unavailable")?;
                format!(
                    "OS-reported host uptime: {} (containers may report their host).",
                    duration(seconds)
                )
            }
            "streamuptime" => match read_stream(&self.pool).await? {
                Some(started) => format!(
                    "Stream uptime: {}.",
                    duration((Utc::now() - started).num_seconds().max(0) as u64)
                ),
                None => "The channel is offline.".to_owned(),
            },
            "commands" => format!(
                "Commands: {}.",
                COMMANDS
                    .iter()
                    .map(|(name, _)| format!("/{name}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
            _ => UNAVAILABLE.to_owned(),
        })
    }
}

pub(crate) async fn read_stream(pool: &PgPool) -> Result<Option<DateTime<Utc>>> {
    let metadata: Option<Value> = sqlx::query_scalar(
        "SELECT r.metadata FROM runtime r JOIN settings s ON s.id = 'singleton'
         WHERE r.service = 'twitch' AND r.heartbeat_at >= now() - interval '20 seconds'
           AND s.twitch_enabled AND r.metadata->>'broadcasterId' = s.broadcaster_user_id",
    )
    .fetch_optional(pool)
    .await?;
    stream_start(&metadata.context("Stream information is unavailable")?)
}

fn stream_start(metadata: &Value) -> Result<Option<DateTime<Utc>>> {
    match metadata.get("live").and_then(Value::as_bool) {
        Some(false) => Ok(None),
        Some(true) => {
            let started = metadata
                .get("streamStartedAt")
                .and_then(Value::as_str)
                .context("Stream start is unavailable")?;
            Ok(Some(started.parse()?))
        }
        None => anyhow::bail!("Stream information is unavailable"),
    }
}

fn duration(seconds: u64) -> String {
    let units = [
        (seconds / 86_400, "d"),
        (seconds / 3_600 % 24, "h"),
        (seconds / 60 % 60, "m"),
    ];
    let mut parts: Vec<String> = units
        .into_iter()
        .filter(|(amount, _)| *amount != 0)
        .map(|(amount, suffix)| format!("{amount}{suffix}"))
        .collect();
    parts.push(format!("{}s", seconds % 60));
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn usage_reserves_one_reply_per_guild_and_rechecks_the_allowlist() {
        let first = GuildId::new(1);
        let second = GuildId::new(2);
        let mut gate = Gate::default();
        let now = Instant::now();
        let cooldown = Duration::from_secs(3);
        gate.configure(&[first, second], cooldown);
        assert!(gate.reserve(Some(first), now).is_ok());
        assert!(gate.reserve(Some(first), now).is_err());
        assert!(gate.reserve(Some(second), now).is_ok());
        gate.configure(&[first], cooldown);
        assert!(gate.reserve(Some(second), now + cooldown).is_err());
        assert!(gate.reserve(Some(first), now + cooldown).is_ok());
    }

    #[test]
    fn publishes_and_removes_the_built_in_commands() {
        assert_eq!(registration(true).len(), 5);
        assert!(registration(false).is_empty());
        assert_eq!(duration(90_061), "1d 1h 1m 1s");
    }

    #[test]
    fn distinguishes_offline_from_unavailable_and_live() {
        assert_eq!(stream_start(&json!({"live": false})).unwrap(), None);
        for invalid in [json!({}), json!({"live": true, "streamStartedAt": "bad"})] {
            assert!(stream_start(&invalid).is_err());
        }
        let live = json!({"live": true, "streamStartedAt": "2026-10-15T12:00:00.000Z"});
        assert_eq!(
            stream_start(&live).unwrap().unwrap().to_rfc3339(),
            "2026-10-15T12:00:00+00:00"
        );
    }
}
