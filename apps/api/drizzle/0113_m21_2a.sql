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
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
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
--> statement-breakpoint
-- A channel with the client that no consultant is in any more: a company of neither side reads
-- it, and writes again once the client side has written or a consultant is there (ADR-0005
-- Amendment 10). A consultant is there only while able to act: a live member and seat of a company
-- that is active and has logins. Also stamps the text with the database's own clock.
CREATE FUNCTION "chat_channel_writing_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  consultant_there boolean;
  consultant_gone_at timestamptz;
BEGIN
  NEW.recorded_at := now();
  IF NEW.body IS NULL OR public.chat_caller_side() IN ('client', 'consultant') THEN
    RETURN NEW;
  END IF;
  -- Shared with the other senders, and held apart from any change of the membership.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(NEW.conversation_id::text, 0));
  -- One row for each consultant the channel ever had: there now, or gone since when.
  WITH consultants AS (
    SELECT m.left_at IS NULL AND p.status = 'active' AND p.access_mode = 'user'
             AND p.deleted_at IS NULL AND seat.live IS TRUE AS there,
           coalesce(m.left_at, p.deleted_at, seat.removed_at, p.updated_at) AS gone_at
      FROM public.chat_member m
      JOIN public.chat_conversation c
        ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id AND c.kind = 'channel'
      JOIN public.participants p
        ON p.tenant_id = m.tenant_id AND p.project_id = m.project_id AND p.id = m.participant_id
     CROSS JOIN LATERAL (
       SELECT bool_or(s.deleted_at IS NULL) AS live,
              CASE WHEN bool_or(s.deleted_at IS NULL) IS NOT TRUE THEN max(s.deleted_at) END
                AS removed_at
         FROM public.project_members s
        WHERE s.tenant_id = m.tenant_id AND s.project_id = m.project_id
          AND s.user_id = m.user_id AND s.participant_id = m.participant_id) AS seat
     WHERE m.tenant_id = NEW.tenant_id AND m.project_id = NEW.project_id
       AND m.conversation_id = NEW.conversation_id
       AND public.chat_side_of(p.party_type) = 'consultant'
  )
  SELECT bool_or(there), max(gone_at) FILTER (WHERE NOT there)
    INTO consultant_there, consultant_gone_at
    FROM consultants;
  -- NULL: the channel never had a consultant.
  IF consultant_there IS NOT FALSE OR NOT EXISTS (
    SELECT 1 FROM public.chat_member m
      JOIN public.participants p
        ON p.tenant_id = m.tenant_id AND p.project_id = m.project_id AND p.id = m.participant_id
     WHERE m.tenant_id = NEW.tenant_id AND m.project_id = NEW.project_id
       AND m.conversation_id = NEW.conversation_id AND m.left_at IS NULL
       AND public.chat_side_of(p.party_type) = 'client'
  ) OR EXISTS (
    SELECT 1 FROM public.chat_message_revision r
      JOIN public.chat_message w
        ON w.tenant_id = r.tenant_id AND w.id = r.message_id
      JOIN public.participants p
        ON p.tenant_id = w.tenant_id AND p.project_id = w.project_id
       AND p.id = w.sender_participant_id
     WHERE r.tenant_id = NEW.tenant_id AND r.project_id = NEW.project_id
       AND r.conversation_id = NEW.conversation_id AND r.rev_no = 0
       AND r.recorded_at > consultant_gone_at AND public.chat_side_of(p.party_type) = 'client'
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'No consultant is in this channel'
    USING ERRCODE = '42501', CONSTRAINT = 'chat_channel_no_consultant';
END
$$;
--> statement-breakpoint
GRANT SELECT ("updated_at") ON "participants" TO "pm_chat";
--> statement-breakpoint
CREATE TRIGGER "chat_channel_writing_guard_insert" BEFORE INSERT ON "chat_message_revision"
  FOR EACH ROW EXECUTE FUNCTION "chat_channel_writing_guard"();
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "conversation_id", "message_id", "rev_no", "recorded_at")
  ON "chat_message_revision" TO "pm_chat";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "sender_participant_id") ON "chat_message" TO "pm_chat";
