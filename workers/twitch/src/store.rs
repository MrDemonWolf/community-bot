use std::time::Duration;

use anyhow::Result;
use sqlx::{FromRow, PgConnection, PgPool};

use crate::chat::ChatItem;

#[derive(Clone, FromRow)]
pub struct Settings {
    pub twitch_client_id: Option<String>,
    pub twitch_client_secret_enc: Option<String>,
    pub bot_user_id: Option<String>,
    pub bot_token_enc: Option<String>,
    pub bot_login: Option<String>,
    pub broadcaster_user_id: Option<String>,
    pub broadcaster_token_enc: Option<String>,
    pub broadcaster_login: Option<String>,
    pub twitch_enabled: bool,
    pub twitch_muted: bool,
    pub channel_points_enabled: bool,
    pub command_prefix: String,
    pub uptime_enabled: bool,
    pub cooldown: i32,
    pub rewards_enabled: bool,
}

#[derive(Clone, FromRow)]
pub struct Target {
    pub broadcaster_id: String,
    pub enabled: bool,
    pub muted: bool,
    pub authorized: bool,
}

#[derive(Clone, PartialEq, Eq)]
pub struct Credential {
    pub client_id: String,
    pub secret_enc: String,
    pub user_id: String,
    pub token_enc: String,
}

#[derive(Clone, Copy)]
pub enum Role {
    Bot,
    Broadcaster,
}

impl Settings {
    pub fn credential(&self, role: Role) -> Option<Credential> {
        let (user, token) = match role {
            Role::Bot => (&self.bot_user_id, &self.bot_token_enc),
            Role::Broadcaster => (&self.broadcaster_user_id, &self.broadcaster_token_enc),
        };
        Some(Credential {
            client_id: self.twitch_client_id.clone()?,
            secret_enc: self.twitch_client_secret_enc.clone()?,
            user_id: user.clone()?,
            token_enc: token.clone()?,
        })
    }

    pub fn cooldown(&self) -> Duration {
        Duration::from_secs(self.cooldown.clamp(1, 300) as u64)
    }
}

pub async fn settings(pool: &PgPool) -> Result<Settings> {
    // The dashboard also initializes this row. Avoid an extra round trip for existing installs.
    let query = || {
        sqlx::query_as::<_, Settings>("SELECT twitch_client_id, twitch_client_secret_enc,
        bot_user_id, bot_token_enc, bot_login, broadcaster_user_id, broadcaster_token_enc, broadcaster_login,
        twitch_enabled, twitch_muted, channel_points_enabled, command_prefix,
        coalesce(uptime.enabled, true) AS uptime_enabled,
        CASE WHEN uptime.config->>'cooldownSeconds' ~ '^[0-9]{1,3}$'
            THEN (uptime.config->>'cooldownSeconds')::integer ELSE 3 END AS cooldown,
        coalesce(rewards.enabled, false) AS rewards_enabled
        FROM settings LEFT JOIN feature_config AS uptime ON uptime.feature_id = 'twitch.uptime'
            LEFT JOIN feature_config AS rewards ON rewards.feature_id = 'twitch.channel-points'
        WHERE settings.id = 'singleton'")
    };
    if let Some(current) = query().fetch_optional(pool).await? {
        return Ok(current);
    }
    sqlx::query("INSERT INTO settings (id) VALUES ('singleton') ON CONFLICT DO NOTHING")
        .execute(pool)
        .await?;
    Ok(query().fetch_one(pool).await?)
}

pub async fn targets(pool: &PgPool, client_id: &str) -> Result<Vec<Target>> {
    Ok(sqlx::query_as(
        "SELECT broadcaster_id, enabled, muted,
        authorized_at IS NOT NULL AND client_id IS NOT DISTINCT FROM $1 AS authorized
        FROM twitch_channel ORDER BY broadcaster_id",
    )
    .bind(client_id)
    .fetch_all(pool)
    .await?)
}

pub async fn target_active(pool: &PgPool, channel: &str, client_id: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM twitch_channel WHERE broadcaster_id = $1
        AND client_id = $2 AND authorized_at IS NOT NULL AND enabled AND NOT muted)",
    )
    .bind(channel)
    .bind(client_id)
    .fetch_one(pool)
    .await?)
}

