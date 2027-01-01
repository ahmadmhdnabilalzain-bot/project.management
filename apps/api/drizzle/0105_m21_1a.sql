-- M21-1a: conversations and their members, table class MBR (ADR-0020, ADR-0005 Amendment 10),
-- and the rule who may start a conversation with whom (L-055 j, RULINGS section 8).
-- Prerequisite: the role pm_chat (NOLOGIN, pm_migrator is a member), made by the role scripts.
-- FORCE row level security stays on both tables: the definer functions read them through their
-- own TO pm_chat policies (ruling R10), so no FORCE exception is used.
-- Rollback: drop chat_member and chat_conversation, then the functions chat_is_member,
-- chat_may_add_member, chat_member_reach, chat_member_guard, chat_dm_complete,
-- chat_conversation_guard, chat_own_company_only, chat_caller_side, chat_side_of, then the two
-- *_pm_chat_read policies and pm_chat's grants. Nothing else reads them.
CREATE TABLE "chat_conversation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text,
	"state" text DEFAULT 'open' NOT NULL,
	"dm_key" text,
	"created_by" uuid NOT NULL,
	"created_by_participant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "chat_conversation_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "chat_conversation_dm_uq" UNIQUE("tenant_id","project_id","dm_key"),
	CONSTRAINT "chat_conversation_kind_valid" CHECK ("chat_conversation"."kind" in ('dm', 'channel')),
	CONSTRAINT "chat_conversation_state_valid" CHECK ("chat_conversation"."state" in ('open', 'frozen', 'archived')),
	CONSTRAINT "chat_conversation_dm_key_by_kind" CHECK (("chat_conversation"."kind" = 'dm') = ("chat_conversation"."dm_key" is not null)),
	CONSTRAINT "chat_conversation_dm_key_shape" CHECK ("chat_conversation"."dm_key" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and split_part("chat_conversation"."dm_key", ':', 1) < split_part("chat_conversation"."dm_key", ':', 2)),
	CONSTRAINT "chat_conversation_dm_has_creator" CHECK ("chat_conversation"."created_by"::text in (split_part("chat_conversation"."dm_key", ':', 1), split_part("chat_conversation"."dm_key", ':', 2))),
	CONSTRAINT "chat_conversation_title_by_kind" CHECK (("chat_conversation"."kind" = 'channel') = ("chat_conversation"."title" is not null)),
	CONSTRAINT "chat_conversation_title_length" CHECK (char_length(btrim("chat_conversation"."title")) between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "chat_conversation" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "chat_member" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"added_by" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"last_read_seq" bigint DEFAULT 0 NOT NULL,
	"receipts_visible" boolean DEFAULT true NOT NULL,
	"muted_until" timestamp with time zone,
	CONSTRAINT "chat_member_pk" PRIMARY KEY("tenant_id","conversation_id","user_id"),
	CONSTRAINT "chat_member_role_valid" CHECK ("chat_member"."role" in ('member', 'admin')),
	CONSTRAINT "chat_member_last_read_not_negative" CHECK ("chat_member"."last_read_seq" >= 0)
);
--> statement-breakpoint
ALTER TABLE "chat_member" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_creator_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_creator_party_fk" FOREIGN KEY ("tenant_id","project_id","created_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_conversation_fk" FOREIGN KEY ("tenant_id","project_id","conversation_id") REFERENCES "public"."chat_conversation"("tenant_id","project_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_party_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_added_by_fk" FOREIGN KEY ("tenant_id","added_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "chat_member_user_idx" ON "chat_member" USING btree ("tenant_id","project_id","user_id");
--> statement-breakpoint
ALTER TABLE "chat_conversation" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_member" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- These two change nothing (row security is on). They name the tables whose policies change here.
ALTER TABLE "participants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_chat";
--> statement-breakpoint
GRANT SELECT ON "chat_conversation", "chat_member" TO "pm_chat";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "party_type", "status", "access_mode", "deleted_at")
  ON "participants" TO "pm_chat";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "user_id", "participant_id", "deleted_at")
  ON "project_members" TO "pm_chat";
--> statement-breakpoint
CREATE FUNCTION "chat_is_member"(p_conversation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_member m
     WHERE m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND m.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND m.conversation_id = p_conversation_id
       AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
       AND m.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
       AND m.left_at IS NULL
  )
