CREATE TABLE "ai_usage" (
	"scope" text NOT NULL,
	"day" date NOT NULL,
	"tokens" bigint DEFAULT 0 NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_scope_day_pk" PRIMARY KEY("scope","day")
);
