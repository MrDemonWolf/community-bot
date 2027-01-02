use std::time::Duration;

use anyhow::{Context, Result, ensure};
use serde_json::Value;
use sqlx::PgPool;
use twilight_model::{
    gateway::{
        payload::outgoing::update_presence::UpdatePresencePayload,
        presence::{ActivityType, MinimalActivity, Status},
    },
    id::{
        Id,
        marker::{ApplicationMarker, GuildMarker},
    },
};
use url::Url;

pub(crate) type GuildId = Id<GuildMarker>;

#[derive(sqlx::FromRow)]
pub(crate) struct Config {
    pub(crate) discord_enabled: bool,
    pub(crate) discord_token_enc: Option<String>,
    pub(crate) discord_application_id: Option<String>,
    pub(crate) discord_guild_id: Option<String>,
    pub(crate) discord_bot_display_name: Option<String>,
    enabled_guilds: Vec<String>,
    disabled_guilds: Vec<String>,
    discord_status: String,
    discord_activity_type: String,
    discord_activity_text: String,
    discord_activity_url: Option<String>,
    pub(crate) commands_enabled: bool,
    commands_config: Value,
    presence_enabled: bool,
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Credentials {
    pub(crate) application_id: Id<ApplicationMarker>,
    pub(crate) token_enc: String,
}

impl Config {
    pub(crate) async fn load(pool: &PgPool) -> sqlx::Result<Option<Self>> {
        sqlx::query_as(
            "SELECT s.discord_enabled, s.discord_token_enc, s.discord_application_id,
                    s.discord_guild_id, s.discord_bot_display_name,
                    ARRAY(SELECT g.guild_id FROM discord_guild g
                          WHERE g.application_id = s.discord_application_id AND g.enabled
                          ORDER BY g.guild_id) AS enabled_guilds,
                    ARRAY(SELECT g.guild_id FROM discord_guild g
                          WHERE g.application_id = s.discord_application_id AND NOT g.enabled
                          ORDER BY g.guild_id) AS disabled_guilds,
                    s.discord_status, s.discord_activity_type, s.discord_activity_text,
                    s.discord_activity_url, COALESCE(uptime.enabled, true) AS commands_enabled,
                    COALESCE(uptime.config, '{}'::jsonb) AS commands_config,
                    COALESCE(presence.enabled, true) AS presence_enabled
             FROM settings s
             LEFT JOIN feature_config uptime ON uptime.feature_id = 'discord.uptime'
             LEFT JOIN feature_config presence ON presence.feature_id = 'discord.presence'
             WHERE s.id = 'singleton'",
        )
        .fetch_optional(pool)
        .await
    }

    pub(crate) fn credentials(&self) -> Result<Credentials> {
        Ok(Credentials {
            application_id: snowflake(self.discord_application_id.as_deref())
                .map(Id::new)
                .context("Discord application ID is required")?,
            token_enc: self
                .discord_token_enc
                .clone()
                .context("Discord bot token is required")?,
        })
    }

    pub(crate) fn guilds(&self) -> Result<Vec<GuildId>> {
        let anchor = snowflake(self.discord_guild_id.as_deref())
            .map(GuildId::new)
            .context("Discord server ID is required")?;
        let disabled = self.disabled_guilds()?;
        let mut guilds = Vec::new();
        if !disabled.contains(&anchor) {
            guilds.push(anchor);
        }
        for guild in parse_guilds(&self.enabled_guilds)? {
            if guild != anchor {
                guilds.push(guild);
            }
        }
        Ok(guilds)
    }

    pub(crate) fn disabled_guilds(&self) -> Result<Vec<GuildId>> {
        parse_guilds(&self.disabled_guilds)
    }

    pub(crate) fn cooldown(&self) -> Result<Duration> {
        match self.commands_config.get("cooldownSeconds") {
            Some(value) => value
                .as_u64()
                .filter(|seconds| (1..=300).contains(seconds))
                .map(Duration::from_secs)
                .context("Invalid Discord command cooldown"),
            None => Ok(Duration::from_secs(3)),
        }
    }