pub async fn replace_token(
    connection: &mut PgConnection,
    role: Role,
    expected: &Credential,
    next: &str,
) -> Result<bool> {
    let statement = match role {
        Role::Bot => "UPDATE settings SET bot_token_enc = $1 WHERE id = 'singleton' AND bot_user_id = $2
            AND bot_token_enc = $3 AND twitch_client_id = $4 AND twitch_client_secret_enc = $5",
        Role::Broadcaster => "UPDATE settings SET broadcaster_token_enc = $1 WHERE id = 'singleton' AND broadcaster_user_id = $2
            AND broadcaster_token_enc = $3 AND twitch_client_id = $4 AND twitch_client_secret_enc = $5",
    };
    Ok(sqlx::query(statement)
        .bind(next)
        .bind(&expected.user_id)
        .bind(&expected.token_enc)
        .bind(&expected.client_id)
        .bind(&expected.secret_enc)
        .execute(connection)
        .await?
        .rows_affected()
        == 1)
}

pub async fn lock_token(
    connection: &mut PgConnection,
    role: Role,
    expected: &Credential,
) -> Result<bool> {
    let statement = match role {
        Role::Bot => "SELECT bot_token_enc FROM settings WHERE id = 'singleton' AND bot_user_id = $1
            AND twitch_client_id = $2 AND twitch_client_secret_enc = $3 FOR UPDATE",
        Role::Broadcaster => "SELECT broadcaster_token_enc FROM settings WHERE id = 'singleton' AND broadcaster_user_id = $1
            AND twitch_client_id = $2 AND twitch_client_secret_enc = $3 FOR UPDATE",
    };
    let current: Option<Option<String>> = sqlx::query_scalar(statement)
        .bind(&expected.user_id)
        .bind(&expected.client_id)
        .bind(&expected.secret_enc)
        .fetch_optional(connection)
        .await?;
    Ok(current.flatten().as_ref() == Some(&expected.token_enc))
}

pub async fn custom_command(
    pool: &PgPool,
    channel: Option<&str>,
    name: &str,
) -> Result<Option<ChatItem>> {
    Ok(sqlx::query_as(
        "SELECT id, version, message, interval_minutes FROM twitch_chat
        WHERE enabled AND kind = 'command' AND channel_id IS NOT DISTINCT FROM $1 AND name = $2",
    )
    .bind(channel)
    .bind(name)
    .fetch_optional(pool)
    .await?)
}

pub async fn custom_names(pool: &PgPool, channel: Option<&str>) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT name FROM twitch_chat WHERE enabled AND kind = 'command'
        AND channel_id IS NOT DISTINCT FROM $1 ORDER BY name",
    )
    .bind(channel)
    .fetch_all(pool)
    .await?)
}

pub async fn timers(pool: &PgPool, channel: Option<&str>) -> Result<Vec<ChatItem>> {
    Ok(sqlx::query_as(
        "SELECT id, version, message, interval_minutes FROM twitch_chat
        WHERE enabled AND kind = 'timer' AND channel_id IS NOT DISTINCT FROM $1 ORDER BY name",
    )
    .bind(channel)
    .fetch_all(pool)
    .await?)
}

pub async fn item_enabled(pool: &PgPool, item: &ChatItem, channel: Option<&str>) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM twitch_chat WHERE id = $1 AND version = $2
        AND enabled AND channel_id IS NOT DISTINCT FROM $3)",
    )
    .bind(&item.id)
    .bind(item.version)
    .bind(channel)
    .fetch_one(pool)
    .await?)
}
