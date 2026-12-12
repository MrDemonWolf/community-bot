import { expect, test } from "bun:test";
import { botIdentity } from "./bot-name";

const settings = {
  botNameSource: "auto",
  botName: "My helper",
  botLogin: "chatbot",
  twitchBotDisplayName: "ChatBot",
  discordBotDisplayName: "Server helper",
  broadcasterLogin: "creator",
} as const;

test("automatic naming uses the bot display name, existing login, Discord, then the product", () => {
  expect(botIdentity(settings).name).toBe("ChatBot");
  expect(botIdentity({ ...settings, twitchBotDisplayName: null }).name).toBe("chatbot");
  const disconnected = { ...settings, botLogin: null };
  expect(botIdentity(disconnected).name).toBe("Server helper");
  expect(botIdentity({ ...disconnected, discordBotDisplayName: null }).name).toBe("Community Bot");
});

test("choosing a source never substitutes another account or exposes an inactive custom name", () => {
  expect(botIdentity({ ...settings, botNameSource: "custom" }).name).toBe("My helper");
  expect(botIdentity({ ...settings, botNameSource: "discord" }).name).toBe("Server helper");
  expect(botIdentity({ ...settings, botNameSource: "twitch" }).name).toBe("ChatBot");
  expect(botIdentity({ ...settings, botNameSource: "twitch", botLogin: null }).name).toBe("Community Bot");
  expect(botIdentity({ ...settings, botNameSource: "discord", discordBotDisplayName: null }).name).toBe("Community Bot");
});
