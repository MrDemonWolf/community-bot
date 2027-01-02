mod secrets;

use std::{env, time::Duration};

use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{Connection, PgConnection, PgPool, postgres::PgPoolOptions};

pub use secrets::{open_secret, seal_secret};

pub async fn connect_database() -> Result<PgPool> {
    let url = env::var("DATABASE_URL").context("DATABASE_URL is required")?;
    PgPoolOptions::new()
        .max_connections(4)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&url)
        .await
        .context("Could not connect to PostgreSQL")
}

pub struct WorkerLease(PgConnection);

impl WorkerLease {
    pub async fn acquire(service: &str) -> Result<Option<Self>> {
        let url = env::var("DATABASE_URL").context("DATABASE_URL is required")?;
        let mut connection = PgConnection::connect(&url)
            .await
            .context("Could not open the worker lease connection")?;
        let acquired = sqlx::query_scalar::<_, bool>(
            "SELECT pg_try_advisory_lock(hashtextextended('community-bot.worker.' || $1, 0))",
        )
        .bind(service)
        .fetch_one(&mut connection)
        .await?;
        Ok(acquired.then_some(Self(connection)))
    }

    pub async fn check(&mut self) -> Result<()> {
        sqlx::query("SELECT 1").execute(&mut self.0).await?;
        Ok(())
    }
}

pub async fn heartbeat(
    pool: &PgPool,
    service: &str,
    state: &str,
    detail: Option<&str>,
    identity: Option<&str>,
    started_at: Option<DateTime<Utc>>,
    metadata: Value,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO runtime (service, state, detail, identity, started_at, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (service) DO UPDATE SET state = EXCLUDED.state, detail = EXCLUDED.detail,
         identity = EXCLUDED.identity, started_at = EXCLUDED.started_at,
         metadata = EXCLUDED.metadata, heartbeat_at = now()",
    )
    .bind(service)
    .bind(state)
    .bind(detail.unwrap_or_default())
    .bind(identity)
    .bind(started_at)
    .bind(metadata)
    .execute(pool)
    .await?;
    Ok(())
}
