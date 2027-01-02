CREATE TABLE "discord_announcement" (
	"guild_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"last_stream_id" text,
	CONSTRAINT "discord_announcement_guild_id_channel_id_pk" PRIMARY KEY("guild_id","channel_id"),
	CONSTRAINT "discord_announcement_channel_id" CHECK ("discord_announcement"."channel_id" ~ '^[0-9]{17,20}$')
);
--> statement-breakpoint
CREATE TABLE "discord_guild" (
	"guild_id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "discord_guild_id" CHECK ("discord_guild"."guild_id" ~ '^[0-9]{17,20}$'),
	CONSTRAINT "discord_guild_name" CHECK (char_length("discord_guild"."name") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "twitch_channel" (
	"broadcaster_id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"login" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"authorized_at" timestamp with time zone,
	"authorization_version" uuid DEFAULT gen_random_uuid() NOT NULL,
	CONSTRAINT "twitch_channel_id" CHECK ("twitch_channel"."broadcaster_id" ~ '^[0-9]{1,20}$'),
	CONSTRAINT "twitch_channel_login" CHECK ("twitch_channel"."login" ~ '^[a-z0-9_]{1,25}$'),
	CONSTRAINT "twitch_channel_authorization" CHECK (NOT "twitch_channel"."enabled" OR "twitch_channel"."authorized_at" IS NOT NULL)
);
--> statement-breakpoint
DROP INDEX "twitch_chat_name";--> statement-breakpoint
ALTER TABLE "twitch_chat" ADD COLUMN "channel_id" text;--> statement-breakpoint
ALTER TABLE "discord_announcement" ADD CONSTRAINT "discord_announcement_guild_id_discord_guild_guild_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."discord_guild"("guild_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "twitch_chat" ADD CONSTRAINT "twitch_chat_channel_id_twitch_channel_broadcaster_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."twitch_channel"("broadcaster_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "twitch_chat_name" ON "twitch_chat" USING btree (coalesce("channel_id", ''),"kind",lower("name"));