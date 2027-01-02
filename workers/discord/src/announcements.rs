use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, ensure};
use sqlx::PgPool;
use twilight_model::{
    channel::{ChannelType, message::AllowedMentions},
    id::{Id, marker::ChannelMarker},
};

use crate::{config::GuildId, gateway::Gateway};

#[derive(sqlx::FromRow)]
struct Target {
    guild_id: String,
    channel_id: String,
    broadcaster_login: String,
    stream_id: String,
}

const CANDIDATES: &str = "SELECT target.guild_id, target.channel_id, s.broadcaster_login,
       r.metadata->>'streamId' AS stream_id
FROM discord_announcement target
JOIN discord_guild g ON g.guild_id = target.guild_id
JOIN settings s ON s.id = 'singleton'
JOIN runtime r ON r.service = 'twitch'
WHERE target.enabled AND g.enabled AND g.application_id = $1
  AND s.discord_enabled AND s.discord_application_id = $1 AND s.discord_token_enc = $2
  AND target.guild_id = ANY($3)
  AND s.twitch_enabled AND s.broadcaster_login IS NOT NULL
  AND r.heartbeat_at >= now() - interval '20 seconds'
  AND r.metadata->'live' = 'true'::jsonb
  AND r.metadata->>'broadcasterId' = s.broadcaster_user_id
  AND r.metadata->>'streamId' IS NOT NULL
  AND target.last_stream_id IS DISTINCT FROM r.metadata->>'streamId'
ORDER BY target.guild_id, target.channel_id";

// A Postgres row lock serializes claims per channel, including during overlapping rollouts.
// Keep this write before the external send because Discord can't prove a timed-out send failed.
const CLAIM: &str = "UPDATE discord_announcement target
SET last_stream_id = $4
FROM discord_guild g, settings s, runtime r
WHERE target.guild_id = $1 AND target.channel_id = $2 AND target.enabled
  AND g.guild_id = target.guild_id AND g.enabled AND g.application_id = $3
  AND s.id = 'singleton' AND s.discord_enabled AND s.discord_application_id = $3
  AND s.discord_token_enc = $5 AND s.twitch_enabled AND s.broadcaster_login = $6
  AND r.service = 'twitch' AND r.heartbeat_at >= now() - interval '20 seconds'
  AND r.metadata->'live' = 'true'::jsonb
  AND r.metadata->>'broadcasterId' = s.broadcaster_user_id AND r.metadata->>'streamId' = $4
  AND target.last_stream_id IS DISTINCT FROM $4";

#[derive(Default)]
pub(crate) struct Announcements {
    try_after: HashMap<String, Instant>,
}

impl Announcements {
    pub(crate) async fn send_one(
        &mut self,
        pool: &PgPool,
        gateway: &Gateway,
        available: &[GuildId],
    ) -> Result<()> {
        if available.is_empty() {
            return Ok(());
        }
        let app_id = gateway.credentials.application_id.to_string();
        let guild_ids: Vec<String> = available.iter().map(ToString::to_string).collect();
        let targets: Vec<Target> = sqlx::query_as(CANDIDATES)
            .bind(&app_id)
            .bind(&gateway.credentials.token_enc)
            .bind(guild_ids)
            .fetch_all(pool)
            .await?;
        let now = Instant::now();
        self.try_after.retain(|_, retry| *retry > now);
        let Some(target) = targets
            .into_iter()
            .find(|t| !self.try_after.contains_key(&t.channel_id))
        else {
            return Ok(());
        };
        self.try_after
            .insert(target.channel_id.clone(), now + Duration::from_secs(60));
        if target.send(pool, gateway, &app_id).await.is_err() {
            // SDK errors can include request payloads and response bodies.
            eprintln!("discord: Twitch announcement delivery failed");
        }
        Ok(())
    }
}

impl Target {
    async fn send(&self, pool: &PgPool, gateway: &Gateway, app_id: &str) -> Result<()> {
        let message = announcement(&self.broadcaster_login)?;
        let channel_id: Id<ChannelMarker> = self.channel_id.parse()?;
        let guild_id: GuildId = self.guild_id.parse()?;
        let channel = gateway.http.channel(channel_id).await?.model().await?;
        ensure!(
            channel.guild_id == Some(guild_id)
                && matches!(
                    channel.kind,
                    ChannelType::GuildText | ChannelType::GuildAnnouncement
                ),
            "Announcement destination is not a text channel in its configured server"
        );
        {
            let status = gateway.status.borrow();
            if !status.connected || !status.available.contains(&guild_id) {
                return Ok(());
            }
        }
        let claimed = sqlx::query(CLAIM)
            .bind(&self.guild_id)
            .bind(&self.channel_id)
            .bind(app_id)
            .bind(&self.stream_id)
            .bind(&gateway.credentials.token_enc)
            .bind(&self.broadcaster_login)
            .execute(pool)
            .await?
            .rows_affected()
            == 1;
        if claimed {
            gateway
                .http
                .create_message(channel_id)
                .content(&message)
                .allowed_mentions(Some(&AllowedMentions::default()))
                .await?;
        }
        Ok(())
    }
}

fn announcement(login: &str) -> Result<String> {
    let name = (!login.is_empty()
        && login.len() <= 25
        && login
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_'))
    .then_some(login)
    .context("Invalid primary Twitch login")?;
    Ok(format!(
        "{name} is live on Twitch! https://www.twitch.tv/{name}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn announcement_only_links_a_literal_twitch_login() {
        assert_eq!(
            announcement("creator_1").unwrap(),
            "creator_1 is live on Twitch! https://www.twitch.tv/creator_1"
        );
        for malformed in ["", "creator\n@everyone", "../creator", "OtherSite"] {
            assert!(announcement(malformed).is_err());
        }
    }
}
