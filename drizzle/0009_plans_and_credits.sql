CREATE TABLE "billing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"reason" text NOT NULL,
	"request" jsonb NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_accounts" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"allowance" integer DEFAULT 0 NOT NULL,
	"allowance_total" integer DEFAULT 0 NOT NULL,
	"extra" integer DEFAULT 0 NOT NULL,
	"period_key" text DEFAULT '' NOT NULL,
	"period_start" timestamp with time zone,
	"subscription_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_accounts_nonnegative" CHECK ("credit_accounts"."allowance" >= 0 and "credit_accounts"."allowance_total" >= 0 and "credit_accounts"."extra" >= 0)
);
--> statement-breakpoint
CREATE TABLE "credit_charges" (
	"workspace_id" uuid NOT NULL,
	"reference" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"from_allowance" integer NOT NULL,
	"from_extra" integer NOT NULL,
	"period_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "credit_charges_pk" PRIMARY KEY("workspace_id","reference"),
	CONSTRAINT "credit_charges_valid" CHECK ("credit_charges"."status" in ('held', 'charged', 'refunded') and "credit_charges"."kind" in ('text', 'voice', 'video') and "credit_charges"."from_allowance" >= 0 and "credit_charges"."from_extra" >= 0)
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"entry_key" text NOT NULL,
	"allowance_change" integer NOT NULL,
	"extra_change" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "credit_ledger_changes" CHECK (("credit_ledger"."allowance_change" <> 0 or "credit_ledger"."extra_change" <> 0) and "credit_ledger"."balance_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"plan_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"months" integer NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"provider" text DEFAULT 'manual' NOT NULL,
	"provider_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_status_valid" CHECK ("subscriptions"."status" in ('active', 'past_due', 'canceled', 'expired')),
	CONSTRAINT "subscriptions_period_valid" CHECK ("subscriptions"."months" > 0 and "subscriptions"."ends_at" >= "subscriptions"."started_at")
);
--> statement-breakpoint
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_accounts" ADD CONSTRAINT "credit_accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_charges" ADD CONSTRAINT "credit_charges_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_events_workspace_key_uq" ON "billing_events" USING btree ("workspace_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "billing_events_workspace_created_idx" ON "billing_events" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_charges_period_idx" ON "credit_charges" USING btree ("workspace_id","period_key","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_workspace_key_uq" ON "credit_ledger" USING btree ("workspace_id","entry_key");--> statement-breakpoint
CREATE INDEX "credit_ledger_workspace_created_idx" ON "credit_ledger" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_open_workspace_uq" ON "subscriptions" USING btree ("workspace_id") WHERE "subscriptions"."status" <> 'expired';--> statement-breakpoint
CREATE INDEX "subscriptions_workspace_created_idx" ON "subscriptions" USING btree ("workspace_id","created_at");