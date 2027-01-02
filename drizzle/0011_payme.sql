CREATE TABLE "payme_transactions" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"amount_tiyin" bigint NOT NULL,
	"state" integer DEFAULT 1 NOT NULL,
	"reason" integer,
	"payme_time" bigint NOT NULL,
	"create_time" bigint NOT NULL,
	"perform_time" bigint DEFAULT 0 NOT NULL,
	"cancel_time" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "payme_transactions_valid" CHECK ("payme_transactions"."state" in (1, 2, -1, -2) and "payme_transactions"."amount_tiyin" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_orders" ADD COLUMN "checkout_url" text;--> statement-breakpoint
ALTER TABLE "payme_transactions" ADD CONSTRAINT "payme_transactions_order_id_payment_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."payment_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payme_transactions_open_order_uq" ON "payme_transactions" USING btree ("order_id") WHERE "payme_transactions"."state" > 0;--> statement-breakpoint
CREATE INDEX "payme_transactions_time_idx" ON "payme_transactions" USING btree ("payme_time");