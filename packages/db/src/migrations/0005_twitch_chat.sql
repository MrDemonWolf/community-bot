CREATE TABLE "twitch_chat" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"message" text NOT NULL,
	"interval_minutes" integer,
	"enabled" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "twitch_chat_message" CHECK (char_length(btrim("twitch_chat"."message")) BETWEEN 1 AND 500 AND "twitch_chat"."message" !~ '[[:cntrl:]]'),
	CONSTRAINT "twitch_chat_kind" CHECK (("twitch_chat"."kind" = 'command' AND "twitch_chat"."name" ~ '^[a-z0-9][a-z0-9_-]{0,31}$' AND "twitch_chat"."interval_minutes" IS NULL)
    OR ("twitch_chat"."kind" = 'timer' AND char_length(btrim("twitch_chat"."name")) BETWEEN 1 AND 60 AND "twitch_chat"."name" !~ '[[:cntrl:]]'
      AND "twitch_chat"."interval_minutes" IS NOT NULL AND "twitch_chat"."interval_minutes" BETWEEN 1 AND 1440))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "twitch_chat_name" ON "twitch_chat" USING btree ("kind",lower("name"));