use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::Deserialize;

pub const COMMANDS: [&str; 5] = [
    "uptime",
    "botuptime",
    "serveruptime",
    "streamuptime",
    "commands",
];

#[derive(Debug, Deserialize)]
pub struct ChatEvent {
    pub broadcaster_user_id: String,
    pub chatter_user_id: String,
    pub source_broadcaster_user_id: Option<String>,
    pub message_id: String,
    pub message: ChatText,
}

#[derive(Debug, Deserialize)]
pub struct ChatText {
    pub text: String,
}

impl ChatEvent {
    pub fn command(&self, bot_id: &str, prefix: &str) -> Option<String> {
        if prefix.is_empty()
            || self.chatter_user_id == bot_id
            || self
                .source_broadcaster_user_id
                .as_ref()
                .is_some_and(|source| source != &self.broadcaster_user_id)
        {
            return None;
        }
        let name = self
            .message
            .text
            .strip_prefix(prefix)?
            .split_whitespace()
            .next()?
            .to_ascii_lowercase();
        let bytes = name.as_bytes();
        (bytes.len() <= 32
            && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
            && bytes
                .iter()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')))
        .then_some(name)
    }
}

#[derive(Default)]
pub struct ReplyGate {
    seen: VecDeque<String>,
    last_response: Option<Instant>,
}

impl ReplyGate {
    pub fn accept(&mut self, id: String, now: Instant, cooldown: Duration) -> bool {
        if id.is_empty() || self.seen.contains(&id) {
            return false;
        }
        if self.seen.len() >= 200 {
            self.seen.pop_front();
        }
        // A redelivery of a message suppressed by cooldown stays suppressed.
        self.seen.push_back(id);
        if self
            .last_response
            .is_some_and(|last| now.duration_since(last) < cooldown)
        {
            return false;
        }
        self.last_response = Some(now);
        true
    }
}

pub fn format_duration(mut seconds: u64) -> String {
    let mut result = Vec::with_capacity(4);
    for (unit, size) in [("d", 86400), ("h", 3600), ("m", 60)] {
        let count = seconds / size;
        if count > 0 {
            result.push(format!("{count}{unit}"));
        }
        seconds %= size;
    }
    result.push(format!("{seconds}s"));
    result.join(" ")
}

pub fn command_list(prefix: &str, custom: &[String]) -> String {
    let mut result = format!(
        "Commands: {prefix}{}",
        COMMANDS.join(&format!(", {prefix}"))
    );
    for name in custom {
        let next = format!(", {prefix}{name}");
        if result.chars().count() + next.chars().count() > 499 {
            result.push('…');
            return result;
        }
        result.push_str(&next);
    }
    result.push('.');
    result
}

#[derive(sqlx::FromRow)]
pub struct ChatItem {
    pub id: String,
    pub version: i32,
    pub message: String,
    pub interval_minutes: Option<i32>,
}

#[derive(Default)]
pub struct Timers {
    due: HashMap<String, (i32, Instant)>,
    last_post: Option<Instant>,
    started_at: Option<DateTime<Utc>>,
}

impl Timers {
    pub fn reset(&mut self) {
        self.due.clear();
    }

    pub fn stream(&mut self, start: Option<DateTime<Utc>>) {
        if start != self.started_at {
            self.started_at = start;
            self.reset();
        }
    }

    pub fn next<'a>(&mut self, items: &'a [ChatItem], now: Instant) -> Option<&'a ChatItem> {
        self.due
            .retain(|id, _| items.iter().any(|item| &item.id == id));
        let mut next = None;
        for item in items {
            let Some(minutes) = item.interval_minutes.filter(|minutes| *minutes > 0) else {
                continue;
            };
            let interval = Duration::from_secs(minutes as u64 * 60);
            let (version, due_at) = self
                .due
                .entry(item.id.clone())
                .or_insert((item.version, now + interval));
            if *version != item.version {
                (*version, *due_at) = (item.version, now + interval);
            }
            if *due_at <= now && next.is_none_or(|(_, earlier, _)| *due_at < earlier) {
                next = Some((item, *due_at, interval));
            }
        }
        if self
            .last_post
            .is_some_and(|last| now.duration_since(last) < Duration::from_secs(60))
        {
            return None;
        }
        let (item, _, interval) = next?;
        // Consume the slot before sending. Twitch may have accepted a request that timed out.
        self.last_post = Some(now);
        self.due
            .insert(item.id.clone(), (item.version, now + interval));
        Some(item)
    }
}