$$;
--> statement-breakpoint
-- Who may add a row: a member, or the creator putting themselves into their still empty
-- conversation.
CREATE FUNCTION "chat_may_add_member"(p_conversation_id uuid, p_user_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.chat_is_member(p_conversation_id) OR EXISTS (
    SELECT 1 FROM public.chat_conversation c
     WHERE c.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND c.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND c.id = p_conversation_id
       AND c.created_by = p_user_id
       AND c.created_by = nullif(current_setting('app.user_id', true), '')::uuid
       AND c.created_by_participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
       AND NOT EXISTS (
         SELECT 1 FROM public.chat_member m
          WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id
       )
  )
$$;
--> statement-breakpoint
-- The sides of @pm/policy (chat-reach.ts). NULL for a type that is not listed: it is refused.
CREATE FUNCTION "chat_side_of"(p_party_type text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_party_type IN ('developer') THEN 'client'
    WHEN p_party_type IN ('pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant',
      'design_subconsultant', 'supervision_consultant') THEN 'consultant'
    WHEN p_party_type IN ('main_contractor', 'enabling_contractor', 'nominated_subcontractor',
      'domestic_subcontractor', 'supplier', 'manpower_agency', 'testing_lab', 'tpi_agency',
      'commissioning_agent', 'hotel_operator', 'insurer_broker', 'bonding_bank', 'authority',
      'master_developer', 'fm_operator') THEN 'other'
  END
$$;
--> statement-breakpoint
-- The side of the company the caller acts for, while it may act: NULL for a company that is
-- suspended, removed or without logins, and for a type that is not listed. Runs as the caller.
CREATE FUNCTION "chat_caller_side"() RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.chat_side_of(p.party_type) FROM public.participants p
   WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND p.project_id = nullif(current_setting('app.project_id', true), '')::uuid
     AND p.id = nullif(current_setting('app.participant_id', true), '')::uuid
     AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
$$;
--> statement-breakpoint
-- A channel that holds somebody of the client side leaves a company of neither side its own
-- people to add, remove, name and unname, so that it is never alone there with the client.
CREATE FUNCTION "chat_own_company_only"(p_conversation_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.chat_caller_side() IS DISTINCT FROM 'client'
     AND public.chat_caller_side() IS DISTINCT FROM 'consultant'
     AND EXISTS (
       SELECT 1 FROM public.chat_member m
         JOIN public.chat_conversation c
           ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id AND c.kind = 'channel'
         JOIN public.participants p
           ON p.tenant_id = m.tenant_id AND p.project_id = m.project_id AND p.id = m.participant_id
        WHERE m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
          AND m.project_id = nullif(current_setting('app.project_id', true), '')::uuid
          AND m.conversation_id = p_conversation_id AND m.left_at IS NULL
          AND public.chat_side_of(p.party_type) = 'client')
$$;
--> statement-breakpoint
-- Only a company that may act opens a conversation.
CREATE FUNCTION "chat_conversation_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF public.chat_caller_side() IS NULL THEN
    RAISE EXCEPTION 'This company cannot open a conversation'
      USING ERRCODE = '42501', CONSTRAINT = 'chat_party_not_reachable';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Every admission, and every return, of a person to a conversation. The caller is read from the
-- request's settings, never from the row, and anything unknown refuses.
CREATE FUNCTION "chat_member_reach"() RETURNS trigger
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

  IF pair IS NOT NULL AND NEW.user_id::text NOT IN (split_part(pair, ':', 1), split_part(pair, ':', 2))
  THEN
    RAISE EXCEPTION 'A direct message holds its two people only'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_member_dm_pair';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- At commit, a direct message holds both people of its pair. A half one would take the pair's
-- one key, and the person left out could never start it.
CREATE FUNCTION "chat_dm_complete"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF (SELECT count(*) FROM public.chat_member m
       WHERE m.tenant_id = NEW.tenant_id AND m.project_id = NEW.project_id
         AND m.conversation_id = NEW.id AND m.left_at IS NULL) <> 2
  THEN
    RAISE EXCEPTION 'A direct message holds both its people'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_dm_incomplete';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- A person's read state is their own. Somebody else's row changes only when an administrator of
-- the channel, acting for a company that may act, takes them out, brings them back or names them.
-- A channel never loses its last administrator.
CREATE FUNCTION "chat_member_guard"() RETURNS trigger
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
  IF OLD.role = 'admin' AND OLD.left_at IS NULL
     AND (NEW.left_at IS NOT NULL OR NEW.role <> 'admin')
     AND NOT EXISTS (
       SELECT 1 FROM public.chat_member m
        WHERE m.tenant_id = OLD.tenant_id AND m.project_id = OLD.project_id
          AND m.conversation_id = OLD.conversation_id AND m.user_id <> OLD.user_id
          AND m.role = 'admin' AND m.left_at IS NULL)
  THEN
    RAISE EXCEPTION 'Name another administrator first'
      USING ERRCODE = '23514', CONSTRAINT = 'chat_member_last_admin';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "chat_conversation_guard_insert" BEFORE INSERT ON "chat_conversation"
  FOR EACH ROW EXECUTE FUNCTION "chat_conversation_guard"();
--> statement-breakpoint
CREATE TRIGGER "chat_member_reach_insert" BEFORE INSERT ON "chat_member"
  FOR EACH ROW EXECUTE FUNCTION "chat_member_reach"();
--> statement-breakpoint
CREATE TRIGGER "chat_member_guard_update" BEFORE UPDATE ON "chat_member"
  FOR EACH ROW EXECUTE FUNCTION "chat_member_guard"();
--> statement-breakpoint
CREATE TRIGGER "chat_member_reach_return" BEFORE UPDATE OF "left_at" ON "chat_member"
  FOR EACH ROW WHEN (OLD.left_at IS NOT NULL AND NEW.left_at IS NULL)
  EXECUTE FUNCTION "chat_member_reach"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "chat_conversation_dm_complete" AFTER INSERT ON "chat_conversation"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.kind = 'dm') EXECUTE FUNCTION "chat_dm_complete"();
--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_is_member"(uuid) OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_may_add_member"(uuid, uuid) OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_member_reach"() OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_member_guard"() OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_dm_complete"() OWNER TO "pm_chat";
--> statement-breakpoint
ALTER FUNCTION "chat_conversation_guard"() OWNER TO "pm_chat";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_chat";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_is_member"(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_may_add_member"(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_side_of"(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_member_reach"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_member_guard"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_dm_complete"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_conversation_guard"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_caller_side"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chat_own_company_only"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_side_of"(text) TO "pm_chat";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_caller_side"() TO "pm_chat";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_own_company_only"(uuid) TO "pm_chat";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_is_member"(uuid) TO "pm_app";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chat_may_add_member"(uuid, uuid) TO "pm_app";
--> statement-breakpoint
CREATE POLICY "participants_pm_chat_read" ON "participants" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("participants"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "participants"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "project_members_pm_chat_read" ON "project_members" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("project_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_members"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_conversation" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_conversation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_conversation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_conversation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_conversation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_conversation_pm_chat_read" ON "chat_conversation" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("chat_conversation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_conversation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership" ON "chat_conversation" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_is_member("chat_conversation"."id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_insert" ON "chat_conversation" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_conversation"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid and "chat_conversation"."created_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership_update" ON "chat_conversation" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (chat_is_member("chat_conversation"."id")) WITH CHECK (chat_is_member("chat_conversation"."id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_delete" ON "chat_conversation" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (chat_is_member("chat_conversation"."id"));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_member" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_member"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_member"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_member"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_member"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "chat_member_pm_chat_read" ON "chat_member" AS PERMISSIVE FOR SELECT TO "pm_chat" USING ("chat_member"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_member"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership" ON "chat_member" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (chat_is_member("chat_member"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_insert" ON "chat_member" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (chat_may_add_member("chat_member"."conversation_id", "chat_member"."user_id") and "chat_member"."added_by" = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "mbr_membership_update" ON "chat_member" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (chat_is_member("chat_member"."conversation_id")) WITH CHECK (chat_is_member("chat_member"."conversation_id"));
--> statement-breakpoint
CREATE POLICY "mbr_membership_delete" ON "chat_member" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (chat_is_member("chat_member"."conversation_id"));
--> statement-breakpoint
GRANT SELECT, INSERT ON "chat_conversation", "chat_member" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("role", "left_at", "last_read_seq", "receipts_visible", "muted_until") ON "chat_member" TO "pm_app";
