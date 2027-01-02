use std::time::Duration;

use anyhow::{Context, Result, ensure};
use chrono::{DateTime, Utc};
use reqwest::{Client, Method, RequestBuilder, StatusCode};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::json;

const HELIX: &str = "https://api.twitch.tv/helix";
const IDENTITY: &str = "https://id.twitch.tv/oauth2";

#[derive(Clone)]
pub struct Provider {
    client: Client,
    helix: String,
    identity: String,
}

#[derive(Clone, PartialEq, Eq)]
pub struct Authorization {
    pub client_id: String,
    pub user_id: String,
    pub access_token: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredToken {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<u64>,
    pub obtainment_timestamp: i64,
    pub scope: Vec<String>,
}

impl StoredToken {
    pub fn expires_soon(&self) -> bool {
        self.expires_in.is_some_and(|expires| {
            Utc::now()
                .timestamp_millis()
                .saturating_sub(self.obtainment_timestamp)
                / 1000
                + 30
                >= expires as i64
        })
    }
}

#[derive(Deserialize)]
pub struct TokenInfo {
    pub client_id: String,
    pub user_id: String,
    pub scopes: Vec<String>,
}

#[derive(Deserialize)]
pub struct AppToken {
    pub access_token: String,
    pub expires_in: u64,
}

#[derive(Deserialize)]
pub struct Grant {
    pub user_id: String,
    pub has_authorized: bool,
    pub scopes: Vec<String>,
}

#[derive(Deserialize)]
struct RefreshResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
    scope: Vec<String>,
}

#[derive(Deserialize)]
pub struct Data<T> {
    pub data: Vec<T>,
    #[serde(default)]
    pub pagination: Pagination,
}

