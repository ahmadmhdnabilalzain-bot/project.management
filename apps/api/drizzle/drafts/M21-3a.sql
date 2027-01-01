-- M21-3a: project channels (ADR-0020 D3). Goes after M21-2a.
-- Whether the caller may still write in a channel is asked twice, by the trigger that refuses the
-- message and by the read that tells a screen the channel is read only: one function answers both.
-- A company reads of a channel only what was written while it had a member there: one window of
-- message numbers for each time, kept by a trigger, read by a restrictive policy of the messages.
-- No route created a member before this migration, so there is nothing to fill.
-- Rollback: restore chat_channel_writing_guard() of M21-2a; drop the two chat_history policies,
-- the trigger chat_member_window, chat_window_keep, chat_seq_shown, chat_channel_takes_writing,
-- then the table chat_company_window.
CREATE TABLE "chat_company_window" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"from_seq" bigint NOT NULL,
	"from_at" timestamp with time zone DEFAULT now() NOT NULL,
	"to_seq" bigint,
	"to_at" timestamp with time zone,
	CONSTRAINT "chat_company_window_pk" PRIMARY KEY("conversation_id","participant_id","from_at"),
	CONSTRAINT "chat_company_window_ordered" CHECK ("chat_company_window"."from_seq" > 0 and ("chat_company_window"."to_seq" is null or "chat_company_window"."to_seq" >= "chat_company_window"."from_seq")),
	CONSTRAINT "chat_company_window_closed" CHECK (("chat_company_window"."to_seq" is null) = ("chat_company_window"."to_at" is null))
);
--> statement-breakpoint
ALTER TABLE "chat_company_window" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_company_window" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_company_window" ADD CONSTRAINT "chat_company_window_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_company_window" ADD CONSTRAINT "chat_company_window_conversation_fk" FOREIGN KEY ("tenant_id","project_id","conversation_id") REFERENCES "public"."chat_conversation"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_company_window" ADD CONSTRAINT "chat_company_window_party_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "chat_company_window_open_uq" ON "chat_company_window" USING btree ("tenant_id","conversation_id","participant_id") WHERE "chat_company_window"."to_seq" is null;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_company_window" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_company_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_company_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_company_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_company_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_company_window_pm_chat_read" ON "chat_company_window" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("chat_company_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_company_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_company_window_pm_chat_insert" ON "chat_company_window" AS PERMISSIVE FOR INSERT TO "pm_chat" WITH CHECK ("chat_company_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_company_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_company_window_pm_chat_update" ON "chat_company_window" AS PERMISSIVE FOR UPDATE TO "pm_chat" USING ("chat_company_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_company_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_company_window"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_company_window"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership" ON "chat_company_window" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_is_member("chat_company_window"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_insert" ON "chat_company_window" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (false and chat_is_member("chat_company_window"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_update" ON "chat_company_window" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (chat_is_member("chat_company_window"."conversation_id")) WITH CHECK (chat_is_member("chat_company_window"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_delete" ON "chat_company_window" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (chat_is_member("chat_company_window"."conversation_id"));
--> statement-breakpoint
GRANT SELECT ON "chat_company_window" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "chat_company_window" TO "pm_chat";
--> statement-breakpoint
GRANT UPDATE ("to_seq", "to_at") ON "chat_company_window" TO "pm_chat";
--> statement-breakpoint
GRANT SELECT ("next_seq") ON "chat_conversation" TO "pm_chat";
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_chat";
--> statement-breakpoint
-- The window of the caller's own company that holds this number. For a person who is not a
-- member row security has already answered no, and this adds nothing to learn.
CREATE FUNCTION "chat_seq_shown"(p_conversation_id uuid, p_seq bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_company_window w
     WHERE w.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND w.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND w.conversation_id = p_conversation_id
       AND w.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
       AND w.from_seq <= p_seq AND (w.to_seq IS NULL OR p_seq < w.to_seq))
$$;
--> statement-breakpoint
-- Opens a window when a company gets its first member, closes it when the last one goes. The
-- conversation's row is locked, as a message is numbered under the same lock: no message falls
-- between the number read here and the change.
CREATE FUNCTION "chat_window_keep"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_next bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.left_at IS NULL) = (NEW.left_at IS NULL) THEN
    RETURN NULL;
  END IF;
  SELECT c.next_seq INTO v_next FROM public.chat_conversation c
   WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id
     AND c.id = NEW.conversation_id
     FOR NO KEY UPDATE;
  IF NEW.left_at IS NULL THEN
    INSERT INTO public.chat_company_window
      (tenant_id, project_id, conversation_id, participant_id, from_seq, from_at)
    VALUES (NEW.tenant_id, NEW.project_id, NEW.conversation_id, NEW.participant_id, v_next,
            clock_timestamp())
    ON CONFLICT (tenant_id, conversation_id, participant_id) WHERE to_seq IS NULL DO NOTHING;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.chat_member m
     WHERE m.tenant_id = NEW.tenant_id AND m.conversation_id = NEW.conversation_id
       AND m.participant_id = NEW.participant_id AND m.left_at IS NULL)
  THEN
    UPDATE public.chat_company_window w SET to_seq = v_next, to_at = clock_timestamp()
     WHERE w.tenant_id = NEW.tenant_id AND w.conversation_id = NEW.conversation_id
       AND w.participant_id = NEW.participant_id AND w.to_seq IS NULL;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
ALTER FUNCTION "chat_seq_shown"(uuid, bigint) OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_window_keep"() OWNER TO "pm_chat";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_seq_shown"(uuid, bigint) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_window_keep"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_seq_shown"(uuid, bigint) TO "pm_app", "pm_chat", "pm_migrator";
--> statement-breakpoint
CREATE TRIGGER "chat_member_window" AFTER INSERT OR UPDATE OF "left_at" ON "chat_member"
  FOR EACH ROW EXECUTE FUNCTION "chat_window_keep"();
--> statement-breakpoint
CREATE POLICY "chat_history" ON "chat_message" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_seq_shown("chat_message"."conversation_id", "chat_message"."seq"));
--> statement-breakpoint
CREATE POLICY "chat_history" ON "chat_message_revision" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from "chat_message" where "chat_message"."tenant_id" = "chat_message_revision"."tenant_id" and "chat_message"."id" = "chat_message_revision"."message_id"));
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_chat";
--> statement-breakpoint
-- True for a person who is not a member: row security refuses them, and the answer tells nothing.
CREATE FUNCTION "chat_channel_takes_writing"(p_conversation_id uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  consultant_there boolean;
  consultant_gone_at timestamptz;
BEGIN
  IF NOT public.chat_is_member(p_conversation_id)
     OR public.chat_caller_side() IN ('client', 'consultant') THEN
    RETURN true;
  END IF;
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
     WHERE m.tenant_id = v_tenant AND m.project_id = v_project
       AND m.conversation_id = p_conversation_id
       AND public.chat_side_of(p.party_type) = 'consultant'
  )
  SELECT bool_or(there), max(gone_at) FILTER (WHERE NOT there)
    INTO consultant_there, consultant_gone_at
    FROM consultants;
  -- NULL: the channel never had a consultant.
  RETURN consultant_there IS NOT FALSE OR NOT EXISTS (
    SELECT 1 FROM public.chat_member m
      JOIN public.participants p
        ON p.tenant_id = m.tenant_id AND p.project_id = m.project_id AND p.id = m.participant_id
     WHERE m.tenant_id = v_tenant AND m.project_id = v_project
       AND m.conversation_id = p_conversation_id AND m.left_at IS NULL
       AND public.chat_side_of(p.party_type) = 'client'
  ) OR EXISTS (
    SELECT 1 FROM public.chat_message_revision r
      JOIN public.chat_message w
        ON w.tenant_id = r.tenant_id AND w.id = r.message_id
      JOIN public.participants p
        ON p.tenant_id = w.tenant_id AND p.project_id = w.project_id
       AND p.id = w.sender_participant_id
     WHERE r.tenant_id = v_tenant AND r.project_id = v_project
       AND r.conversation_id = p_conversation_id AND r.rev_no = 0
       AND r.recorded_at > consultant_gone_at AND public.chat_side_of(p.party_type) = 'client'
  );
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "chat_channel_writing_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  NEW.recorded_at := now();
  IF NEW.body IS NULL OR public.chat_caller_side() IN ('client', 'consultant') THEN
    RETURN NEW;
  END IF;
  -- Shared with the other senders, and held apart from any change of the membership.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(NEW.conversation_id::text, 0));
  IF public.chat_channel_takes_writing(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'No consultant is in this channel'
    USING ERRCODE = '42501', CONSTRAINT = 'chat_channel_no_consultant';
END
$$;
--> statement-breakpoint
ALTER FUNCTION "chat_channel_takes_writing"(uuid) OWNER TO "pm_chat";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_channel_takes_writing"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_channel_takes_writing"(uuid) TO "pm_app", "pm_chat", "pm_migrator";
