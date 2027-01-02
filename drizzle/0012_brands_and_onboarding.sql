CREATE TABLE "brand_content" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"brand_id" uuid NOT NULL,
	"idea_id" uuid,
	"draft_id" uuid,
	"series_id" uuid,
	"run_id" uuid,
	CONSTRAINT "brand_content_one_item" CHECK (num_nonnulls("brand_content"."idea_id", "brand_content"."draft_id", "brand_content"."series_id", "brand_content"."run_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"instagram_username" text,
	"niche" text DEFAULT '' NOT NULL,
	"target_audience" text DEFAULT '' NOT NULL,
	"languages" jsonb NOT NULL,
	"tone" text DEFAULT '' NOT NULL,
	"personality" text DEFAULT '' NOT NULL,
	"guidelines" text DEFAULT '' NOT NULL,
	"goals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brands_workspace_id_uq" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "workspace_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"user_type" text,
	"ui_language" text DEFAULT 'en' NOT NULL,
	"onboarding_step" integer DEFAULT 0 NOT NULL,
	"onboarding_completed_at" timestamp with time zone,
	"selected_brand_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_settings_valid" CHECK ("workspace_settings"."onboarding_step" >= 0 and "workspace_settings"."ui_language" in ('uz', 'ru', 'en') and ("workspace_settings"."user_type" is null or "workspace_settings"."user_type" in ('creator', 'smm', 'agency', 'business')))
);
--> statement-breakpoint
ALTER TABLE "brand_content" ADD CONSTRAINT "brand_content_brand_tenant_fk" FOREIGN KEY ("workspace_id","brand_id") REFERENCES "public"."brands"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_content" ADD CONSTRAINT "brand_content_idea_tenant_fk" FOREIGN KEY ("workspace_id","idea_id") REFERENCES "public"."content_ideas"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_content" ADD CONSTRAINT "brand_content_draft_tenant_fk" FOREIGN KEY ("workspace_id","draft_id") REFERENCES "public"."content_drafts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_content" ADD CONSTRAINT "brand_content_series_tenant_fk" FOREIGN KEY ("workspace_id","series_id") REFERENCES "public"."story_series"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_content" ADD CONSTRAINT "brand_content_run_tenant_fk" FOREIGN KEY ("workspace_id","run_id") REFERENCES "public"."generation_runs"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brands" ADD CONSTRAINT "brands_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD CONSTRAINT "workspace_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD CONSTRAINT "workspace_settings_brand_tenant_fk" FOREIGN KEY ("workspace_id","selected_brand_id") REFERENCES "public"."brands"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_content_brand_idx" ON "brand_content" USING btree ("workspace_id","brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_content_idea_uq" ON "brand_content" USING btree ("workspace_id","idea_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_content_draft_uq" ON "brand_content" USING btree ("workspace_id","draft_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_content_series_uq" ON "brand_content" USING btree ("workspace_id","series_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_content_run_uq" ON "brand_content" USING btree ("workspace_id","run_id");--> statement-breakpoint
-- Workspaces that exist before this migration belong to customers who already use the app: they never see the onboarding.
INSERT INTO "workspace_settings" ("workspace_id", "onboarding_completed_at") SELECT "id", now() FROM "workspaces" ON CONFLICT DO NOTHING;
