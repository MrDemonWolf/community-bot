import { getSettings } from "./settings";
import { getRuntimes } from "./runtime";
import { getFeatureConfigs } from "./features";
import { twitchCommandNames } from "./twitch-chat";
import { featureEnabled } from "@community-bot/core/features";
import { commandList } from "@community-bot/core/commands";
import { botIdentity } from "@community-bot/core/bot-name";
export { commandList } from "@community-bot/core/commands";

export async function getPublicChannel() {
  const s = await getSettings();
  if (!s.publicPageEnabled) return null;
  const [runtimes, features, customNames] = await Promise.all([getRuntimes(), getFeatureConfigs(), twitchCommandNames()]);
  const state = (service: string) => {
    const row = runtimes.find((r) => r.service === service);
    return row && !row.stale ? row.state : "offline";
  };
  const twitch = runtimes.find((r) => r.service === "twitch");
  const stream = twitch && !twitch.stale ? twitch.metadata : {};
  return {
    botName: botIdentity(s).name,
    channelName: s.channelName,
    description: s.publicDescription,
    commands: commandList(s.commandPrefix, customNames, featureEnabled("uptime", features, "twitch")),
    discord: { state: state("discord") },
    twitch: {
      state: state("twitch"),
      live: typeof stream.live === "boolean" ? stream.live : null,
      title: typeof stream.title === "string" ? stream.title : null,
      category: typeof stream.category === "string" ? stream.category : null,
      viewers: typeof stream.viewers === "number" ? stream.viewers : null,
      streamStartedAt:
        typeof stream.streamStartedAt === "string"
          ? stream.streamStartedAt
          : null,
    },
  };
}
