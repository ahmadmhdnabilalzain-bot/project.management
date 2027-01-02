-- M21-3a: project channels (ADR-0020 D3). Goes after M21-2a.
-- Whether the caller may still write in a channel is asked twice, by the trigger that refuses the
-- message and by the read that tells a screen the channel is read only: one function answers both.
-- A company reads of a channel only what was written while it had a member there: one window of
-- message numbers for each time, kept by a trigger, read by a restrictive policy of the messages.
-- POST /dms (M21-2a) made members before this migration: their companies get a window from the
-- first message. The owner has no policy, so row security is not forced while that is read.
-- A person who moved to another company gets a second row in a channel: chat_member is keyed by the
-- seat, with one present row for each person.
-- Rollback: restore chat_channel_writing_guard() of M21-2a; drop the two chat_history policies,
-- the triggers chat_member_window and chat_seat_window, chat_window_keep, chat_window_seat,
-- chat_window_reconcile, chat_seat_lock, chat_seq_shown, chat_chain_shown, chat_channel_takes_writing,
-- then the table chat_company_window, the index chat_member_present_uq, and the primary key of
-- chat_member back to (tenant_id, conversation_id, user_id).
ALTER TABLE "chat_member" DROP CONSTRAINT "chat_member_pk";
--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_pk" PRIMARY KEY("tenant_id","conversation_id","user_id","participant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "chat_member_present_uq" ON "chat_member" USING btree ("tenant_id","conversation_id","user_id") WHERE "chat_member"."left_at" is null;
--> statement-breakpoint
CREATE TABLE "chat_company_window" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"from_seq" bigint NOT NULL,
	"from_at" timestamp with time zone DEFAULT now() NOT NULL,
	"to_seq" bigint,
	"to_at" timestamp with time zone,
	"from_chain_no" bigint NOT NULL,
	"to_chain_no" bigint,
	CONSTRAINT "chat_company_window_pk" PRIMARY KEY("conversation_id","participant_id","from_at"),
	CONSTRAINT "chat_company_window_ordered" CHECK ("chat_company_window"."from_seq" > 0 and ("chat_company_window"."to_seq" is null or "chat_company_window"."to_seq" >= "chat_company_window"."from_seq")),
	CONSTRAINT "chat_company_window_closed" CHECK (("chat_company_window"."to_seq" is null) = ("chat_company_window"."to_at" is null) and ("chat_company_window"."to_seq" is null) = ("chat_company_window"."to_chain_no" is null))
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
GRANT UPDATE ("to_seq", "to_at", "to_chain_no") ON "chat_company_window" TO "pm_chat";
--> statement-breakpoint
GRANT SELECT ("next_seq", "next_chain_no") ON "chat_conversation" TO "pm_chat";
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
-- The same for a text, by its place in the chain of the conversation's entries: a text written
-- while the company was away stays away, also where the message itself is older.
CREATE FUNCTION "chat_chain_shown"(p_conversation_id uuid, p_chain_no bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_company_window w
     WHERE w.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND w.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND w.conversation_id = p_conversation_id
       AND w.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
       AND w.from_chain_no <= p_chain_no
       AND (w.to_chain_no IS NULL OR p_chain_no < w.to_chain_no))
$$;
--> statement-breakpoint
-- A company is there while one of its members of the conversation has not left and still holds a
-- seat. Opens or closes its window to match. The conversation's row is locked, as a message is
-- numbered under the same lock: no message falls between the numbers read here and the change.
CREATE FUNCTION "chat_window_reconcile"(p_tenant uuid, p_project uuid, p_conversation uuid,
                                        p_participant uuid) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_seq bigint;
  v_chain bigint;
BEGIN
  SELECT c.next_seq, c.next_chain_no INTO v_seq, v_chain FROM public.chat_conversation c
   WHERE c.tenant_id = p_tenant AND c.project_id = p_project AND c.id = p_conversation
     FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.chat_member m
      JOIN public.project_members s
        ON s.tenant_id = m.tenant_id AND s.project_id = m.project_id AND s.user_id = m.user_id
       AND s.participant_id = m.participant_id AND s.deleted_at IS NULL
     WHERE m.tenant_id = p_tenant AND m.conversation_id = p_conversation
       AND m.participant_id = p_participant AND m.left_at IS NULL)
  THEN
    INSERT INTO public.chat_company_window
      (tenant_id, project_id, conversation_id, participant_id, from_seq, from_chain_no, from_at)
    VALUES (p_tenant, p_project, p_conversation, p_participant, v_seq, v_chain, clock_timestamp())
    ON CONFLICT (tenant_id, conversation_id, participant_id) WHERE to_seq IS NULL DO NOTHING;
  ELSE
    UPDATE public.chat_company_window w
       SET to_seq = v_seq, to_chain_no = v_chain, to_at = clock_timestamp()
     WHERE w.tenant_id = p_tenant AND w.conversation_id = p_conversation
       AND w.participant_id = p_participant AND w.to_seq IS NULL;
  END IF;
END
$$;
--> statement-breakpoint
-- A seat ending and its holder being admitted wait for each other, so that neither reads the
-- other half done. Taken before anything is read: what follows then sees what was committed.
-- Admissions share the lock: two that name the same people do not wait for each other, which
-- with the audit chain's lock would be a deadlock. A change of the seat itself takes it alone.
CREATE FUNCTION "chat_seat_lock"(p_tenant uuid, p_project uuid, p_user uuid, p_shared boolean)
  RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_key bigint := pg_catalog.hashtextextended(
    concat_ws(':', 'chat_seat', p_tenant, p_project, p_user), 0);
