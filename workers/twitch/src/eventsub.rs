use std::collections::{BTreeSet, HashMap};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail, ensure};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::Value;
use tokio::net::TcpStream;
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{self, MissedTickBehavior};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async, tungstenite::Message};

use crate::provider::{Authorization, Provider, Subscription};

pub const EVENTSUB: &str = "wss://eventsub.wss.twitch.tv/ws";
type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

#[derive(Clone, PartialEq, Eq)]
pub struct Desired {
    pub auth: Authorization,
    pub subscriptions: Vec<Subscription>,
}

#[derive(Clone, Default)]
pub struct Status {
    pub enabled: BTreeSet<Subscription>,
    pub failed: bool,
}

pub struct Notification {
    pub subscription: Subscription,
    pub event: Value,
}

pub struct Listener {
    desired: watch::Sender<Desired>,
    status: watch::Receiver<Status>,
    messages: mpsc::Receiver<Notification>,
    task: JoinHandle<()>,
}

impl Listener {
    pub fn new(provider: Provider, desired: Desired) -> Self {
        Self::at(provider, desired, EVENTSUB)
    }

    fn at(provider: Provider, desired: Desired, endpoint: &str) -> Self {
        let (desired, rx) = watch::channel(desired);
        let (report, status) = watch::channel(Status::default());
        let (messages, inbox) = mpsc::channel(128);
        let endpoint = endpoint.to_owned();
        let task = tokio::spawn(run(provider, rx, report, messages, endpoint));
        Self {
            desired,
            status,
            messages: inbox,
            task,
        }
    }

    pub fn update(&self, desired: Desired) {
        self.desired.send_if_modified(|current| {
            if *current == desired {
                return false;
            }
            *current = desired;
            true
        });
    }

    pub fn status(&self) -> Status {
        self.status.borrow().clone()
    }

