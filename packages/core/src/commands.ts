import { canAccess, type Capability, type Platform, type Subject } from "./permissions";

export const COMMAND_DEFINITIONS = [
  { name: "uptime", description: "How long the bot has been running.", capability: "command:public" },
  { name: "botuptime", description: "An alias for bot uptime.", capability: "command:public" },
  { name: "serveruptime", description: "OS-reported host uptime; containers may share their host's clock.", capability: "command:public" },
  { name: "streamuptime", description: "How long the current stream has been live.", capability: "command:public" },
  { name: "commands", description: "Show the available commands.", capability: "command:public" },
] as const satisfies readonly { name: string; description: string; capability: Capability }[];
export const COMMANDS = COMMAND_DEFINITIONS.map((command) => command.name);
export const COMMAND_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export type Command = (typeof COMMAND_DEFINITIONS)[number]["name"];
export function commandList(prefix: string, customNames: string[] = [], includeBuiltIns = true) {
  return [
    ...(includeBuiltIns ? COMMAND_DEFINITIONS.map(({ name, description }) => ({ command: prefix + name, description })) : []),
    ...customNames.map((name) => ({ command: prefix + name, description: "Custom Twitch command." })),
  ];
}
export function commandName(message: string, prefix: string) {
  if (!prefix || !message.startsWith(prefix)) return null;
  const name = message.slice(prefix.length).trim().split(/\s+/, 1)[0]?.toLowerCase();
  return name && COMMAND_NAME.test(name) ? name : null;
}
export function parseCommand(message: string, prefix: string): Command | null {
  const name = commandName(message, prefix);
  return COMMANDS.find((command) => command === name) ?? null;
}
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return [Math.floor(total / 86400) && `${Math.floor(total / 86400)}d`, Math.floor(total % 86400 / 3600) && `${Math.floor(total % 86400 / 3600)}h`, Math.floor(total % 3600 / 60) && `${Math.floor(total % 3600 / 60)}m`, `${total % 60}s`].filter(Boolean).join(" ");
}
export interface CommandContext {
  platform: Platform;
  subject: Subject;
  prefix: string;
  customCommands?: string[];
  botUptime: number;
  hostUptime: number;
  streamStartedAt: () => Promise<Date | null>;
}
export async function executeCommand(command: Command, ctx: CommandContext): Promise<string | null> {
  const definition = COMMAND_DEFINITIONS.find((entry) => entry.name === command);
  if (!definition || !canAccess(ctx.subject, definition.capability, ctx.platform)) return null;
  switch (command) {
    case "uptime": case "botuptime": return `Bot uptime: ${formatDuration(ctx.botUptime)}.`;
    case "serveruptime": return `OS-reported host uptime: ${formatDuration(ctx.hostUptime)} (containers may report their host).`;
    case "streamuptime": {
      const startedAt = await ctx.streamStartedAt();
      return startedAt ? `Stream uptime: ${formatDuration((Date.now() - startedAt.getTime()) / 1000)}.` : "The channel is offline.";
    }
    case "commands": {
      let reply = `Commands: ${COMMANDS.map((name) => ctx.prefix + name).join(", ")}`;
      for (const name of ctx.customCommands ?? []) {
        const next = `, ${ctx.prefix}${name}`;
        if (reply.length + next.length > 499) return reply + "…";
        reply += next;
      }
      return reply + ".";
    }
  }
}
