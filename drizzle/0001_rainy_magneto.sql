CREATE TYPE "public"."video_asset_status" AS ENUM('pending', 'uploaded', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "video_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"original_file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"duration_seconds" integer,
	"width" integer,
	"height" integer,
	"status" "video_asset_status" DEFAULT 'pending' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"processing_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "video_assets_size_positive" CHECK ("video_assets"."size_bytes" > 0),
	CONSTRAINT "video_assets_metadata_nonnegative" CHECK (("video_assets"."duration_seconds" is null or "video_assets"."duration_seconds" >= 0) and ("video_assets"."width" is null or "video_assets"."width" > 0) and ("video_assets"."height" is null or "video_assets"."height" > 0))
);
--> statement-breakpoint
ALTER TABLE "content_drafts" ADD COLUMN "generation_run_id" uuid;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD COLUMN "angle" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD COLUMN "outline" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD COLUMN "call_to_action" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD COLUMN "rationale" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "video_assets_workspace_id_uq" ON "video_assets" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "video_assets_storage_key_uq" ON "video_assets" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "video_assets_workspace_created_idx" ON "video_assets" USING btree ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_generation_tenant_fk" FOREIGN KEY ("workspace_id","generation_run_id") REFERENCES "public"."generation_runs"("workspace_id","id") ON DELETE restrict ON UPDATE no action;