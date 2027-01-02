import { randomUUID } from "node:crypto";
import { canAccess, PLATFORMS, type Subject } from "@community-bot/core/permissions";
import { decrypt } from "@community-bot/db/crypto";
import { deletePermissionMapping, deletePlatformIdentity, getPermissionMappings, upsertPermissionMapping } from "@community-bot/db/features";
import { getSettings, updateSettings } from "@community-bot/db/settings";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { requireCapability, resolveAccess, validStaffMapping } from "../access";
import { ownerProcedure, protectedProcedure, router, sessionProcedure } from "../index";

const platform = z.enum(["twitch", "discord"]);
const role = z.enum(["admin", "moderator", "vip", "subscriber"]);
type Mapping = Awaited<ReturnType<typeof getPermissionMappings>>[number];

function canManageMapping(access: Subject, mapping: Pick<Mapping, "provider" | "sourceRoleId" | "role" | "scopes">) {
  return access.owner || (mapping.role === "moderator" && mapping.scopes.length === 1 &&
    mapping.scopes[0] === mapping.provider && canAccess(access, "moderators:manage", mapping.provider) &&
    validStaffMapping(mapping));
}

function mappingDenied() {
  return new TRPCError({ code: "FORBIDDEN", message: "Admins can only change Mod mappings for platforms they manage." });
}

export const accessRouter = router({
  me: sessionProcedure.query(({ ctx }) => resolveAccess(ctx.session.user)),
  disconnect: sessionProcedure.input(z.object({ provider: platform })).mutation(async ({ ctx, input }) => {
    await deletePlatformIdentity(ctx.session.user.id, input.provider);
    return resolveAccess(ctx.session.user);
  }),
  config: ownerProcedure.query(async () => {
    const [settings, mappings] = await Promise.all([getSettings(), getPermissionMappings()]);
    return { permissionSyncTwitch: settings.permissionSyncTwitch, permissionSyncDiscord: settings.permissionSyncDiscord,
      twitchLeadModeratorIds: settings.twitchLeadModeratorIds,
      twitchAppConfigured: Boolean(settings.twitchClientId && settings.twitchClientSecretEnc),
      discordOAuthConfigured: Boolean(settings.discordApplicationId && settings.discordClientSecretEnc && settings.discordGuildId), mappings };
  }),
  moderatorMappings: protectedProcedure.query(async ({ ctx }) => {
    if (!PLATFORMS.some((provider) => canAccess(ctx.access, "moderators:manage", provider))) throw mappingDenied();
    return (await getPermissionMappings()).filter((mapping) => mapping.role === "moderator" && canManageMapping(ctx.access, mapping));
  }),
  configure: ownerProcedure.input(z.object({ permissionSyncTwitch: z.boolean(), permissionSyncDiscord: z.boolean(),
    twitchLeadModeratorIds: z.array(z.string().trim().regex(/^\d{1,20}$/, "Enter Twitch user IDs with 1 to 20 digits.")).max(100) })).mutation(async ({ input }) => {
    await updateSettings(input);
    return { ok: true };
  }),
  saveMapping: protectedProcedure.input(z.object({ provider: platform, sourceRoleId: z.string().min(1).max(100), role,
    scopes: z.array(platform).min(1).max(2) }).superRefine((input, ctx) => {
      const valid = input.provider === "discord" ? /^\d{17,20}$/.test(input.sourceRoleId)
        : ["moderator", "lead_moderator", "vip", "subscriber"].includes(input.sourceRoleId);
      if (!valid) ctx.addIssue({ code: "custom", path: ["sourceRoleId"], message: "Choose a Discord role ID or supported Twitch role." });
      else if (!validStaffMapping(input)) ctx.addIssue({ code: "custom", path: ["sourceRoleId"], message: "Use a Twitch moderator or designated lead moderator role to grant staff access." });
    })).mutation(async ({ ctx, input }) => {
      const mapping = { id: randomUUID(), ...input, scopes: [...new Set(input.scopes)] };
      if (!canManageMapping(ctx.access, mapping)) throw mappingDenied();
      const saved = await upsertPermissionMapping(mapping, !ctx.access.owner);
      if (!saved) throw mappingDenied();
      return saved;
    }),
  deleteMapping: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    if (ctx.access.owner) {
      await deletePermissionMapping(input.id);
    } else {
      const mapping = (await getPermissionMappings()).find((row) => row.id === input.id);
      if (!mapping || !canManageMapping(ctx.access, mapping) || !await deletePermissionMapping(input.id, mapping.provider)) throw mappingDenied();
    }
    return { ok: true };
  }),
  discordRoles: protectedProcedure.query(async ({ ctx }) => {
    requireCapability(ctx.access, "moderators:manage", "discord");
    const settings = await getSettings();
    if (!settings.discordTokenEnc || !settings.discordGuildId) return [];
    const response = await fetch(`https://discord.com/api/v10/guilds/${settings.discordGuildId}/roles`, {
      headers: { Authorization: `Bot ${decrypt(settings.discordTokenEnc)}` }, signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "Could not read Discord roles. Check the bot connection." });
    return z.array(z.object({ id: z.string(), name: z.string(), position: z.number() })).parse(await response.json());
  }),
});
