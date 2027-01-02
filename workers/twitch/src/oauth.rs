use std::collections::BTreeSet;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, ensure};
use community_bot_worker::{open_secret, seal_secret};
use sqlx::PgPool;

use crate::provider::{Authorization, Provider, StoredToken};
use crate::store::{self, Credential, Role};

pub const CHAT_SCOPES: &[&str] = &["user:read:chat", "user:write:chat"];
pub const REWARDS_SCOPES: &[&str] = &["channel:manage:redemptions"];

pub struct Account {
    pub auth: Authorization,
    pub credential: Credential,
    token: StoredToken,
    checked_at: Instant,
}

impl Account {
    pub async fn validate(
        pool: &PgPool,
        provider: &Provider,
        role: Role,
        mut credential: Credential,
        scopes: &[&str],
    ) -> Result<Self> {
        let plaintext = open_secret(&credential.token_enc)?;
        let mut token: StoredToken =
            serde_json::from_str(&plaintext).context("Invalid stored Twitch token format")?;
        let info = if token.expires_soon() {
            None
        } else {
            provider.validate(&token.access_token).await?
        };
        let info = match info {
            Some(info) => info,
            None => {
                // Dashboard requests may also rotate the broadcaster refresh token.
                let mut transaction = pool.begin().await?;
                ensure!(
                    store::lock_token(&mut transaction, role, &credential).await?,
                    "Twitch credentials changed before refresh"
                );
                let secret = open_secret(&credential.secret_enc)?;
                token = provider
                    .refresh(&credential.client_id, &secret, &token)
                    .await?;
                let info = provider
                    .validate(&token.access_token)
                    .await?
                    .context("Refreshed Twitch token is invalid")?;
                validate_scopes(&credential, &info, scopes)?;
                let next = seal_secret(&serde_json::to_string(&token)?)?;
                ensure!(
                    store::replace_token(&mut transaction, role, &credential, &next).await?,
                    "Twitch credentials changed during refresh"
                );
                transaction.commit().await?;
                credential.token_enc = next;
                info
            }
        };
        validate_scopes(&credential, &info, scopes)?;
        token.scope = info.scopes;
        Ok(Self {
            auth: Authorization {
                client_id: credential.client_id.clone(),
                user_id: credential.user_id.clone(),
                access_token: token.access_token.clone(),
            },
            credential,
            token,
            checked_at: Instant::now(),
        })
    }

    pub fn due(&self) -> bool {
        self.token.expires_soon() || self.checked_at.elapsed() >= Duration::from_secs(3600)
    }

    pub fn permits(&self, scope: &str) -> bool {
        self.token.scope.iter().any(|current| current == scope)
    }
}

fn validate_scopes(
    credential: &Credential,
    info: &crate::provider::TokenInfo,
    scopes: &[&str],
) -> Result<()> {
    ensure!(
        info.client_id == credential.client_id && info.user_id == credential.user_id,
        "Twitch identity does not match the configured connection"
    );
    ensure!(
        scopes
            .iter()
            .all(|scope| info.scopes.iter().any(|granted| granted == scope)),
        "Twitch connection needs the required scopes"
    );
    Ok(())
}

#[derive(Default)]
pub struct AppAccess {
    credential: Option<(String, String, String)>,
    pub auth: Option<Authorization>,
    pub allowed: BTreeSet<String>,
    channels: Vec<String>,
    expires: Option<Instant>,
    next_check: Option<Instant>,
}