BEGIN
  IF p_shared THEN
    PERFORM pg_catalog.pg_advisory_xact_lock_shared(v_key);
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(v_key);
  END IF;
END
$$;
--> statement-breakpoint
-- A member comes, leaves or comes back.
CREATE FUNCTION "chat_window_keep"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (OLD.left_at IS NULL) <> (NEW.left_at IS NULL) THEN
    IF NEW.left_at IS NULL THEN
      PERFORM public.chat_seat_lock(NEW.tenant_id, NEW.project_id, NEW.user_id, true);
    END IF;
    PERFORM public.chat_window_reconcile(
      NEW.tenant_id, NEW.project_id, NEW.conversation_id, NEW.participant_id);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- A seat ends or is given, on the set-up screens, which know nothing of chat and set no project.
-- The settings are those of the seat's own row while this runs, and the caller's again after.
CREATE FUNCTION "chat_window_seat"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_project text := current_setting('app.project_id', true);
  v_conversation uuid;
BEGIN
  PERFORM set_config('app.tenant_id', NEW.tenant_id::text, true);
  PERFORM set_config('app.project_id', NEW.project_id::text, true);
  PERFORM public.chat_seat_lock(NEW.tenant_id, NEW.project_id, NEW.user_id, false);
  -- In one order, so that two seats ending together do not wait on each other.
  FOR v_conversation IN
    SELECT m.conversation_id FROM public.chat_member m
     WHERE m.tenant_id = NEW.tenant_id AND m.project_id = NEW.project_id
       AND m.user_id = NEW.user_id AND m.participant_id = NEW.participant_id AND m.left_at IS NULL
     ORDER BY m.conversation_id
  LOOP
    PERFORM public.chat_window_reconcile(
      NEW.tenant_id, NEW.project_id, v_conversation, NEW.participant_id);
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.project_id', coalesce(v_project, ''), true);
  RETURN NULL;
END
$$;
--> statement-breakpoint
ALTER FUNCTION "chat_seq_shown"(uuid, bigint) OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_chain_shown"(uuid, bigint) OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_window_keep"() OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_window_seat"() OWNER TO "pm_chat";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_seq_shown"(uuid, bigint) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_window_keep"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_window_seat"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_seat_lock"(uuid, uuid, uuid, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_seat_lock"(uuid, uuid, uuid, boolean) TO "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_window_reconcile"(uuid, uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_window_reconcile"(uuid, uuid, uuid, uuid) TO "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_chain_shown"(uuid, bigint) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_chain_shown"(uuid, bigint) TO "pm_app", "pm_chat", "pm_migrator";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_seq_shown"(uuid, bigint) TO "pm_app", "pm_chat", "pm_migrator";
--> statement-breakpoint
CREATE TRIGGER "chat_member_window" AFTER INSERT OR UPDATE OF "left_at" ON "chat_member"
  FOR EACH ROW EXECUTE FUNCTION "chat_window_keep"();
--> statement-breakpoint
CREATE TRIGGER "chat_seat_window" AFTER INSERT OR UPDATE OF "deleted_at" ON "project_members"
  FOR EACH ROW EXECUTE FUNCTION "chat_window_seat"();
--> statement-breakpoint
-- The two message tables gain a policy here. Said as a change of the table, so that the schema
-- check leaves them to this draft (RULINGS §11); row security is already on.
ALTER TABLE "chat_message" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_message_revision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "chat_history" ON "chat_message" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_seq_shown("chat_message"."conversation_id", "chat_message"."seq"));
--> statement-breakpoint
CREATE POLICY "chat_history" ON "chat_message_revision" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_chain_shown("chat_message_revision"."conversation_id", "chat_message_revision"."chain_no") and exists (select 1 from "chat_message" where "chat_message"."tenant_id" = "chat_message_revision"."tenant_id" and "chat_message"."id" = "chat_message_revision"."message_id"));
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
--> statement-breakpoint
-- The companies of the conversations that exist already, as chat_window_reconcile counts them.
-- Nothing was kept from any of them, so each window starts at the first message. A company whose
-- seats have ended gets it closed at the next number: it reads that again when it is seated anew.
ALTER TABLE "chat_company_window" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_conversation" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_member" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_members" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO "chat_company_window"
  ("tenant_id", "project_id", "conversation_id", "participant_id", "from_seq", "from_chain_no",
   "from_at", "to_seq", "to_chain_no", "to_at")
SELECT m.tenant_id, m.project_id, m.conversation_id, m.participant_id, 1, 1, c.created_at,
       CASE WHEN bool_or(s.deleted_at IS NULL) THEN NULL ELSE c.next_seq END,
       CASE WHEN bool_or(s.deleted_at IS NULL) THEN NULL ELSE c.next_chain_no END,
       CASE WHEN bool_or(s.deleted_at IS NULL) THEN NULL ELSE max(s.deleted_at) END
  FROM "chat_member" m
  JOIN "chat_conversation" c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
  JOIN "project_members" s
    ON s.tenant_id = m.tenant_id AND s.project_id = m.project_id AND s.user_id = m.user_id
   AND s.participant_id = m.participant_id
 WHERE m.left_at IS NULL
 GROUP BY m.tenant_id, m.project_id, m.conversation_id, m.participant_id,
          c.created_at, c.next_seq, c.next_chain_no;
--> statement-breakpoint
ALTER TABLE "project_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_member" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_conversation" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_company_window" FORCE ROW LEVEL SECURITY;
