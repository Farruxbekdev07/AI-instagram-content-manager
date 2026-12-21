CREATE TYPE "public"."draft_status" AS ENUM('draft', 'ready', 'archived');--> statement-breakpoint
CREATE TYPE "public"."draft_type" AS ENUM('caption', 'carousel', 'reel_script', 'story');--> statement-breakpoint
CREATE TYPE "public"."generation_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."idea_status" AS ENUM('proposed', 'saved', 'dismissed', 'converted');--> statement-breakpoint
CREATE TYPE "public"."workspace_role" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TABLE "content_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"creator_profile_id" uuid NOT NULL,
	"source_idea_id" uuid,
	"title" text NOT NULL,
	"draft_type" "draft_type" DEFAULT 'caption' NOT NULL,
	"body" jsonb DEFAULT '{"text":""}'::jsonb NOT NULL,
	"status" "draft_status" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"creator_profile_id" uuid,
	"generation_run_id" uuid,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"target_audience" text DEFAULT '' NOT NULL,
	"content_format" text DEFAULT 'post' NOT NULL,
	"hook" text DEFAULT '' NOT NULL,
	"status" "idea_status" DEFAULT 'proposed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"niche" text DEFAULT '' NOT NULL,
	"sub_niches" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target_audience" jsonb DEFAULT '{"description":"","painPoints":[]}'::jsonb NOT NULL,
	"goals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"language" text DEFAULT 'English' NOT NULL,
	"tone" text DEFAULT 'Friendly' NOT NULL,
	"preferred_formats" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"constraints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "draft_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"title" text NOT NULL,
	"draft_type" "draft_type" NOT NULL,
	"body" jsonb NOT NULL,
	"change_description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_revisions_number_positive" CHECK ("draft_revisions"."revision_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "generation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_type" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"output_schema_version" text NOT NULL,
	"status" "generation_status" DEFAULT 'queued' NOT NULL,
	"latency_ms" integer,
	"input_tokens" integer,
	"output_tokens" integer,
	"estimated_cost" text,
	"error_category" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_runs_latency_nonnegative" CHECK ("generation_runs"."latency_ms" is null or "generation_runs"."latency_ms" >= 0),
	CONSTRAINT "generation_runs_tokens_nonnegative" CHECK (("generation_runs"."input_tokens" is null or "generation_runs"."input_tokens" >= 0) and ("generation_runs"."output_tokens" is null or "generation_runs"."output_tokens" >= 0))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_subject" text NOT NULL,
	"email" text,
	"name" text,
	"avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "workspace_role" DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_members_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "content_drafts_workspace_id_uq" ON "content_drafts" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "content_ideas_workspace_id_uq" ON "content_ideas" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_profiles_workspace_uq" ON "creator_profiles" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_profiles_workspace_id_uq" ON "creator_profiles" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "draft_revisions_workspace_id_uq" ON "draft_revisions" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "draft_revisions_draft_number_uq" ON "draft_revisions" USING btree ("workspace_id","draft_id","revision_number");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_runs_workspace_id_uq" ON "generation_runs" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_auth_subject_uq" ON "users" USING btree ("auth_subject");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_slug_uq" ON "workspaces" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_id_id_uq" ON "workspaces" USING btree ("id");--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_profile_tenant_fk" FOREIGN KEY ("workspace_id","creator_profile_id") REFERENCES "public"."creator_profiles"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_source_idea_tenant_fk" FOREIGN KEY ("workspace_id","source_idea_id") REFERENCES "public"."content_ideas"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_profile_tenant_fk" FOREIGN KEY ("workspace_id","creator_profile_id") REFERENCES "public"."creator_profiles"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_generation_tenant_fk" FOREIGN KEY ("workspace_id","generation_run_id") REFERENCES "public"."generation_runs"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_profiles" ADD CONSTRAINT "creator_profiles_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_revisions" ADD CONSTRAINT "draft_revisions_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_revisions" ADD CONSTRAINT "draft_revisions_draft_tenant_fk" FOREIGN KEY ("workspace_id","draft_id") REFERENCES "public"."content_drafts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_drafts_workspace_created_idx" ON "content_drafts" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "content_drafts_workspace_status_idx" ON "content_drafts" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "content_ideas_workspace_created_idx" ON "content_ideas" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "content_ideas_workspace_status_idx" ON "content_ideas" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "draft_revisions_draft_created_idx" ON "draft_revisions" USING btree ("workspace_id","draft_id","created_at");--> statement-breakpoint
CREATE INDEX "generation_runs_workspace_created_idx" ON "generation_runs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");
