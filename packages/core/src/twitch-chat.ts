import { z } from "zod";
import { COMMAND_NAME, COMMANDS } from "./commands";

const fields = {
  message: z.string().trim().min(1, "Enter a chat message.").max(500, "Use 500 characters or fewer.")
    .regex(/^[^\x00-\x1f\x7f]+$/, "Keep the message on one line."),
  enabled: z.boolean(),
};

export const twitchChatInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("command"),
    name: z.string().trim().toLowerCase()
      .regex(COMMAND_NAME, "Use 1–32 letters, numbers, underscores or hyphens. Start with a letter or number.")
      .refine((name) => !COMMANDS.some((command) => command === name), "Choose a name that isn’t a built-in command."),
    intervalMinutes: z.null(),
    ...fields,
  }),
  z.strictObject({
    kind: z.literal("timer"),
    name: z.string().trim().min(1, "Name this timer.").max(60).regex(/^[^\x00-\x1f\x7f]+$/, "Keep the name on one line."),
    intervalMinutes: z.number().int().min(1).max(1440),
    ...fields,
  }),
]);
export type TwitchChatInput = z.infer<typeof twitchChatInput>;

export const chatItemKey = z.strictObject({ id: z.uuid(), version: z.int().positive() });
