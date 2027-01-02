-- The nightly verification of chat's hash chains (ADR-0020 D2, threat C-T5).
-- Adds one table of results and lets the read-only verification login read the chains.
-- Rollback: drop the policies named chat_chain_auditor_read, revoke the grants to pm_auditor and
-- drop chat_chain_check. Nothing else reads or writes the table, and no chat row is changed.
CREATE TABLE "chat_chain_check" (
	"tenant_id" uuid NOT NULL,
	"chain_id" uuid NOT NULL,
	"chain_kind" text NOT NULL,
	"checked_at" timestamp (3) with time zone NOT NULL,
	"entries" bigint NOT NULL,
	"fault" text,
	"fault_chain_no" bigint,
	"fault_message_id" uuid,
	CONSTRAINT "chat_chain_check_pk" PRIMARY KEY("tenant_id","chain_id"),
	CONSTRAINT "chat_chain_check_kind" CHECK ("chat_chain_check"."chain_kind" in ('conversation', 'thread_shared', 'thread_internal')),
	CONSTRAINT "chat_chain_check_fault" CHECK ("chat_chain_check"."fault" in ('gap', 'body', 'chain', 'head', 'order', 'state', 'message', 'key'))
);
--> statement-breakpoint
ALTER TABLE "chat_chain_check" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_chain_check" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "chat_chain_check" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("chain_kind", "checked_at", "entries", "fault", "fault_chain_no", "fault_message_id") ON "chat_chain_check" TO "pm_app";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "chain_id", "checked_at") ON "chat_chain_check" TO "pm_auditor";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "next_seq", "next_chain_no", "chain_head") ON "chat_conversation", "chat_thread_wsh", "chat_thread_prv" TO "pm_auditor";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "conversation_id", "id", "seq", "chain_no", "chain_mac", "body_mac", "sender_user_id", "created_at", "current_rev", "deleted_at", "state_mac", "mac_key_id", "edited_at", "deleted_by") ON "chat_message" TO "pm_auditor";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "conversation_id", "message_id", "rev_no", "body", "chain_no", "chain_mac", "body_mac", "created_at") ON "chat_message_revision" TO "pm_auditor";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "thread_id", "id", "seq", "chain_no", "chain_mac", "body_mac", "sender_user_id", "created_at", "mac_key_id") ON "chat_thread_message_wsh", "chat_thread_message_prv" TO "pm_auditor";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "thread_id", "message_id", "rev_no", "body", "chain_no", "chain_mac", "body_mac", "created_at") ON "chat_thread_message_revision_wsh", "chat_thread_message_revision_prv" TO "pm_auditor";
--> statement-breakpoint
ALTER TABLE "chat_conversation" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_message_revision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_message" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_conversation" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_conversation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_message_revision" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_message_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_message" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_message"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_thread_message_prv" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_thread_message_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_thread_message_wsh" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_thread_message_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_thread_message_revision_prv" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_thread_message_revision_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_thread_message_revision_wsh" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_thread_message_revision_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_thread_prv" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_thread_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_chain_auditor_read" ON "chat_thread_wsh" AS PERMISSIVE FOR SELECT TO "pm_auditor" USING ("chat_thread_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_chain_check" AS PERMISSIVE FOR ALL TO public USING ("chat_chain_check"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("chat_chain_check"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "chat_chain_check" ADD CONSTRAINT "chat_chain_check_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
