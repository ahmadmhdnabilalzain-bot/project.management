CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"prev_hash" char(64) NOT NULL,
	"hash" char(64) NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"acting_for_id" uuid,
	"action" text NOT NULL,
	"record_type" text,
	"record_id" uuid,
	"ip" text,
	"device_id" text,
	"app_version" text,
	"before_hash" char(64),
	"after_hash" char(64),
	CONSTRAINT "audit_event_seq_positive" CHECK ("audit_event"."seq" >= 1),
	CONSTRAINT "audit_event_hash_format" CHECK ("audit_event"."hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "audit_event_prev_hash_format" CHECK ("audit_event"."prev_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "audit_event_genesis_prev_hash" CHECK ("audit_event"."seq" > 1 or "audit_event"."prev_hash" = '0000000000000000000000000000000000000000000000000000000000000000'),
	CONSTRAINT "audit_event_state_hash_format" CHECK (("audit_event"."before_hash" is null or "audit_event"."before_hash" ~ '^[0-9a-f]{64}$') and ("audit_event"."after_hash" is null or "audit_event"."after_hash" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "audit_event_actor_type" CHECK ("audit_event"."actor_type" in ('user', 'system', 'api_key')),
	CONSTRAINT "audit_event_actor_consistent" CHECK (("audit_event"."actor_type" = 'system') = ("audit_event"."actor_id" is null)),
	CONSTRAINT "audit_event_record_consistent" CHECK (("audit_event"."record_type" is null) = ("audit_event"."record_id" is null)),
	CONSTRAINT "audit_event_action_format" CHECK ("audit_event"."action" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$' and length("audit_event"."action") <= 100),
	CONSTRAINT "audit_event_record_type_format" CHECK ("audit_event"."record_type" is null or "audit_event"."record_type" ~ '^[a-z][a-z0-9_]*$'),
	CONSTRAINT "audit_event_ip_format" CHECK ("audit_event"."ip" is null or ("audit_event"."ip" ~ '^[0-9a-fA-F:.]+$' and length("audit_event"."ip") <= 45)),
	CONSTRAINT "audit_event_device_id_format" CHECK ("audit_event"."device_id" is null or "audit_event"."device_id" ~ '^[A-Za-z0-9._:-]{1,128}$'),
	CONSTRAINT "audit_event_app_version_format" CHECK ("audit_event"."app_version" is null or "audit_event"."app_version" ~ '^[A-Za-z0-9._+-]{1,64}$')
);
--> statement-breakpoint
ALTER TABLE "audit_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_event_tenant_seq_uq" ON "audit_event" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE INDEX "audit_event_tenant_record_idx" ON "audit_event" USING btree ("tenant_id","record_type","record_id");--> statement-breakpoint
CREATE INDEX "audit_event_tenant_occurred_idx" ON "audit_event" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "audit_event" AS PERMISSIVE FOR SELECT TO public USING ("audit_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "audit_event" AS PERMISSIVE FOR INSERT TO public WITH CHECK ("audit_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "audit_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Append-only (spec 01 R-11, threat model T-28): the runtime role may read and insert,
-- never update, delete or truncate. REVOKE is explicit so the intent survives any
-- future default-privilege change; PUBLIC gets nothing.
REVOKE ALL ON "audit_event" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON "audit_event" TO "pm_app";--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_event" FROM "pm_app";--> statement-breakpoint
-- Defence in depth (T-28 mitigation 1): triggers refuse UPDATE, DELETE and TRUNCATE for
-- EVERY role, including the table owner (pm_migrator) and superusers. ENABLE ALWAYS keeps
-- them firing even under `session_replication_role = replica`. The only way past them is
-- ALTER TABLE ... DISABLE TRIGGER, which needs ownership and leaves a DDL trail. The
-- retention purge (tenant life + 10 years) is therefore a controlled migration that
-- disables these triggers inside one deployment transaction and enables them again
-- (ENABLE ALWAYS) before it commits.
CREATE FUNCTION "audit_event_forbid_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'audit_event is append-only: % is not allowed', TG_OP
		USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "audit_event_forbid_change"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "audit_event_no_update_delete" BEFORE UPDATE OR DELETE ON "audit_event"
	FOR EACH ROW EXECUTE FUNCTION "audit_event_forbid_change"();--> statement-breakpoint
CREATE TRIGGER "audit_event_no_truncate" BEFORE TRUNCATE ON "audit_event"
	FOR EACH STATEMENT EXECUTE FUNCTION "audit_event_forbid_change"();--> statement-breakpoint
ALTER TABLE "audit_event" ENABLE ALWAYS TRIGGER "audit_event_no_update_delete";--> statement-breakpoint
ALTER TABLE "audit_event" ENABLE ALWAYS TRIGGER "audit_event_no_truncate";
--
-- Rollback/restore: this migration only adds `audit_event` and its trigger function. To roll
-- back before any event exists, DROP TABLE "audit_event" then DROP FUNCTION "audit_event_forbid_change". Once events exist, restore from backup and
-- compare the chain head with the latest anchor; never drop evidence.