#[derive(Default)]
pub struct ChatLimit {
    recent: VecDeque<Instant>,
    per_channel: HashMap<String, Instant>,
}

impl ChatLimit {
    pub fn ready(&mut self, channel: &str, now: Instant) -> bool {
        self.recent
            .retain(|at| now.duration_since(*at) < Duration::from_secs(30));
        self.per_channel
            .retain(|_, at| now.duration_since(*at) < Duration::from_secs(1));
        // Use Twitch's ordinary-account limits even when the bot has channel privileges.
        self.recent.len() < 20 && !self.per_channel.contains_key(channel)
    }

    pub fn record(&mut self, channel: &str, now: Instant) {
        self.recent.push_back(now);
        self.per_channel.insert(channel.to_owned(), now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_ignores_bot_echoes_and_other_shared_channels() {
        let mut event = ChatEvent {
            broadcaster_user_id: "10".into(),
            chatter_user_id: "20".into(),
            source_broadcaster_user_id: None,
            message_id: "message".into(),
            message: ChatText {
                text: "🐺UPTIME extra".into(),
            },
        };
        assert_eq!(event.command("30", "🐺").as_deref(), Some("uptime"));
        assert_eq!(event.command("20", "🐺"), None);
        assert_eq!(event.command("30", "!"), None);
        event.source_broadcaster_user_id = Some("40".into());
        assert_eq!(event.command("30", "🐺"), None);
        event.source_broadcaster_user_id = Some("10".into());
        assert!(event.command("30", "🐺").is_some());
        assert_eq!(format_duration(90061), "1d 1h 1m 1s");
    }

    #[test]
    fn reply_cooldown_and_deduplication_remain_per_channel() {
        let mut first = ReplyGate::default();
        let mut second = ReplyGate::default();
        let now = Instant::now();
        let cooldown = Duration::from_secs(3);
        assert!(first.accept("one".into(), now, cooldown));
        assert!(!first.accept("two".into(), now, cooldown));
        assert!(second.accept("two".into(), now, cooldown));
        assert!(!first.accept("one".into(), now + cooldown, cooldown));
        assert!(!first.accept("two".into(), now + cooldown, cooldown));
        assert!(first.accept("three".into(), now + cooldown, cooldown));
    }

    #[test]
    fn timers_wait_for_current_version_and_space_posts_after_an_outage() {
        let mut timers = Timers::default();
        let mut items = [
            ChatItem {
                id: "a".into(),
                version: 1,
                message: "one".into(),
                interval_minutes: Some(1),
            },
            ChatItem {
                id: "b".into(),
                version: 1,
                message: "two".into(),
                interval_minutes: Some(1),
            },
        ];
        let now = Instant::now();
        let minute = Duration::from_secs(60);
        assert!(timers.next(&items, now).is_none());
        assert_eq!(timers.next(&items, now + minute * 30).unwrap().id, "a");
        assert!(
            timers
                .next(&items, now + minute * 30 + Duration::from_secs(1))
                .is_none()
        );
        items[1].version = 2;
        assert_eq!(timers.next(&items, now + minute * 31).unwrap().id, "a");
        assert_eq!(timers.next(&items, now + minute * 32).unwrap().id, "a");
        assert_eq!(timers.next(&items, now + minute * 33).unwrap().id, "b");
        timers.reset();
        assert!(timers.next(&items, now + minute * 34).is_none());
    }

    #[test]
    fn twitch_send_limit_combines_channels_without_blocking_unrelated_rooms() {
        let mut limit = ChatLimit::default();
        let now = Instant::now();
        for i in 0..20 {
            let channel = i.to_string();
            assert!(limit.ready(&channel, now));
            limit.record(&channel, now);
            assert!(!limit.ready(&channel, now));
        }
        assert!(!limit.ready("new", now));
        assert!(limit.ready("new", now + Duration::from_secs(30)));
    }
}
