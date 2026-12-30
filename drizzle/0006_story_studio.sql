CREATE TABLE "story_episodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"scenes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"hashtags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_episodes_number_positive" CHECK ("story_episodes"."number" > 0)
);
--> statement-breakpoint
CREATE TABLE "story_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"logline" text DEFAULT '' NOT NULL,
	"source_type" text NOT NULL,
	"source_text" text NOT NULL,
	"language" text NOT NULL,
	"visual_style" text NOT NULL,
	"characters" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "story_series_workspace_id_uq" ON "story_series" USING btree ("workspace_id","id");--> statement-breakpoint
ALTER TABLE "story_episodes" ADD CONSTRAINT "story_episodes_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_episodes" ADD CONSTRAINT "story_episodes_series_tenant_fk" FOREIGN KEY ("workspace_id","series_id") REFERENCES "public"."story_series"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_series" ADD CONSTRAINT "story_series_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "story_episodes_series_number_uq" ON "story_episodes" USING btree ("workspace_id","series_id","number");--> statement-breakpoint
CREATE INDEX "story_series_workspace_created_idx" ON "story_series" USING btree ("workspace_id","created_at");