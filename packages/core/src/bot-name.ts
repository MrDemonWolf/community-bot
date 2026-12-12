export const BOT_NAME_SOURCES = ["auto", "twitch", "discord", "custom"] as const;
export type BotNameSource = (typeof BOT_NAME_SOURCES)[number];

export function botIdentity(settings: {
  botNameSource: BotNameSource;
  botName: string | null;
  botLogin: string | null;
  twitchBotDisplayName: string | null;
  discordBotDisplayName: string | null;
}) {
  const twitch = settings.botLogin && (settings.twitchBotDisplayName || settings.botLogin);
  const discord = settings.discordBotDisplayName;
  const names = { auto: twitch || discord, twitch, discord, custom: settings.botName };
  return { name: names[settings.botNameSource] || "Community Bot", names };
}
