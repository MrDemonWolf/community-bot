ALTER TABLE "settings" ALTER COLUMN "bot_name" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "settings" ALTER COLUMN "bot_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "bot_name_source" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "twitch_bot_display_name" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "discord_bot_display_name" text;--> statement-breakpoint
-- Keep every saved name available. Only the original starter value opts into automatic naming.
UPDATE "settings" SET "bot_name_source" = 'custom' WHERE "bot_name" <> 'WolfAide';--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_bot_name_source" CHECK ("settings"."bot_name_source" IN ('auto', 'twitch', 'discord', 'custom') AND ("settings"."bot_name_source" <> 'custom' OR "settings"."bot_name" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_twitch_bot_display_name" CHECK ("settings"."twitch_bot_display_name" IS NULL OR ("settings"."bot_login" IS NOT NULL AND char_length(btrim("settings"."twitch_bot_display_name")) BETWEEN 1 AND 100));--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_discord_bot_display_name" CHECK ("settings"."discord_bot_display_name" IS NULL OR ("settings"."discord_application_id" IS NOT NULL AND "settings"."discord_token_enc" IS NOT NULL AND char_length(btrim("settings"."discord_bot_display_name")) BETWEEN 1 AND 100));