    pub async fn receive(&mut self) -> Option<Notification> {
        self.messages.recv().await
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[derive(Deserialize)]
struct Frame {
    metadata: Metadata,
    payload: Payload,
}

#[derive(Deserialize)]
struct Metadata {
    message_type: String,
}

#[derive(Deserialize)]
struct Payload {
    session: Option<Session>,
    subscription: Option<IncomingSubscription>,
    event: Option<Value>,
}

#[derive(Deserialize)]
struct Session {
    id: String,
    keepalive_timeout_seconds: Option<u64>,
    reconnect_url: Option<String>,
}

#[derive(Deserialize)]
struct IncomingSubscription {
    id: String,
}

async fn frame(socket: &mut Socket) -> Result<Frame> {
    while let Some(message) = socket.next().await {
        match message? {
            Message::Text(text) => return Ok(serde_json::from_str(text.as_str())?),
            // Tungstenite queues the pong automatically. Flush before awaiting another input.
            Message::Ping(_) => socket.flush().await?,
            Message::Close(_) => break,
            _ => {}
        }
    }
    bail!("Twitch EventSub closed the connection")
}

async fn connect(url: &str) -> Result<(Socket, Session)> {
    let (mut socket, _) = time::timeout(Duration::from_secs(8), connect_async(url)).await??;
    let welcome = time::timeout(Duration::from_secs(8), frame(&mut socket)).await??;
    ensure!(
        welcome.metadata.message_type == "session_welcome",
        "Missing Twitch EventSub welcome"
    );
    Ok((
        socket,
        welcome
            .payload
            .session
            .context("Missing Twitch EventSub session")?,
    ))
}

fn reconnect_url(url: &str, origin: &str) -> Result<()> {
    let url = reqwest::Url::parse(url)?;
    let origin = reqwest::Url::parse(origin)?;
    ensure!(
        url.origin() == origin.origin() && url.username().is_empty() && url.password().is_none(),
        "Invalid Twitch EventSub reconnect destination"
    );
    Ok(())
}

type Active = HashMap<Subscription, String>;

fn deliver(payload: Payload, active: &Active, inbox: &mpsc::Sender<Notification>) -> Result<()> {
    let Some(id) = payload.subscription.map(|subscription| subscription.id) else {
        return Ok(());
    };
    let Some((subscription, _)) = active.iter().find(|(_, active_id)| **active_id == id) else {
        return Ok(());
    };
    let Some(event) = payload.event else {
        return Ok(());
    };
    let notification = Notification {
        subscription: subscription.clone(),
        event,
    };
    match inbox.try_send(notification) {
        Ok(()) => Ok(()),
        Err(mpsc::error::TrySendError::Full(notification))
            if notification.subscription.kind == "channel.chat.message" =>
        {
            Ok(())
        }
        Err(_) => bail!("Twitch EventSub notification queue is unavailable"),
    }
}

fn report_status(report: &watch::Sender<Status>, active: &Active, failed: bool) {
    report.send_replace(Status {
        enabled: active.keys().cloned().collect(),
        failed,
    });
}

async fn session(
    provider: &Provider,
    desired: &watch::Receiver<Desired>,
    report: &watch::Sender<Status>,
    inbox: &mpsc::Sender<Notification>,
    endpoint: &str,
) -> Result<()> {
    let (mut socket, mut welcome) = connect(endpoint).await?;
    let mut keepalive = welcome
        .keepalive_timeout_seconds
        .context("Missing Twitch keepalive timeout")?;
    let mut deadline = time::Instant::now() + Duration::from_secs(keepalive + 2);
    let mut active = Active::new();
    let mut retry: HashMap<Subscription, Instant> = HashMap::new();
    // Twitch permits ordinary accounts 20 join attempts per 10 seconds.
    let mut updates = time::interval(Duration::from_millis(550));
    updates.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            result = frame(&mut socket) => {
                let incoming = result?;
                if matches!(incoming.metadata.message_type.as_str(), "notification" | "session_keepalive" | "session_reconnect") {
                    deadline = time::Instant::now() + Duration::from_secs(keepalive + 2);
                }
                match incoming.metadata.message_type.as_str() {
                    "notification" => deliver(incoming.payload, &active, inbox)?,
                    "revocation" => {
                        if let Some(id) = incoming.payload.subscription.map(|subscription| subscription.id)
                            && let Some(subscription) = active.iter().find_map(|(subscription, active_id)| (*active_id == id).then_some(subscription.clone())) {
                            active.remove(&subscription);
                            retry.insert(subscription, Instant::now() + Duration::from_secs(60));
                            report_status(report, &active, true);
                        }
                    }
                    "session_reconnect" => {
                        let url = incoming.payload.session.and_then(|session| session.reconnect_url).context("Missing Twitch EventSub reconnect URL")?;
                        reconnect_url(&url, endpoint)?;
                        let next = connect(&url);
                        tokio::pin!(next);
                        (socket, welcome) = loop {
                            tokio::select! {
                                replacement = &mut next => break replacement?,
                                old = frame(&mut socket) => {
                                    let Ok(old) = old else { break next.await?; };
                                    if old.metadata.message_type == "notification" {
                                        deliver(old.payload, &active, inbox)?;
                                    }
                                }
                            }
                        };
                        keepalive = welcome.keepalive_timeout_seconds.unwrap_or(keepalive);
                        deadline = time::Instant::now() + Duration::from_secs(keepalive + 2);
                    }
                    _ => {}
                }
            }
            _ = time::sleep_until(deadline) => bail!("Twitch EventSub keepalive expired"),
            _ = updates.tick() => {
                let next = desired.borrow().clone();
                if next.subscriptions.is_empty() { return Ok(()); }
                retry.retain(|subscription, _| next.subscriptions.contains(subscription));
                if let Some(subscription) = active.keys().find(|subscription| !next.subscriptions.contains(subscription)).cloned() {
                    let id = active.remove(&subscription).expect("active subscription exists");
                    report_status(report, &active, !retry.is_empty());
                    provider.unsubscribe(&next.auth, &id).await?;
                } else if let Some(subscription) = next.subscriptions.into_iter().find(|subscription| {
                    !active.contains_key(subscription) && retry.get(subscription).is_none_or(|after| Instant::now() >= *after)
                }) {
                    match provider.subscribe(&next.auth, &welcome.id, &subscription).await {
                        Ok(id) => {
                            retry.remove(&subscription);
                            active.insert(subscription, id);
                        }
                        Err(_) => { retry.insert(subscription, Instant::now() + Duration::from_secs(60)); }
                    }
                    report_status(report, &active, !retry.is_empty());
                }
            }
        }
    }
}

