import { expect, test } from "bun:test";
import { commandList, commandName, executeCommand } from "./commands";
import { twitchChatInput } from "./twitch-chat";

const command = { kind: "command", name: "Schedule", message: "  Every Tuesday  ", enabled: true, intervalMinutes: null };

test("command names match a complete keyword after the configured prefix", () => {
  expect(twitchChatInput.parse(command)).toEqual({ ...command, name: "schedule", message: "Every Tuesday" });
  expect(commandName("??SCHEDULE extra", "??")).toBe("schedule");
  expect(commandName("hi !schedule", "!")).toBeNull();
  expect(commandName("!schedule!", "!")).toBeNull();
  for (const name of ["UPTIME", "commands", "two words", "!prefix", "a".repeat(33), "-name"])
    expect(twitchChatInput.safeParse({ ...command, name }).success).toBe(false);
});

test("plain chat messages and timer intervals are validated before saving", () => {
  const timer = { ...command, kind: "timer", name: "Live reminder", intervalMinutes: 15 };
  expect(twitchChatInput.parse(timer).intervalMinutes).toBe(15);
  for (const intervalMinutes of [null, 0, -1, 1.5, 1441])
    expect(twitchChatInput.safeParse({ ...timer, intervalMinutes }).success).toBe(false);
  for (const message of [" ", "hello\nworld", "a".repeat(501), "t\0"])
    expect(twitchChatInput.safeParse({ ...command, message }).success).toBe(false);
  expect(twitchChatInput.safeParse({ ...command, intervalMinutes: 1 }).success).toBe(false);
  expect(twitchChatInput.safeParse({ ...command, script: "ignored" }).success).toBe(false);
});

test("active custom names can stand alone and long chat lists end between commands", async () => {
  expect(commandList("?", ["schedule"], false)).toEqual([{ command: "?schedule", description: "Custom Twitch command." }]);
  const reply = await executeCommand("commands", {
    platform: "twitch", subject: { owner: false, grants: [] }, prefix: "?", botUptime: 1, hostUptime: 1,
    streamStartedAt: async () => null, customCommands: Array.from({ length: 120 }, (_, index) => "custom-" + index),
  });
  expect(reply).toContain("?commands, ?custom-0");
  expect(reply).toMatch(/\?custom-\d+…$/);
  expect(reply!.length).toBeLessThanOrEqual(500);
});