--> statement-breakpoint
CREATE POLICY "chat_message_pm_chat_read" ON "chat_message" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("chat_message"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_message"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_message_revision_pm_chat_read" ON "chat_message_revision" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("chat_message_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_message_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_channel_writing_guard"() OWNER TO "pm_chat";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_channel_writing_guard"() FROM PUBLIC;
--> statement-breakpoint
-- An administrator other than this one who can act: a live member and seat of a company that is
-- active and has logins. Runs as the caller.
CREATE FUNCTION "chat_other_admin_can_act"(p_conversation_id uuid, p_user_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_member m
      JOIN public.participants p
        ON p.tenant_id = m.tenant_id AND p.project_id = m.project_id AND p.id = m.participant_id
       AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
      JOIN public.project_members s
        ON s.tenant_id = m.tenant_id AND s.project_id = m.project_id AND s.user_id = m.user_id
       AND s.participant_id = m.participant_id AND s.deleted_at IS NULL
     WHERE m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND m.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND m.conversation_id = p_conversation_id AND m.user_id <> p_user_id
       AND m.role = 'admin' AND m.left_at IS NULL)
$$;
--> statement-breakpoint
-- M21-1a's guard, with the rule for the last administrator replaced.
CREATE OR REPLACE FUNCTION "chat_member_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  caller_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  own boolean := OLD.user_id = nullif(current_setting('app.user_id', true), '')::uuid;
  conversation_kind text;
  administers boolean;
BEGIN
  SELECT c.kind INTO conversation_kind FROM public.chat_conversation c
   WHERE c.tenant_id = OLD.tenant_id AND c.project_id = OLD.project_id AND c.id = OLD.conversation_id;
  IF NEW.left_at IS DISTINCT FROM OLD.left_at AND conversation_kind = 'dm' THEN
    RAISE EXCEPTION 'A direct message is not left'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_member_dm_pair';
  END IF;
  IF own AND NEW.left_at IS NOT DISTINCT FROM OLD.left_at AND NEW.role = OLD.role THEN
    RETURN NEW;
  END IF;
  -- The same lock as an admission: the rules below read the other members.
  IF conversation_kind = 'channel' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(OLD.conversation_id::text, 0));
  END IF;
  administers := conversation_kind = 'channel' AND public.chat_caller_side() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.chat_member m
     WHERE m.tenant_id = OLD.tenant_id AND m.project_id = OLD.project_id
       AND m.conversation_id = OLD.conversation_id AND m.user_id = caller_user
       AND m.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
       AND m.role = 'admin' AND m.left_at IS NULL);

  -- Only an administrator undoes a removal, and never for their own row. OLD is the row as it
  -- stands after any wait, so an update that began while still a member is refused here too.
  -- (A direct message is never left at all: the first rule above.)
  IF own AND OLD.left_at IS NOT NULL AND NEW.left_at IS NULL THEN
    RAISE EXCEPTION 'Only an administrator of the conversation does this'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_member_not_admin';
  END IF;

  IF NOT own THEN
    IF NEW.last_read_seq IS DISTINCT FROM OLD.last_read_seq
       OR NEW.receipts_visible IS DISTINCT FROM OLD.receipts_visible
       OR NEW.muted_until IS DISTINCT FROM OLD.muted_until
       OR administers IS NOT TRUE
    THEN
      RAISE EXCEPTION 'Only the member changes this'
        USING ERRCODE = '42501', CONSTRAINT = 'chat_member_not_yours';
    END IF;
    IF (NEW.left_at IS DISTINCT FROM OLD.left_at OR NEW.role <> OLD.role)
       AND OLD.participant_id <> nullif(current_setting('app.participant_id', true), '')::uuid
       AND public.chat_own_company_only(OLD.conversation_id)
    THEN
      RAISE EXCEPTION 'This person cannot be reached'
        USING ERRCODE = '42501', CONSTRAINT = 'chat_party_not_reachable';
    END IF;
  END IF;
  IF NEW.role <> OLD.role AND (administers IS NOT TRUE OR OLD.left_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Only an administrator of the conversation does this'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_member_not_admin';
  END IF;
  -- The channel keeps an administrator who can act. Its only remaining person may always leave.
  IF OLD.role = 'admin' AND OLD.left_at IS NULL
     AND (NEW.left_at IS NOT NULL OR NEW.role <> 'admin')
     AND NOT public.chat_other_admin_can_act(OLD.conversation_id, OLD.user_id)
     AND (NEW.left_at IS NULL OR EXISTS (
       SELECT 1 FROM public.chat_member m
        WHERE m.tenant_id = OLD.tenant_id AND m.project_id = OLD.project_id
          AND m.conversation_id = OLD.conversation_id AND m.user_id <> OLD.user_id
          AND m.left_at IS NULL))
  THEN
    RAISE EXCEPTION 'Name another administrator first'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_member_last_admin';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- A channel its last person has left is closed.
CREATE FUNCTION "chat_channel_close"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE public.chat_conversation c SET state = 'archived', updated_at = now()
   WHERE c.tenant_id = OLD.tenant_id AND c.project_id = OLD.project_id AND c.id = OLD.conversation_id
     AND c.kind = 'channel' AND NOT EXISTS (
       SELECT 1 FROM public.chat_member m
        WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.left_at IS NULL);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "chat_member_close" AFTER UPDATE OF "left_at" ON "chat_member"
  FOR EACH ROW WHEN (OLD.left_at IS NULL AND NEW.left_at IS NOT NULL)
  EXECUTE FUNCTION "chat_channel_close"();
--> statement-breakpoint
GRANT UPDATE ("state", "updated_at") ON "chat_conversation" TO "pm_chat";
--> statement-breakpoint
CREATE POLICY "chat_conversation_pm_chat_close" ON "chat_conversation" AS PERMISSIVE FOR UPDATE TO "pm_chat" USING ("chat_conversation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_conversation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_conversation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_conversation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_channel_close"() OWNER TO "pm_chat";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_channel_close"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_other_admin_can_act"(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_other_admin_can_act"(uuid, uuid) TO "pm_chat";

--> statement-breakpoint
-- A direct message belongs to two seats, a person in a company, not to two people: after a move
-- to another company a new one opens, and the old one stays with the old seat.
ALTER TABLE "chat_conversation" DROP CONSTRAINT "chat_conversation_dm_key_shape";
--> statement-breakpoint
ALTER TABLE "chat_conversation" DROP CONSTRAINT "chat_conversation_dm_has_creator";
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_dm_key_shape" CHECK ("chat_conversation"."dm_key" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[|][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and split_part("chat_conversation"."dm_key", '|', 1) < split_part("chat_conversation"."dm_key", '|', 2) and split_part(split_part("chat_conversation"."dm_key", '|', 1), ':', 1) <> split_part(split_part("chat_conversation"."dm_key", '|', 2), ':', 1));
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_dm_has_creator" CHECK ("chat_conversation"."created_by"::text || ':' || "chat_conversation"."created_by_participant_id"::text in (split_part("chat_conversation"."dm_key", '|', 1), split_part("chat_conversation"."dm_key", '|', 2)));
--> statement-breakpoint
-- M21-1a's guard of admissions, with the pair of a direct message read as two seats.
CREATE OR REPLACE FUNCTION "chat_member_reach"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  caller_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  caller_party uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  caller_side text;
  admitted_side text;
  pair text;
  conversation_kind text;
  caller_administers boolean;
  founding boolean;
BEGIN
  SELECT c.dm_key, c.kind,
         c.created_by = caller_user AND NEW.user_id = caller_user AND NOT EXISTS (
           SELECT 1 FROM public.chat_member m
            WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id)
    INTO pair, conversation_kind, founding
    FROM public.chat_conversation c
   WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id AND c.id = NEW.conversation_id;
  -- Before anything is said about the conversation: an outsider learns nothing of it, not even
  -- that it exists or who is in it.
  IF TG_OP = 'INSERT' AND founding IS NOT TRUE AND NOT public.chat_is_member(NEW.conversation_id)
  THEN
    RAISE EXCEPTION 'Only an administrator of the conversation does this'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_member_not_admin';
  END IF;
  -- One change of a channel's membership at a time: each rule below reads the others' rows.
  IF conversation_kind = 'channel' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.conversation_id::text, 0));
  END IF;

  caller_side := public.chat_caller_side();
  SELECT public.chat_side_of(p.party_type) INTO admitted_side
    FROM public.project_members s
    JOIN public.participants p
      ON p.tenant_id = s.tenant_id AND p.project_id = s.project_id AND p.id = s.participant_id
   WHERE s.tenant_id = NEW.tenant_id AND s.project_id = NEW.project_id
     AND s.user_id = NEW.user_id AND s.participant_id = NEW.participant_id
     AND s.deleted_at IS NULL
     AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL;

  IF caller_user IS NULL OR caller_side IS NULL OR admitted_side IS NULL
     OR (NEW.user_id = caller_user AND NEW.participant_id <> caller_party)
     OR (NEW.user_id <> caller_user AND admitted_side = 'client' AND caller_side = 'other')
     OR (NEW.participant_id <> caller_party AND public.chat_own_company_only(NEW.conversation_id))
  THEN
    RAISE EXCEPTION 'This person cannot be reached'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_party_not_reachable';
  END IF;

  -- Somebody who comes back is an ordinary member.
  IF TG_OP = 'UPDATE' THEN
    NEW.role := 'member';
  END IF;

  -- A new row: who may write it, and what it may already say. A returning row keeps its own.
  IF TG_OP = 'INSERT' THEN
    IF NEW.left_at IS NOT NULL OR NEW.last_read_seq <> 0 OR NOT NEW.receipts_visible
       OR NEW.muted_until IS NOT NULL
    THEN
      RAISE EXCEPTION 'A new member starts with nothing read, muted or left'
        USING ERRCODE = '23514', CONSTRAINT = 'chat_member_not_new';
    END IF;
    NEW.joined_at := now();
    caller_administers := EXISTS (
      SELECT 1 FROM public.chat_member m
       WHERE m.tenant_id = NEW.tenant_id AND m.project_id = NEW.project_id
         AND m.conversation_id = NEW.conversation_id AND m.user_id = caller_user
         AND m.participant_id = caller_party AND m.role = 'admin' AND m.left_at IS NULL);
    -- In a channel only its administrator adds; in a direct message the founder adds the other.
    -- Only a channel has administrators.
    IF (founding IS NOT TRUE AND conversation_kind IS DISTINCT FROM 'dm' AND NOT caller_administers)
       OR (NEW.role = 'admin'
           AND (conversation_kind IS DISTINCT FROM 'channel'
                OR (founding IS NOT TRUE AND NOT caller_administers)))
    THEN
      RAISE EXCEPTION 'Only an administrator of the conversation does this'
        USING ERRCODE = '42501', CONSTRAINT = 'chat_member_not_admin';
    END IF;
  END IF;

  IF pair IS NOT NULL AND NEW.user_id::text || ':' || NEW.participant_id::text
       NOT IN (split_part(pair, '|', 1), split_part(pair, '|', 2))
  THEN
    RAISE EXCEPTION 'A direct message holds its two people only'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_member_dm_pair';
  END IF;
  RETURN NEW;
END
$$;
