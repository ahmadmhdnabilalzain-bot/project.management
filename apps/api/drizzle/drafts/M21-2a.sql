-- M21-2a: messages, their sealed revisions, the tenant's message key and the send limits
-- (ADR-0020 D2, D10). Goes after M21-1a.
-- Rollback: drop chat_message_revision, chat_message, chat_rate_window, chat_mac_key, the two
-- chat_message_* functions and the five columns added to chat_conversation.
ALTER TABLE "chat_conversation" ADD COLUMN "next_seq" bigint DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD COLUMN "next_chain_no" bigint DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD COLUMN "next_change_no" bigint DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD COLUMN "chain_head" text;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD COLUMN "last_message_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "chat_mac_key" (
	"tenant_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"wrapping_key_id" text NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_mac_key_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "chat_mac_key_one_per_tenant" UNIQUE("tenant_id")
);
--> statement-breakpoint
ALTER TABLE "chat_mac_key" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "chat_rate_window" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bucket" text NOT NULL,
	"window_start" bigint NOT NULL,
	"hits" integer NOT NULL,
	CONSTRAINT "chat_rate_window_pk" PRIMARY KEY("tenant_id","project_id","bucket")
);
--> statement-breakpoint
ALTER TABLE "chat_rate_window" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "chat_message" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"chain_no" bigint NOT NULL,
	"chain_mac" text NOT NULL,
	"body_mac" text NOT NULL,
	"sender_user_id" uuid NOT NULL,
	"sender_participant_id" uuid NOT NULL,
	"client_msg_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"client_created_at" timestamp (3) with time zone,
	"current_rev" integer DEFAULT 0 NOT NULL,
	"edited_at" timestamp (3) with time zone,
	"deleted_at" timestamp (3) with time zone,
	"deleted_by" uuid,
	"change_no" bigint NOT NULL,
	"state_mac" text NOT NULL,
	"mac_key_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "chat_message_scope_uq" UNIQUE("tenant_id","project_id","conversation_id","id"),
	CONSTRAINT "chat_message_seq_uq" UNIQUE("tenant_id","conversation_id","seq")
);
--> statement-breakpoint
ALTER TABLE "chat_message" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "chat_message_revision" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"rev_no" integer NOT NULL,
	"body" text,
	"chain_no" bigint NOT NULL,
	"chain_mac" text NOT NULL,
	"body_mac" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "chat_message_revision_pk" PRIMARY KEY("tenant_id","message_id","rev_no"),
	CONSTRAINT "chat_message_revision_chain_uq" UNIQUE("tenant_id","conversation_id","chain_no")
);
--> statement-breakpoint
ALTER TABLE "chat_message_revision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_mac_key" ADD CONSTRAINT "chat_mac_key_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_message_revision" ADD CONSTRAINT "chat_message_revision_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_message_revision" ADD CONSTRAINT "chat_message_revision_message_fk" FOREIGN KEY ("tenant_id","project_id","conversation_id","message_id") REFERENCES "public"."chat_message"("tenant_id","project_id","conversation_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_conversation_fk" FOREIGN KEY ("tenant_id","project_id","conversation_id") REFERENCES "public"."chat_conversation"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_sender_fk" FOREIGN KEY ("tenant_id","sender_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_key_fk" FOREIGN KEY ("tenant_id","mac_key_id") REFERENCES "public"."chat_mac_key"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_rate_window" ADD CONSTRAINT "chat_rate_window_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "chat_message_change_idx" ON "chat_message" USING btree ("tenant_id","conversation_id","change_no");
--> statement-breakpoint
ALTER TABLE "chat_mac_key" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_rate_window" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_message" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_message_revision" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_mac_key" AS PERMISSIVE FOR ALL TO public USING ("chat_mac_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("chat_mac_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_message_revision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_message_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_message_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_message_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_message_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership" ON "chat_message_revision" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_is_member("chat_message_revision"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_insert" ON "chat_message_revision" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (chat_is_member("chat_message_revision"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_update" ON "chat_message_revision" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (chat_is_member("chat_message_revision"."conversation_id")) WITH CHECK (chat_is_member("chat_message_revision"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_delete" ON "chat_message_revision" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (chat_is_member("chat_message_revision"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_message" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_message"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_message"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_message"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_message"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership" ON "chat_message" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_is_member("chat_message"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_insert" ON "chat_message" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (chat_is_member("chat_message"."conversation_id") and "chat_message"."sender_user_id" = nullif(current_setting('app.user_id', true), '')::uuid and "chat_message"."sender_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership_update" ON "chat_message" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (chat_is_member("chat_message"."conversation_id")) WITH CHECK (chat_is_member("chat_message"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_delete" ON "chat_message" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (chat_is_member("chat_message"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_rate_window" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_rate_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_rate_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_rate_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_rate_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- Only its sender changes a message, and a removed one stays removed. The column grant below
-- keeps everything else of the row fixed.
CREATE FUNCTION "chat_message_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.sender_user_id IS DISTINCT FROM nullif(current_setting('app.user_id', true), '')::uuid THEN
    RAISE EXCEPTION 'Only the sender changes a message'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_message_not_yours';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'A removed message stays removed'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_message_removed';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "chat_message_guard_update" BEFORE UPDATE ON "chat_message"
  FOR EACH ROW EXECUTE FUNCTION "chat_message_guard"();
--> statement-breakpoint
-- Only the sender adds a text to a message.
CREATE FUNCTION "chat_message_revision_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_message m
     WHERE m.tenant_id = NEW.tenant_id AND m.conversation_id = NEW.conversation_id
       AND m.id = NEW.message_id
       AND m.sender_user_id = nullif(current_setting('app.user_id', true), '')::uuid
       AND m.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Only the sender changes a message'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_message_not_yours';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "chat_message_revision_guard_insert" BEFORE INSERT ON "chat_message_revision"
  FOR EACH ROW EXECUTE FUNCTION "chat_message_revision_guard"();
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_message_guard"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_message_revision_guard"() FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT ON "chat_mac_key", "chat_rate_window", "chat_message", "chat_message_revision" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("window_start", "hits") ON "chat_rate_window" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("current_rev", "edited_at", "deleted_at", "deleted_by", "change_no", "state_mac", "row_version")
  ON "chat_message" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("next_seq", "next_chain_no", "next_change_no", "chain_head", "last_message_at", "updated_at")
  ON "chat_conversation" TO "pm_app";
