CREATE TABLE "autopilot_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"brand_id" uuid,
	"scheduled_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"title" text NOT NULL,
	"angle" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"problem" text,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"episode_id" uuid,
	"calendar_entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autopilot_items_status_valid" CHECK ("autopilot_items"."status" in ('planned', 'making', 'scheduled', 'failed', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE "autopilot_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"enabled_by" uuid,
	"enabled_at" timestamp with time zone,
	"account_id" uuid,
	"brand_id" uuid,
	"direction" text DEFAULT '' NOT NULL,
	"language" text DEFAULT 'uz' NOT NULL,
	"visual_style" text DEFAULT 'animated_3d' NOT NULL,
	"voice" text DEFAULT 'Sulafat' NOT NULL,
	"weekdays" jsonb DEFAULT '[1,3,5]'::jsonb NOT NULL,
	"post_time" text DEFAULT '18:00' NOT NULL,
	"next_plan_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_problem" text,
	"stats_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_posts" (
	"account_id" uuid NOT NULL,
	"media_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"permalink" text,
	"media_type" text NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"likes" integer,
	"comments" integer,
	"views" integer,
	"reach" integer,
	"saved" integer,
	"shares" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "instagram_posts_pk" PRIMARY KEY("account_id","media_id")
);
--> statement-breakpoint
ALTER TABLE "autopilot_items" ADD CONSTRAINT "autopilot_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_items" ADD CONSTRAINT "autopilot_items_episode_id_story_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."story_episodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_items" ADD CONSTRAINT "autopilot_items_calendar_entry_id_calendar_entries_id_fk" FOREIGN KEY ("calendar_entry_id") REFERENCES "public"."calendar_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_items" ADD CONSTRAINT "autopilot_items_brand_tenant_fk" FOREIGN KEY ("workspace_id","brand_id") REFERENCES "public"."brands"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_settings" ADD CONSTRAINT "autopilot_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_settings" ADD CONSTRAINT "autopilot_settings_enabled_by_users_id_fk" FOREIGN KEY ("enabled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_settings" ADD CONSTRAINT "autopilot_settings_account_id_social_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."social_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_settings" ADD CONSTRAINT "autopilot_settings_brand_tenant_fk" FOREIGN KEY ("workspace_id","brand_id") REFERENCES "public"."brands"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_posts" ADD CONSTRAINT "instagram_posts_account_id_social_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_posts" ADD CONSTRAINT "instagram_posts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autopilot_items_workspace_time_idx" ON "autopilot_items" USING btree ("workspace_id","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "autopilot_items_entry_uq" ON "autopilot_items" USING btree ("calendar_entry_id");--> statement-breakpoint
CREATE INDEX "autopilot_settings_enabled_idx" ON "autopilot_settings" USING btree ("workspace_id") WHERE "autopilot_settings"."enabled";--> statement-breakpoint
CREATE INDEX "instagram_posts_workspace_time_idx" ON "instagram_posts" USING btree ("workspace_id","posted_at");