async fn run(
    provider: Provider,
    mut desired: watch::Receiver<Desired>,
    report: watch::Sender<Status>,
    inbox: mpsc::Sender<Notification>,
    endpoint: String,
) {
    let mut delay = Duration::from_secs(5);
    loop {
        if desired.borrow_and_update().subscriptions.is_empty() {
            if desired.changed().await.is_err() {
                return;
            }
            continue;
        }
        let disconnected = session(&provider, &desired, &report, &inbox, &endpoint)
            .await
            .is_err();
        if !report.borrow().enabled.is_empty() {
            delay = Duration::from_secs(5);
        }
        report.send_replace(Status {
            enabled: BTreeSet::new(),
            failed: disconnected,
        });
        if disconnected {
            // Credential or target changes should retry without the old connection's backoff.
            tokio::select! {
                changed = desired.changed() => if changed.is_err() { return; },
                _ = time::sleep(delay) => {},
            }
            delay = (delay * 2).min(Duration::from_secs(60));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, http::HeaderMap, routing::post};
    use serde_json::json;
    use tokio_tungstenite::accept_async;

    #[test]
    fn reconnect_keeps_the_twitch_origin() {
        assert!(reconnect_url("wss://eventsub.wss.twitch.tv/ws?trace=x", EVENTSUB).is_ok());
        assert!(reconnect_url("wss://other.example/ws", EVENTSUB).is_err());
        assert!(reconnect_url("ws://eventsub.wss.twitch.tv/ws", EVENTSUB).is_err());
    }

    #[test]
    fn notifications_must_belong_to_an_enabled_subscription() {
        let (sender, mut inbox) = mpsc::channel(1);
        let subscription = Subscription {
            kind: "channel.chat.message",
            channel: "123".into(),
        };
        let active = [(subscription, "confirmed".into())].into_iter().collect();
        let payload = |id: &str| {
            serde_json::from_value(
                serde_json::json!({ "subscription": { "id": id }, "event": { "message_id": "1" } }),
            )
            .unwrap()
        };
        deliver(payload("revoked"), &active, &sender).unwrap();
        assert!(inbox.try_recv().is_err());
        deliver(payload("confirmed"), &active, &sender).unwrap();
        assert_eq!(inbox.try_recv().unwrap().subscription.channel, "123");
    }

    #[tokio::test]
    async fn eventsub_reconnects_with_existing_subscriptions_and_scoped_chat_sends() {
        let ws = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let ws_address = ws.local_addr().unwrap();
        let http = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let root = format!("http://{}", http.local_addr().unwrap());
        let (subscribed, mut calls) = mpsc::channel::<String>(2);
        let router = Router::new()
            .route(
                "/eventsub/subscriptions",
                post(move |headers: HeaderMap, Json(body): Json<Value>| {
                    let subscribed = subscribed.clone();
                    async move {
                        assert_eq!(headers["client-id"], "app");
                        assert_eq!(headers["authorization"], "Bearer user-token");
                        assert_eq!(body["condition"]["broadcaster_user_id"], "100");
                        assert_eq!(body["condition"]["user_id"], "200");
                        subscribed
                            .send(body["transport"]["session_id"].as_str().unwrap().to_owned())
                            .await
                            .unwrap();
                        Json(json!({ "data": [{ "id": "subscription", "status": "enabled" }] }))
                    }
                }),
            )
            .route(
                "/chat/messages",
                post(|headers: HeaderMap, Json(body): Json<Value>| async move {
                    assert_eq!(headers["authorization"], "Bearer app-token");
                    assert_eq!(body["broadcaster_id"], "100");
                    assert_eq!(body["sender_id"], "200");
                    assert_eq!(body["for_source_only"], true);
                    Json(json!({ "data": [{ "is_sent": true }] }))
                }),
            );
        let http_task = tokio::spawn(async move { axum::serve(http, router).await.unwrap() });
        let provider = Provider::at(&root, &root).unwrap();
        let user = Authorization {
            client_id: "app".into(),
            user_id: "200".into(),
            access_token: "user-token".into(),
        };
        let app = Authorization {
            access_token: "app-token".into(),
            ..user.clone()
        };
        let socket = tokio::spawn(async move {
            let message = |kind, payload| {
                Message::Text(
                    json!({ "metadata": { "message_type": kind }, "payload": payload })
                        .to_string()
                        .into(),
                )
            };
            let welcome = |id| {
                message(
                    "session_welcome",
                    json!({ "session": { "id": id, "keepalive_timeout_seconds": 10 } }),
                )
            };
            let event = |id| {
                message(
                    "notification",
                    json!({ "subscription": { "id": "subscription" }, "event": { "message_id": id } }),
                )
            };
            let (connection, _) = ws.accept().await.unwrap();
            let mut first = accept_async(connection).await.unwrap();
            first.send(welcome("initial")).await.unwrap();
            assert_eq!(calls.recv().await.unwrap(), "initial");
            first
                .send(Message::Ping(vec![1, 2, 3].into()))
                .await
                .unwrap();
            assert!(
                matches!(first.next().await.unwrap().unwrap(), Message::Pong(body) if body == [1, 2, 3][..])
            );
            first.send(message("session_reconnect", json!({ "session": { "id": "initial", "reconnect_url": format!("ws://{ws_address}/replacement") } }))).await.unwrap();
            let (connection, _) = ws.accept().await.unwrap();
            let mut second = accept_async(connection).await.unwrap();
            first.send(event("during-handoff")).await.unwrap();
            time::sleep(Duration::from_millis(50)).await;
            second.send(welcome("replacement")).await.unwrap();
            second.send(event("after-handoff")).await.unwrap();
            assert!(
                time::timeout(Duration::from_millis(600), calls.recv())
                    .await
                    .is_err()
            );
        });
        let mut listener = Listener::at(
            provider.clone(),
            Desired {
                auth: user,
                subscriptions: vec![Subscription {
                    kind: "channel.chat.message",
                    channel: "100".into(),
                }],
            },
            &format!("ws://{ws_address}/ws"),
        );
        for expected in ["during-handoff", "after-handoff"] {
            let received = time::timeout(Duration::from_secs(5), listener.receive())
                .await
                .unwrap()
                .unwrap();
            assert_eq!(received.event["message_id"], expected);
            assert_eq!(received.subscription.channel, "100");
        }
        assert!(provider.send_chat(&app, "100", "hello").await.unwrap());
        socket.await.unwrap();
        http_task.abort();
    }
}