#[derive(Default, Deserialize)]
pub struct Pagination {
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct Stream {
    pub id: String,
    pub user_id: String,
    pub title: String,
    pub game_name: String,
    pub viewer_count: u64,
    pub started_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct RewardId {
    pub id: String,
}

#[derive(Deserialize)]
pub struct Redemption {
    pub id: String,
    pub user_id: String,
    pub user_login: String,
    pub user_input: String,
    pub status: String,
    pub redeemed_at: DateTime<Utc>,
}

#[derive(Deserialize)]
struct ChatReceipt {
    is_sent: bool,
}

#[derive(Deserialize)]
pub struct SubscriptionReceipt {
    pub id: String,
    pub status: String,
}

#[derive(Clone, Hash, PartialEq, Eq, PartialOrd, Ord)]
pub struct Subscription {
    pub kind: &'static str,
    pub channel: String,
}

impl Provider {
    pub fn new() -> Result<Self> {
        Self::at(HELIX, IDENTITY)
    }

    pub fn at(helix: &str, identity: &str) -> Result<Self> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            client,
            helix: helix.into(),
            identity: identity.into(),
        })
    }

    fn helix(&self, method: Method, path: &str, auth: &Authorization) -> RequestBuilder {
        self.client
            .request(method, format!("{}{path}", self.helix))
            .header("Client-Id", &auth.client_id)
            .bearer_auth(&auth.access_token)
    }

    async fn data<T: DeserializeOwned>(&self, request: RequestBuilder) -> Result<Data<T>> {
        Ok(request.send().await?.error_for_status()?.json().await?)
    }

    pub async fn validate(&self, access_token: &str) -> Result<Option<TokenInfo>> {
        let response = self
            .client
            .get(format!("{}/validate", self.identity))
            .bearer_auth(access_token)
            .send()
            .await?;
        if response.status() == StatusCode::UNAUTHORIZED {
            return Ok(None);
        }
        Ok(Some(response.error_for_status()?.json().await?))
    }

    pub async fn refresh(
        &self,
        client_id: &str,
        secret: &str,
        token: &StoredToken,
    ) -> Result<StoredToken> {
        let previous = token
            .refresh_token
            .as_deref()
            .context("Twitch connection needs authorization")?;
        let next = self
            .client
            .post(format!("{}/token", self.identity))
            .form(&[
                ("grant_type", "refresh_token"),
                ("refresh_token", previous),
                ("client_id", client_id),
                ("client_secret", secret),
            ])
            .send()
            .await?
            .error_for_status()?
            .json::<RefreshResponse>()
            .await?;
        Ok(StoredToken {
            access_token: next.access_token,
            refresh_token: next.refresh_token.or_else(|| token.refresh_token.clone()),
            expires_in: Some(next.expires_in),
            obtainment_timestamp: Utc::now().timestamp_millis(),
            scope: next.scope,
        })
    }

    pub async fn app_token(&self, client_id: &str, secret: &str) -> Result<AppToken> {
        Ok(self
            .client
            .post(format!("{}/token", self.identity))
            .form(&[
                ("grant_type", "client_credentials"),
                ("client_id", client_id),
                ("client_secret", secret),
            ])
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?)
    }

    pub async fn grants(&self, auth: &Authorization, ids: &[&str]) -> Result<Vec<Grant>> {
        let mut grants = Vec::new();
        for chunk in ids.chunks(10) {
            let query: Vec<_> = chunk.iter().map(|id| ("user_id", *id)).collect();
            let response: Data<Grant> = self
                .data(
                    self.helix(Method::GET, "/authorization/users", auth)
                        .query(&query),
                )
                .await?;
            grants.extend(response.data);
        }
        Ok(grants)
    }

    pub async fn subscribe(
        &self,
        auth: &Authorization,
        session_id: &str,
        subscription: &Subscription,
    ) -> Result<String> {
        let mut condition = json!({ "broadcaster_user_id": subscription.channel });
        if subscription.kind == "channel.chat.message" {
            condition["user_id"] = json!(auth.user_id);
        }
        let mut response: Data<SubscriptionReceipt> = self
            .data(
                self.helix(Method::POST, "/eventsub/subscriptions", auth)
                    .json(&json!({
                        "type": subscription.kind,
                        "version": "1",
                        "condition": condition,
                        "transport": { "method": "websocket", "session_id": session_id },
                    })),
            )
            .await?;
        let receipt = response
            .data
            .pop()
            .context("Twitch did not confirm the subscription")?;
        ensure!(
            receipt.status == "enabled",
            "Twitch declined the subscription"
        );
        Ok(receipt.id)
    }

    pub async fn unsubscribe(&self, auth: &Authorization, id: &str) -> Result<()> {
        let response = self
            .helix(Method::DELETE, "/eventsub/subscriptions", auth)
            .query(&[("id", id)])
            .send()
            .await?;
        if response.status() != StatusCode::NOT_FOUND {
            response.error_for_status()?;
        }
        Ok(())
    }

    pub async fn streams(&self, auth: &Authorization, channels: &[&str]) -> Result<Vec<Stream>> {
        let mut streams = Vec::new();
        for chunk in channels.chunks(100) {
            let query: Vec<_> = chunk.iter().map(|channel| ("user_id", *channel)).collect();
            let result: Data<Stream> = self
                .data(self.helix(Method::GET, "/streams", auth).query(&query))
                .await?;
            streams.extend(result.data);
        }
        Ok(streams)
    }

    pub async fn send_chat(
        &self,
        auth: &Authorization,
        channel: &str,
        message: &str,
    ) -> Result<bool> {
        // User-token sends mirror into every Shared Chat room and reject this privacy flag.
        let body = json!({
            "broadcaster_id": channel, "sender_id": auth.user_id, "message": message,
            "for_source_only": true,
        });
        let response: Data<ChatReceipt> = self
            .data(self.helix(Method::POST, "/chat/messages", auth).json(&body))
            .await?;
        Ok(response
            .data
            .into_iter()
            .next()
            .context("Twitch did not confirm message delivery")?
            .is_sent)
    }

    pub async fn managed_rewards(&self, auth: &Authorization) -> Result<Vec<RewardId>> {
        let response: Data<RewardId> = self
            .data(
                self.helix(Method::GET, "/channel_points/custom_rewards", auth)
                    .query(&[
                        ("broadcaster_id", auth.user_id.as_str()),
                        ("only_manageable_rewards", "true"),
                    ]),
            )
            .await?;
        Ok(response.data)
    }

    pub async fn pending_redemptions(
        &self,
        auth: &Authorization,
        reward: &str,
        after: Option<&str>,
    ) -> Result<Data<Redemption>> {
        let mut query = vec![
            ("broadcaster_id", auth.user_id.as_str()),
            ("reward_id", reward),
            ("status", "UNFULFILLED"),
            ("first", "50"),
        ];
        if let Some(after) = after {
            query.push(("after", after));
        }
        self.data(
            self.helix(
                Method::GET,
                "/channel_points/custom_rewards/redemptions",
                auth,
            )
            .query(&query),
        )
        .await
    }

    pub async fn fulfill(&self, auth: &Authorization, reward: &str, id: &str) -> Result<()> {
        self.helix(
            Method::PATCH,
            "/channel_points/custom_rewards/redemptions",
            auth,
        )
        .query(&[
            ("broadcaster_id", auth.user_id.as_str()),
            ("reward_id", reward),
            ("id", id),
        ])
        .json(&json!({ "status": "FULFILLED" }))
        .send()
        .await?
        .error_for_status()?;
        Ok(())
    }
}
