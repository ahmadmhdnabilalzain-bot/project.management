-- M21-3a: project channels (ADR-0020 D3). Goes after M21-2a.
-- Whether the caller may still write in a channel is asked twice, by the trigger that refuses the
-- message and by the read that tells a screen the channel is read only: one function answers both.
-- Rollback: restore chat_channel_writing_guard() of M21-2a, then drop chat_channel_takes_writing.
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
