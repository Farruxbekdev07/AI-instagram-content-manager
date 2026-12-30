CREATE TABLE "reel_renders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"input" jsonb NOT NULL,
	"error_category" text,
	"trigger_run_id" text,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reel_renders_status_valid" CHECK ("reel_renders"."status" in ('queued', 'running', 'succeeded', 'failed', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE "story_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"episode_id" uuid,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_media_size_positive" CHECK ("story_media"."size_bytes" > 0),
	CONSTRAINT "story_media_status_valid" CHECK ("story_media"."status" in ('pending', 'uploaded', 'removing'))
);
--> statement-breakpoint
ALTER TABLE "reel_renders" ADD CONSTRAINT "reel_renders_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reel_renders" ADD CONSTRAINT "reel_renders_episode_id_story_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."story_episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_media" ADD CONSTRAINT "story_media_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_media" ADD CONSTRAINT "story_media_episode_id_story_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."story_episodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reel_renders_active_workspace_uq" ON "reel_renders" USING btree ("workspace_id") WHERE "reel_renders"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "reel_renders_workspace_created_idx" ON "reel_renders" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "reel_renders_episode_created_idx" ON "reel_renders" USING btree ("episode_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "story_media_storage_key_uq" ON "story_media" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "story_media_workspace_idx" ON "story_media" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "story_media_episode_idx" ON "story_media" USING btree ("episode_id");