-- Event transport tables (ADR-0013 D1, D4): transactional outbox and consumer inbox.
-- Prerequisite: roles `pm_app` and `pm_relay` exist (infra/docker/postgres/init/01-roles.sql).
-- Neither has BYPASSRLS. `pm_app` may only INSERT into outbox_event (for the bound
-- tenant); `pm_relay` reads and leases every tenant's outbox rows through the
-- role-targeted policies below and holds no privilege on any other table.
-- Rollback/restore: drop `inbox_event` then `outbox_event` (no other table references
-- them), or restore the pre-migration backup. Unpublished outbox rows are undelivered
-- work: drain the relay before rolling back.

CREATE TABLE "inbox_event" (
	"consumer" text NOT NULL,
	"event_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"aggregate_version" bigint NOT NULL,
	"outcome" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_event_pk" PRIMARY KEY("consumer","event_id"),
	CONSTRAINT "inbox_event_outcome" CHECK ("inbox_event"."outcome" in ('applied', 'skipped_stale'))
);
--> statement-breakpoint
ALTER TABLE "inbox_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inbox_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "outbox_event" (
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "outbox_event_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid,
	"event_type" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"aggregate_version" bigint NOT NULL,
	"payload" jsonb NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"correlation_id" text NOT NULL,
	"causation_id" text,
	"traceparent" text,
	"tracestate" text,
	"rule_pack_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"claimed_by" text,
	"claim_expires_at" timestamp with time zone,
	"claim_count" integer DEFAULT 0 NOT NULL,
	"quarantined_at" timestamp with time zone,
	CONSTRAINT "outbox_event_seq_uq" UNIQUE("seq"),
	CONSTRAINT "outbox_event_one_per_change" UNIQUE("aggregate_type","aggregate_id","aggregate_version","event_type"),
	CONSTRAINT "outbox_event_type_format" CHECK ("outbox_event"."event_type" ~ '^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+[.]v[1-9][0-9]*$'),
	CONSTRAINT "outbox_event_aggregate_type_format" CHECK ("outbox_event"."aggregate_type" ~ '^[a-z][a-z0-9_]*$'),
	CONSTRAINT "outbox_event_version_positive" CHECK ("outbox_event"."aggregate_version" > 0),
	CONSTRAINT "outbox_event_payload_is_object" CHECK (jsonb_typeof("outbox_event"."payload") = 'object'),
	CONSTRAINT "outbox_event_payload_size" CHECK (pg_column_size("outbox_event"."payload") <= 65536),
	CONSTRAINT "outbox_event_actor_type" CHECK ("outbox_event"."actor_type" in ('user', 'organisation', 'device', 'system')),
	CONSTRAINT "outbox_event_correlation_len" CHECK (length("outbox_event"."correlation_id") between 1 and 128)
);
--> statement-breakpoint
ALTER TABLE "outbox_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outbox_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inbox_event" ADD CONSTRAINT "inbox_event_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_tenant_id_id_uq" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_tenant_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_event_tenant_id_idx" ON "inbox_event" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "inbox_event_processed_at_idx" ON "inbox_event" USING btree ("processed_at");--> statement-breakpoint
CREATE INDEX "outbox_event_unpublished_idx" ON "outbox_event" USING btree ("seq") WHERE "outbox_event"."published_at" is null and "outbox_event"."quarantined_at" is null;--> statement-breakpoint
CREATE INDEX "outbox_event_quarantined_idx" ON "outbox_event" USING btree ("quarantined_at") WHERE "outbox_event"."quarantined_at" is not null;--> statement-breakpoint
CREATE INDEX "outbox_event_published_at_idx" ON "outbox_event" USING btree ("published_at") WHERE "outbox_event"."published_at" is not null;--> statement-breakpoint
CREATE INDEX "outbox_event_tenant_id_idx" ON "outbox_event" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "outbox_event_project_id_idx" ON "outbox_event" USING btree ("project_id") WHERE "outbox_event"."project_id" is not null;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inbox_event" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inbox_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("inbox_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "outbox_event" AS PERMISSIVE FOR INSERT TO "pm_app" WITH CHECK ("outbox_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "relay_select" ON "outbox_event" AS PERMISSIVE FOR SELECT TO "pm_relay" USING (true);--> statement-breakpoint
CREATE POLICY "relay_update" ON "outbox_event" AS PERMISSIVE FOR UPDATE TO "pm_relay" USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON "outbox_event" FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON "inbox_event" FROM PUBLIC;--> statement-breakpoint
-- Producers insert and nothing else: no SELECT, UPDATE or DELETE, so a compromised
-- request handler cannot read or rewrite events. The producer generates the event id
-- itself, so no RETURNING (which would need SELECT) is used.
GRANT INSERT ON "outbox_event" TO "pm_app";--> statement-breakpoint
-- The relay reads rows, then updates only its lease and publication columns.
GRANT SELECT ON "outbox_event" TO "pm_relay";--> statement-breakpoint
GRANT UPDATE ("published_at", "claimed_by", "claim_expires_at", "claim_count", "quarantined_at") ON "outbox_event" TO "pm_relay";--> statement-breakpoint
-- Consumers write their inbox row and read it back through ON CONFLICT.
GRANT SELECT, INSERT ON "inbox_event" TO "pm_app";
