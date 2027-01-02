use std::collections::{HashSet, VecDeque};
use std::time::{Duration, Instant};

use anyhow::Result;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use sqlx::{FromRow, PgPool};

use crate::provider::{Authorization, Provider};

#[derive(Deserialize)]
pub struct RewardEvent {
    pub id: String,
    pub broadcaster_user_id: String,
    pub user_id: String,
    pub user_login: String,
    pub user_input: String,
    pub reward: EventReward,
    pub status: String,
    pub redeemed_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct EventReward {
    pub id: String,
}

#[derive(FromRow)]
pub struct Action {
    pub redemption_id: String,
    pub reward_id: String,
    pub login: String,
    pub input: String,
    pub title: String,
    pub chat_response: String,
    pub auto_fulfill: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Default)]
pub struct Recovery {
    managed: HashSet<String>,
    pending: VecDeque<String>,
    after: Option<String>,
    checked_at: Option<Instant>,
}

impl Recovery {
    pub async fn step(
        &mut self,
        pool: &PgPool,
        provider: &Provider,
        auth: &Authorization,
    ) -> Result<()> {
        if self.pending.is_empty()
            && self
                .checked_at
                .is_none_or(|checked| checked.elapsed() >= Duration::from_secs(60))
        {
            let remote = provider.managed_rewards(auth).await?;
            let configured: Vec<String> = sqlx::query_scalar(
                "SELECT reward_id FROM reward_config WHERE is_managed ORDER BY reward_id",
            )
            .fetch_all(pool)
            .await?;
            self.managed = remote.into_iter().map(|reward| reward.id).collect();
            self.pending = configured
                .into_iter()
                .filter(|id| self.managed.contains(id))
                .collect();
            self.checked_at = Some(Instant::now());
            fail_abandoned(pool, &auth.user_id).await?;
        }
        let Some(reward_id) = self.pending.front() else {
            return Ok(());
        };
        let page = match provider
            .pending_redemptions(auth, reward_id, self.after.as_deref())
            .await
        {
            Ok(page) => page,
            Err(error) => {
                if error
                    .downcast_ref::<reqwest::Error>()
                    .and_then(reqwest::Error::status)
                    .is_some_and(|status| {
                        matches!(
                            status,
                            reqwest::StatusCode::FORBIDDEN | reqwest::StatusCode::NOT_FOUND
                        )
                    })
                {
                    self.managed.remove(reward_id);
                }
                self.pending.pop_front();
                self.after = None;
                return Err(error);
            }
        };
        for row in page.data {
            record(
                pool,
                RewardEvent {
                    id: row.id,
                    broadcaster_user_id: auth.user_id.clone(),
                    user_id: row.user_id,
                    user_login: row.user_login,
                    user_input: row.user_input,
                    status: row.status,
                    reward: EventReward {
                        id: reward_id.clone(),
                    },
                    redeemed_at: row.redeemed_at,
                },
            )
            .await?;
        }
        if page.pagination.cursor.is_none() || page.pagination.cursor == self.after {
            self.pending.pop_front();
            self.after = None;
        } else {
            self.after = page.pagination.cursor;
        }
        Ok(())
    }

