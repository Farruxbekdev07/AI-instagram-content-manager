CREATE TABLE "payment_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"plan_id" text,
	"months" integer,
	"credits" integer,
	"amount_uzs" integer NOT NULL,
	"provider" text NOT NULL,
	"provider_reference" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"fulfilled_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	CONSTRAINT "payment_orders_status_valid" CHECK ("payment_orders"."status" in ('pending', 'paid', 'refunded') and "payment_orders"."amount_uzs" > 0 and ("payment_orders"."status" = 'pending' or ("payment_orders"."paid_at" is not null and "payment_orders"."provider_reference" is not null))),
	CONSTRAINT "payment_orders_item_valid" CHECK (("payment_orders"."kind" = 'plan' and "payment_orders"."plan_id" is not null and coalesce("payment_orders"."months", 0) > 0) or ("payment_orders"."kind" = 'credits' and coalesce("payment_orders"."credits", 0) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_orders_workspace_key_uq" ON "payment_orders" USING btree ("workspace_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_orders_provider_reference_uq" ON "payment_orders" USING btree ("provider","provider_reference");--> statement-breakpoint
CREATE INDEX "payment_orders_workspace_created_idx" ON "payment_orders" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "payment_orders_paid_idx" ON "payment_orders" USING btree ("paid_at") WHERE "payment_orders"."status" <> 'pending';