    pub(crate) fn presence(&self) -> Result<UpdatePresencePayload> {
        if !self.presence_enabled {
            return Ok(UpdatePresencePayload {
                status: Status::Online,
                activities: Vec::new(),
                afk: false,
                since: None,
            });
        }
        let status = match self.discord_status.as_str() {
            "online" => Status::Online,
            "idle" => Status::Idle,
            "dnd" => Status::DoNotDisturb,
            "invisible" => Status::Invisible,
            _ => anyhow::bail!("Invalid Discord status"),
        };
        let text = self.discord_activity_text.trim();
        ensure!(
            self.discord_activity_text.encode_utf16().count() <= 128,
            "Invalid Discord activity text length"
        );
        let kind = match self.discord_activity_type.as_str() {
            "playing" => ActivityType::Playing,
            "listening" => ActivityType::Listening,
            "watching" => ActivityType::Watching,
            "competing" => ActivityType::Competing,
            "custom" => ActivityType::Custom,
            "streaming" => ActivityType::Streaming,
            _ => anyhow::bail!("Invalid Discord activity"),
        };
        let url = if kind == ActivityType::Streaming {
            Some(streaming_url(self.discord_activity_url.as_deref().unwrap_or_default())?.into())
        } else {
            None
        };
        let mut activity: twilight_model::gateway::presence::Activity = MinimalActivity {
            name: text.to_owned(),
            kind,
            url,
        }
        .into();
        if kind == ActivityType::Custom {
            activity.state = Some(text.to_owned());
        }
        Ok(UpdatePresencePayload {
            status,
            activities: (!text.is_empty()).then_some(activity).into_iter().collect(),
            afk: false,
            since: None,
        })
    }
}

fn parse_guilds(values: &[String]) -> Result<Vec<GuildId>> {
    values
        .iter()
        .map(|value| {
            snowflake(Some(value))
                .map(GuildId::new)
                .context("Invalid Discord server ID")
        })
        .collect()
}

fn snowflake(value: Option<&str>) -> Option<u64> {
    let value = value?;
    if !(17..=20).contains(&value.len()) || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok().filter(|id| *id != 0)
}

fn streaming_url(url: &str) -> Result<Url> {
    let url = Url::parse(url)?;
    ensure!(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none()
            && matches!(
                url.host_str(),
                Some("twitch.tv" | "www.twitch.tv" | "youtube.com" | "www.youtube.com")
            ),
        "Streaming activity needs an HTTPS Twitch or YouTube URL"
    );
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_provider_ids_before_constructing_typed_ids() {
        assert_eq!(
            snowflake(Some("123456789012345678")),
            Some(123456789012345678)
        );
        assert_eq!(snowflake(Some("000000000000000000")), None);
        assert_eq!(snowflake(Some("99999999999999999999")), None);
        assert_eq!(snowflake(Some("123456789a12345678")), None);
    }

    #[test]
    fn allows_only_the_supported_https_streaming_hosts() {
        assert!(streaming_url("https://www.twitch.tv/creator").is_ok());
        assert!(streaming_url("https://youtube.com/watch?v=demo").is_ok());
        for invalid in [
            "http://twitch.tv/creator",
            "https://twitch.tv.example.com",
            "https://twitch.tv:1234",
            "https://name@twitch.tv/creator",
        ] {
            assert!(streaming_url(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn keeps_the_anchor_until_disabled_and_deduplicates_registered_guilds() {
        let first = "123456789012345678";
        let second = "223456789012345678";
        let mut config = Config {
            discord_enabled: true,
            discord_token_enc: None,
            discord_application_id: None,
            discord_guild_id: Some(first.to_owned()),
            discord_bot_display_name: None,
            enabled_guilds: vec![first.to_owned(), second.to_owned()],
            disabled_guilds: Vec::new(),
            discord_status: "online".to_owned(),
            discord_activity_type: "watching".to_owned(),
            discord_activity_text: String::new(),
            discord_activity_url: None,
            commands_enabled: true,
            commands_config: serde_json::json!({}),
            presence_enabled: true,
        };
        assert_eq!(
            config.guilds().unwrap(),
            vec![
                first.parse::<GuildId>().unwrap(),
                second.parse::<GuildId>().unwrap()
            ]
        );
        config.enabled_guilds.remove(0);
        config.disabled_guilds.push(first.to_owned());
        assert_eq!(
            config.guilds().unwrap(),
            vec![second.parse::<GuildId>().unwrap()]
        );
    }
}
