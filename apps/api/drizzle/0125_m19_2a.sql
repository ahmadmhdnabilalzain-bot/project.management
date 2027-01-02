-- M19-2a: each person's conversations with the assistant, and the purge that applies the
-- retention (design docs/design/project-assistant.md sections 2.3 and 2.4). Additive: two new
-- tables, one column and one definer function. Needs M19-1a and the NOLOGIN role
-- pm_assistant_purge. Rollback: revert the code and leave them, or drop the function, the two
-- tables and the column; they hold conversations and usage counts only.
ALTER TABLE "ai_budget_reservations" ADD COLUMN "asked_by" uuid;
--> statement-breakpoint
CREATE TABLE "assistant_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"owner_participant_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_turn_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "assistant_conversations_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "assistant_conversations_title_length" CHECK (char_length("assistant_conversations"."title") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "assistant_conversations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "assistant_turns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"owner_participant_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"request_key" text NOT NULL,
	"question" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"unavailable_reason" text,
	"answer" jsonb,
	"tool_calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"feedback" text,
	"feedback_reason" text,
	CONSTRAINT "assistant_turns_seq_uq" UNIQUE("tenant_id","conversation_id","seq"),
	CONSTRAINT "assistant_turns_status_valid" CHECK ("assistant_turns"."status" in ('running', 'done', 'unavailable', 'refused')),
	CONSTRAINT "assistant_turns_question_length" CHECK (char_length("assistant_turns"."question") between 1 and 2000),
	CONSTRAINT "assistant_turns_answer_when_done" CHECK (("assistant_turns"."status" = 'done') = ("assistant_turns"."answer" is not null))
);
--> statement-breakpoint
ALTER TABLE "assistant_turns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_conversation_fk" FOREIGN KEY ("tenant_id","project_id","conversation_id") REFERENCES "public"."assistant_conversations"("tenant_id","project_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "ai_budget_reservations_asked_idx" ON "ai_budget_reservations" USING btree ("tenant_id","asked_by","reserved_at");
--> statement-breakpoint
CREATE INDEX "assistant_conversations_owner_idx" ON "assistant_conversations" USING btree ("tenant_id","project_id","owner_user_id","last_turn_at");
--> statement-breakpoint
CREATE INDEX "assistant_conversations_age_idx" ON "assistant_conversations" USING btree ("tenant_id","last_turn_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_turns_request_uq" ON "assistant_turns" USING btree ("tenant_id","owner_user_id","request_key") WHERE "assistant_turns"."status" <> 'refused';
--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_turns_one_running_uq" ON "assistant_turns" USING btree ("tenant_id","project_id","owner_participant_id","owner_user_id") WHERE "assistant_turns"."status" = 'running';
--> statement-breakpoint
CREATE INDEX "assistant_turns_rate_idx" ON "assistant_turns" USING btree ("tenant_id","owner_user_id","created_at");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "assistant_conversations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("assistant_conversations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "assistant_conversations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("assistant_conversations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "assistant_conversations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "assistant_conversations" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("assistant_conversations"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("assistant_conversations"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "assistant_owner_participant" ON "assistant_conversations" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("assistant_conversations"."owner_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid) WITH CHECK ("assistant_conversations"."owner_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "assistant_owner_person" ON "assistant_conversations" AS RESTRICTIVE FOR ALL TO "pm_app" USING ('user:' || "assistant_conversations"."owner_user_id" = any(string_to_array(nullif(current_setting('app.principal_keys', true), ''), ','))) WITH CHECK ('user:' || "assistant_conversations"."owner_user_id" = any(string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',')));
--> statement-breakpoint
CREATE POLICY "purge_read" ON "assistant_conversations" AS PERMISSIVE FOR SELECT TO "pm_assistant_purge" USING ("assistant_conversations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "purge_delete" ON "assistant_conversations" AS PERMISSIVE FOR DELETE TO "pm_assistant_purge" USING ("assistant_conversations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "assistant_turns" AS PERMISSIVE FOR ALL TO "pm_app" USING ("assistant_turns"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "assistant_turns"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("assistant_turns"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "assistant_turns"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "assistant_turns" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("assistant_turns"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("assistant_turns"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "assistant_owner_participant" ON "assistant_turns" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("assistant_turns"."owner_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid) WITH CHECK ("assistant_turns"."owner_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "assistant_owner_person" ON "assistant_turns" AS RESTRICTIVE FOR ALL TO "pm_app" USING ('user:' || "assistant_turns"."owner_user_id" = any(string_to_array(nullif(current_setting('app.principal_keys', true), ''), ','))) WITH CHECK ('user:' || "assistant_turns"."owner_user_id" = any(string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',')));
--> statement-breakpoint
ALTER TABLE "assistant_conversations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assistant_turns" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "assistant_conversations" TO pm_app;
--> statement-breakpoint
-- A turn goes only with its conversation, through the foreign key.
GRANT SELECT, INSERT, UPDATE ON TABLE "assistant_turns" TO pm_app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_assistant_purge";
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE "assistant_conversations" TO "pm_assistant_purge";
--> statement-breakpoint
GRANT SELECT ON TABLE "ai_feature_settings" TO "pm_assistant_purge";
--> statement-breakpoint
-- The tenant comes from the transaction and the retention from the tenant's own setting, so a
-- caller chooses neither. A retention of 0 removes every conversation of the tenant.
CREATE FUNCTION public.assistant_purge_expired(p_batch integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_days integer;
  v_purged integer;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'tenant context is required to purge conversations'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  SELECT retention_days INTO v_days FROM public.ai_feature_settings
   WHERE tenant_id = v_tenant AND feature = 'assistant';
  IF v_days IS NULL THEN
    RETURN 0;
  END IF;
  DELETE FROM public.assistant_conversations
   WHERE tenant_id = v_tenant
     AND id IN (
       SELECT id FROM public.assistant_conversations
        WHERE tenant_id = v_tenant AND last_turn_at <= now() - make_interval(days => v_days)
        ORDER BY last_turn_at
        LIMIT greatest(p_batch, 0));
  GET DIAGNOSTICS v_purged = ROW_COUNT;
  RETURN v_purged;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assistant_purge_expired(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.assistant_purge_expired(integer) TO "pm_app";
--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_assistant_purge";
--> statement-breakpoint
ALTER FUNCTION public.assistant_purge_expired(integer) OWNER TO "pm_assistant_purge";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_assistant_purge";