    async fn next_action(&self, pool: &PgPool, broadcaster: &str) -> Result<Option<Action>> {
        if self.managed.is_empty() {
            return Ok(None);
        }
        let ids: Vec<_> = self.managed.iter().cloned().collect();
        Ok(sqlx::query_as("SELECT d.redemption_id, d.reward_id, d.login, d.input, c.title,
            c.chat_response, c.auto_fulfill, c.updated_at FROM redemption d JOIN reward_config c USING (reward_id)
            WHERE d.broadcaster_id = $1 AND d.reward_id = ANY($2) AND d.status = 'pending'
            AND d.action_state = 'pending' AND c.is_managed AND c.chat_response IS NOT NULL
            ORDER BY d.received_at, d.redemption_id LIMIT 1").bind(broadcaster).bind(ids).fetch_optional(pool).await?)
    }

    pub async fn claim_ready(
        &self,
        pool: &PgPool,
        broadcaster: &str,
        ready: bool,
    ) -> Result<Option<(Action, DateTime<Utc>)>> {
        if !ready {
            return Ok(None);
        }
        let Some(action) = self.next_action(pool, broadcaster).await? else {
            return Ok(None);
        };
        let Some(claimed_at) = claim(pool, broadcaster, &action).await? else {
            return Ok(None);
        };
        Ok(Some((action, claimed_at)))
    }
}

async fn fail_abandoned(pool: &PgPool, broadcaster: &str) -> Result<()> {
    // Expired claims could have sent before a crash. Expose them for manual resolution.
    sqlx::query("UPDATE redemption SET action_state = 'failed', handled_at = now() WHERE broadcaster_id = $1
        AND action_state = 'processing' AND (handled_at IS NULL OR handled_at < now() - interval '5 minutes')")
        .bind(broadcaster).execute(pool).await?;
    Ok(())
}

pub async fn record(pool: &PgPool, event: RewardEvent) -> Result<()> {
    let status = match event.status.to_ascii_lowercase().as_str() {
        "fulfilled" => "fulfilled",
        "canceled" => "canceled",
        _ => "pending",
    };
    // Skip rewards managed by other bots, and keep terminal statuses monotonic across replay.
    sqlx::query("INSERT INTO redemption (redemption_id, reward_id, broadcaster_id, user_id, login, input, status, received_at, handled_at)
        SELECT $1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $7 = 'pending' THEN NULL ELSE now() END
        WHERE EXISTS (SELECT 1 FROM reward_config WHERE reward_id = $2 AND is_managed)
        ON CONFLICT (redemption_id) DO UPDATE SET status = excluded.status, handled_at = coalesce(redemption.handled_at, now())
        WHERE redemption.broadcaster_id = excluded.broadcaster_id AND redemption.status = 'pending' AND excluded.status <> 'pending'")
        .bind(event.id).bind(event.reward.id).bind(event.broadcaster_user_id).bind(event.user_id)
        .bind(event.user_login).bind(event.user_input).bind(status).bind(event.redeemed_at).execute(pool).await?;
    Ok(())
}

pub async fn claim(
    pool: &PgPool,
    broadcaster: &str,
    action: &Action,
) -> Result<Option<DateTime<Utc>>> {
    Ok(sqlx::query_scalar("UPDATE redemption d SET action_state = 'processing', handled_at = now()
        WHERE d.redemption_id = $1 AND d.broadcaster_id = $2 AND d.status = 'pending' AND d.action_state = 'pending'
        AND EXISTS (SELECT 1 FROM reward_config c WHERE c.reward_id = d.reward_id AND c.is_managed AND c.updated_at = $3)
        RETURNING d.handled_at").bind(&action.redemption_id).bind(broadcaster).bind(action.updated_at).fetch_optional(pool).await?)
}

pub enum Outcome {
    NotAttempted,
    Failed,
    Sent { fulfilled: bool },
}

pub async fn complete(
    pool: &PgPool,
    broadcaster: &str,
    action: &Action,
    claim_at: DateTime<Utc>,
    outcome: Outcome,
) -> Result<()> {
    let (state, fulfilled) = match outcome {
        Outcome::NotAttempted => ("pending", false),
        Outcome::Failed => ("failed", false),
        Outcome::Sent { fulfilled } => ("sent", fulfilled),
    };
    sqlx::query("UPDATE redemption SET action_state = $4, status = CASE WHEN $5 AND status = 'pending' THEN 'fulfilled' ELSE status END,
        handled_at = CASE WHEN $4 = 'pending' AND status = 'pending' THEN NULL ELSE now() END
        WHERE redemption_id = $1 AND broadcaster_id = $2 AND action_state = 'processing' AND handled_at = $3")
        .bind(&action.redemption_id).bind(broadcaster).bind(claim_at).bind(state).bind(fulfilled).execute(pool).await?;
    Ok(())
}

pub fn message(action: &Action) -> String {
    let mut result = String::new();
    let mut template = action.chat_response.as_str();
    while let Some(start) = template.find('{') {
        let (text, remaining) = template.split_at(start);
        result.push_str(text);
        if let Some((value, tail)) = [
            ("{user}", &action.login),
            ("{input}", &action.input),
            ("{reward}", &action.title),
        ]
        .into_iter()
        .find_map(|(key, value)| remaining.strip_prefix(key).map(|tail| (value, tail)))
        {
            result.push_str(value);
            template = tail;
        } else {
            result.push('{');
            template = &remaining[1..];
        }
    }
    result.push_str(template);
    result
        .chars()
        .take(500)
        .map(|c| if c.is_ascii_control() { ' ' } else { c })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reward_template_replaces_once_and_sanitizes_controls() {
        let action = Action {
            redemption_id: "id".into(),
            reward_id: "reward".into(),
            login: "viewer".into(),
            input: "{reward}\n🧪".into(),
            title: "Hydrate".into(),
            chat_response: "@{user} {reward}: {input} {other}".into(),
            auto_fulfill: false,
            updated_at: Utc::now(),
        };
        assert_eq!(message(&action), "@viewer Hydrate: {reward} 🧪 {other}");
    }

    #[tokio::test]
    async fn a_missing_reward_does_not_block_recovery_for_other_rewards() -> Result<()> {
        use axum::{
            Json, Router, extract::Query, http::StatusCode, response::IntoResponse, routing::get,
        };
        use serde_json::json;
        use std::collections::HashMap;

        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let host = format!("http://{}", socket.local_addr()?);
        let router = Router::new().route(
            "/channel_points/custom_rewards/redemptions",
            get(|Query(query): Query<HashMap<String, String>>| async move {
                if query.get("reward_id").is_some_and(|id| id == "missing") {
                    return StatusCode::NOT_FOUND.into_response();
                }
                Json(json!({ "data": [] })).into_response()
            }),
        );
        let server = tokio::spawn(async move { axum::serve(socket, router).await });
        let provider = Provider::at(&host, &host)?;
        let pool =
            sqlx::postgres::PgPoolOptions::new().connect_lazy("postgresql://localhost:1/unused")?;
        let auth = Authorization {
            client_id: "app".into(),
            user_id: "owner".into(),
            access_token: "fixture".into(),
        };
        let mut recovery = Recovery {
            managed: ["missing".to_owned(), "active".to_owned()]
                .into_iter()
                .collect(),
            pending: ["missing".to_owned(), "active".to_owned()]
                .into_iter()
                .collect(),
            ..Default::default()
        };
        assert!(recovery.step(&pool, &provider, &auth).await.is_err());
        assert!(!recovery.managed.contains("missing"));
        recovery.step(&pool, &provider, &auth).await?;
        assert!(recovery.pending.is_empty());
        server.abort();
        Ok(())
    }

    #[tokio::test]
    #[ignore = "requires the migrated disposable PostgreSQL fixture"]
    async fn postgres_scopes_chat_and_atomically_recovers_rewards() -> Result<()> {
        use crate::store;
        use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

        let options: PgConnectOptions = std::env::var("TWITCH_TEST_DATABASE_URL")?.parse()?;
        anyhow::ensure!(
            options.get_database() == Some("community_bot_twitch_fixture"),
            "Use the disposable Twitch fixture database"
        );
        let pool = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(options)
            .await?;
        let primary = "12457833";
        let secondary = "98765432";
        let reward = "twitch-rust-fixture-reward";
        let redemption = "twitch-rust-fixture-redemption";
        let command = "rust_fixture";
        sqlx::query("DELETE FROM redemption WHERE redemption_id = $1")
            .bind(redemption)
            .execute(&pool)
            .await?;
        sqlx::query("DELETE FROM twitch_chat WHERE id IN ('twitch-fixture-main', 'twitch-fixture-secondary')").execute(&pool).await?;
        let settings = store::settings(&pool).await?;
        assert!(!settings.twitch_enabled && !settings.channel_points_enabled);
        sqlx::query("INSERT INTO twitch_channel (broadcaster_id, client_id, login, enabled, authorized_at)
            VALUES ($1, 'fixture-app', 'fixture', true, now()) ON CONFLICT (broadcaster_id) DO NOTHING").bind(secondary).execute(&pool).await?;
        sqlx::query(
            "INSERT INTO twitch_chat (id, kind, name, message, enabled, channel_id)
            VALUES ('twitch-fixture-main', 'command', $1, 'primary', true, NULL),
                   ('twitch-fixture-secondary', 'command', $1, 'secondary', true, $2)",
        )
        .bind(command)
        .bind(secondary)
        .execute(&pool)
        .await?;
        assert_eq!(
            store::custom_command(&pool, None, command)
                .await?
                .unwrap()
                .message,
            "primary"
        );
        assert_eq!(
            store::custom_command(&pool, Some(secondary), command)
                .await?
                .unwrap()
                .message,
            "secondary"
        );
        assert!(
            store::custom_command(&pool, Some(primary), command)
                .await?
                .is_none()
        );
        assert!(store::target_active(&pool, secondary, "fixture-app").await?);
        assert!(!store::target_active(&pool, secondary, "stale-app").await?);

        sqlx::query(
            "INSERT INTO reward_config (reward_id, title, cost, chat_response, auto_fulfill)
            VALUES ($1, 'Hydrate', 1, '@{user}', true) ON CONFLICT (reward_id) DO NOTHING",
        )
        .bind(reward)
        .execute(&pool)
        .await?;
        let event = |status: &str| RewardEvent {
            id: redemption.into(),
            broadcaster_user_id: primary.into(),
            user_id: "42".into(),
            user_login: "viewer".into(),
            user_input: "".into(),
            status: status.into(),
            reward: EventReward { id: reward.into() },
            redeemed_at: Utc::now(),
        };
        let mut unmanaged = event("unfulfilled");
        unmanaged.reward.id = "twitch-fixture-other-bots-reward".into();
        record(&pool, unmanaged).await?;
        let retained: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM redemption WHERE redemption_id = $1)")
                .bind(redemption)
                .fetch_one(&pool)
                .await?;
        assert!(!retained);
        record(&pool, event("unfulfilled")).await?;
        record(&pool, event("unfulfilled")).await?;
        let recovery = Recovery {
            managed: [reward.to_owned()].into_iter().collect(),
            ..Default::default()
        };
        let action = recovery.next_action(&pool, primary).await?.unwrap();
        assert!(recovery.next_action(&pool, secondary).await?.is_none());
        assert!(recovery.claim_ready(&pool, primary, false).await?.is_none());
        assert!(recovery.next_action(&pool, primary).await?.is_some());
        let (first, second) = tokio::try_join!(
            claim(&pool, primary, &action),
            claim(&pool, primary, &action)
        )?;
        assert_ne!(first.is_some(), second.is_some());
        let claimed = first.or(second).unwrap();
        fail_abandoned(&pool, primary).await?;
        assert!(claim(&pool, primary, &action).await?.is_none());
        complete(&pool, primary, &action, claimed, Outcome::NotAttempted).await?;
        assert!(claim(&pool, primary, &action).await?.is_some());
        sqlx::query("UPDATE redemption SET handled_at = now() - interval '6 minutes' WHERE redemption_id = $1")
            .bind(redemption).execute(&pool).await?;
        fail_abandoned(&pool, primary).await?;
        record(&pool, event("fulfilled")).await?;
        record(&pool, event("unfulfilled")).await?;
        let final_row: (String, String) =
            sqlx::query_as("SELECT action_state, status FROM redemption WHERE redemption_id = $1")
                .bind(redemption)
                .fetch_one(&pool)
                .await?;
        assert_eq!(final_row, ("failed".into(), "fulfilled".into()));
        assert!(claim(&pool, primary, &action).await?.is_none());

        let mut concurrent = event("unfulfilled");
        concurrent.id = format!("{redemption}-concurrent");
        let concurrent_id = concurrent.id.clone();
        sqlx::query("DELETE FROM redemption WHERE redemption_id = $1")
            .bind(&concurrent_id)
            .execute(&pool)
            .await?;
        record(&pool, concurrent).await?;
        let (action, claimed) = recovery.claim_ready(&pool, primary, true).await?.unwrap();
        let mut canceled = event("canceled");
        canceled.id = concurrent_id.clone();
        record(&pool, canceled).await?;
        complete(
            &pool,
            primary,
            &action,
            claimed,
            Outcome::Sent { fulfilled: true },
        )
        .await?;
        let final_row: (String, String) =
            sqlx::query_as("SELECT action_state, status FROM redemption WHERE redemption_id = $1")
                .bind(&concurrent_id)
                .fetch_one(&pool)
                .await?;
        assert_eq!(final_row, ("sent".into(), "canceled".into()));
        sqlx::query("DELETE FROM redemption WHERE redemption_id = $1")
            .bind(&concurrent_id)
            .execute(&pool)
            .await?;

        sqlx::query("DELETE FROM redemption WHERE redemption_id = $1")
            .bind(redemption)
            .execute(&pool)
            .await?;
        sqlx::query("DELETE FROM reward_config WHERE reward_id = $1")
            .bind(reward)
            .execute(&pool)
            .await?;
        sqlx::query("DELETE FROM twitch_chat WHERE id = 'twitch-fixture-main'")
            .execute(&pool)
            .await?;
        sqlx::query("DELETE FROM twitch_channel WHERE broadcaster_id = $1")
            .bind(secondary)
            .execute(&pool)
            .await?;
        Ok(())
    }
}