impl AppAccess {
    pub async fn update(
        &mut self,
        provider: &Provider,
        bot: &Account,
        targets: Vec<String>,
    ) -> Result<()> {
        if targets.is_empty() || !bot.permits("user:bot") {
            *self = Self::default();
            return Ok(());
        }
        let credential = (
            &bot.credential.client_id,
            &bot.credential.secret_enc,
            &bot.credential.user_id,
        );
        if self
            .credential
            .as_ref()
            .map(|(id, enc, user)| (id, enc, user))
            != Some(credential)
        {
            *self = Self::default();
            self.credential = Some((
                credential.0.clone(),
                credential.1.clone(),
                credential.2.clone(),
            ));
        }
        let now = Instant::now();
        let update = targets != self.channels;
        if update {
            self.channels = targets;
        }
        if !update && self.next_check.is_some_and(|next| now < next) {
            return Ok(());
        }
        self.next_check = Some(now + Duration::from_secs(15));
        self.allowed.clear();
        if self.expires.is_none_or(|expiry| now >= expiry) {
            let secret = open_secret(credential.1)?;
            let token = provider.app_token(credential.0, &secret).await?;
            self.auth = Some(Authorization {
                client_id: credential.0.clone(),
                user_id: credential.2.clone(),
                access_token: token.access_token,
            });
            self.expires = Some(now + Duration::from_secs(token.expires_in.saturating_sub(30)));
        }
        let ids: Vec<_> = std::iter::once(credential.2.as_str())
            .chain(self.channels.iter().map(String::as_str))
            .collect();
        let auth = self
            .auth
            .as_ref()
            .context("Missing Twitch app access token")?;
        let grants = match provider.grants(auth, &ids).await {
            Ok(grants) => grants,
            Err(error) => {
                if error
                    .downcast_ref::<reqwest::Error>()
                    .and_then(reqwest::Error::status)
                    == Some(reqwest::StatusCode::UNAUTHORIZED)
                {
                    self.expires = None;
                }
                return Err(error);
            }
        };
        let has_scope = |id: &str, scope: &str| {
            grants.iter().any(|grant| {
                grant.user_id == id
                    && grant.has_authorized
                    && grant.scopes.iter().any(|current| current == scope)
            })
        };
        if has_scope(credential.2, "user:bot") && has_scope(credential.2, "user:write:chat") {
            self.allowed.extend(
                self.channels
                    .iter()
                    .filter(|id| has_scope(id, "channel:bot"))
                    .cloned(),
            );
        }
        self.next_check = Some(now + Duration::from_secs(60));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, extract::RawQuery, http::HeaderMap, routing::get};
    use serde_json::json;
    use std::sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    };

    #[tokio::test]
    async fn app_grants_cover_all_rooms_and_drop_a_revoked_primary() -> Result<()> {
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let host = format!("http://{}", socket.local_addr()?);
        let revoked = Arc::new(AtomicBool::new(false));
        let calls = Arc::new(AtomicUsize::new(0));
        let (revoked_at_provider, calls_at_provider) = (revoked.clone(), calls.clone());
        let router = Router::new().route(
            "/authorization/users",
            get(move |headers: HeaderMap, RawQuery(query): RawQuery| {
                let (revoked, calls) = (revoked_at_provider.clone(), calls_at_provider.clone());
                async move {
                    assert_eq!(headers["authorization"], "Bearer fixture-app");
                    calls.fetch_add(1, Ordering::Relaxed);
                    let query = query.unwrap();
                    let ids: Vec<_> = query
                        .split('&')
                        .map(|item| item.strip_prefix("user_id=").unwrap())
                        .collect();
                    assert!(!ids.is_empty() && ids.len() <= 10);
                    let grants: Vec<_> = ids
                        .into_iter()
                        .map(|id| {
                            let allowed =
                                id != "109" && (id != "100" || !revoked.load(Ordering::Relaxed));
                            let scopes = if id == "200" {
                                vec!["user:bot", "user:write:chat"]
                            } else {
                                vec!["channel:bot"]
                            };
                            json!({ "user_id": id, "scopes": scopes, "has_authorized": allowed })
                        })
                        .collect();
                    Json(json!({ "data": grants }))
                }
            }),
        );
        let server = tokio::spawn(async move { axum::serve(socket, router).await });
        let provider = Provider::at(&host, &host)?;
        let credential = Credential {
            client_id: "app".into(),
            secret_enc: "fixture".into(),
            user_id: "200".into(),
            token_enc: "fixture".into(),
        };
        let auth = Authorization {
            client_id: credential.client_id.clone(),
            user_id: credential.user_id.clone(),
            access_token: "fixture-user".into(),
        };
        let bot = Account {
            auth: auth.clone(),
            credential: credential.clone(),
            checked_at: Instant::now(),
            token: StoredToken {
                access_token: auth.access_token.clone(),
                refresh_token: None,
                expires_in: None,
                obtainment_timestamp: 0,
                scope: vec!["user:bot".into()],
            },
        };
        let mut access = AppAccess {
            credential: Some((
                credential.client_id,
                credential.secret_enc,
                credential.user_id,
            )),
            auth: Some(Authorization {
                access_token: "fixture-app".into(),
                ..auth
            }),
            expires: Some(Instant::now() + Duration::from_secs(600)),
            ..Default::default()
        };
        let channels: Vec<_> = (100..110).map(|id| id.to_string()).collect();
        access.update(&provider, &bot, channels.clone()).await?;
        assert_eq!(calls.load(Ordering::Relaxed), 2);
        assert_eq!(access.allowed.len(), 9);
        assert!(access.allowed.contains("100"));
        assert!(!access.allowed.contains("109"));
        revoked.store(true, Ordering::Relaxed);
        access.next_check = None;
        access.update(&provider, &bot, channels).await?;
        assert_eq!(calls.load(Ordering::Relaxed), 4);
        assert!(!access.allowed.contains("100"));
        assert!(access.allowed.contains("101"));
        server.abort();
        Ok(())
    }
}
