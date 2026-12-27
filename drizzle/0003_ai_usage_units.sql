CREATE TABLE "ai_usage_units" (
	"usage_id" uuid NOT NULL,
	"unit" text NOT NULL,
	"quantity" double precision NOT NULL,
	"unit_price_micros" double precision,
	CONSTRAINT "ai_usage_units_pk" PRIMARY KEY("usage_id","unit"),
	CONSTRAINT "ai_usage_units_nonnegative" CHECK ("ai_usage_units"."quantity" >= 0 and coalesce("ai_usage_units"."unit_price_micros", 0) >= 0)
);
