-- Browser-session storage (ADR-0011 D2, D7) and the identity lookup (ADR-0005 Amendment 1).
-- Prerequisites (infra/docker/postgres/init/01-roles.sql): roles `pm_app` and `pm_identity` exist,
-- `pm_identity` is NOLOGIN, NOBYPASSRLS and owns no table, and the migration owner `pm_migrator` is a member
-- of it (so it can hand the two functions over). `session_key` has no tenant data and no RLS (allow-listed in
-- the RLS fitness test with that reason). `identity` is global: RLS is enabled, and only `pm_identity` has a
-- policy and a grant, so `pm_app` can read nothing from it and reaches it only through the two SECURITY
-- DEFINER functions (pinned search_path, EXECUTE for `pm_app` only, no tenant argument).
-- Rollback/restore: drop functions ensure_identity(text, text) and identity_for_subject(text, text), then
-- tables identity and session_key; or restore the pre-migration backup. Dropping `session_key` makes every
-- stored session undecryptable: they are destroyed on next use and users sign in again.

CREATE TABLE "identity" (
	"identity_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_issuer_subject_uq" UNIQUE("issuer","subject"),
	CONSTRAINT "identity_issuer_length" CHECK (char_length("identity"."issuer") between 1 and 512),
	CONSTRAINT "identity_subject_length" CHECK (char_length("identity"."subject") between 1 and 512)
);
--> statement-breakpoint
ALTER TABLE "identity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- FORCE applies the policies to the table owner too; the fitness test (ST-01) requires it on every RLS table.
ALTER TABLE "identity" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "session_key" (
	"kid" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wrapped_dek" "bytea" NOT NULL,
	"provider" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "session_key_provider_not_blank" CHECK (length(btrim("session_key"."provider")) > 0),
	CONSTRAINT "session_key_wrapped_not_empty" CHECK (length("session_key"."wrapped_dek") > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "session_key_one_active" ON "session_key" USING btree ((true)) WHERE "session_key"."retired_at" is null;--> statement-breakpoint
CREATE POLICY "identity_lookup" ON "identity" AS PERMISSIVE FOR SELECT TO "pm_identity" USING (true);--> statement-breakpoint
CREATE POLICY "identity_register" ON "identity" AS PERMISSIVE FOR INSERT TO "pm_identity" WITH CHECK (true);
--> statement-breakpoint
GRANT INSERT, SELECT ON "session_key" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("retired_at") ON "session_key" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "identity" TO "pm_identity";--> statement-breakpoint
-- Lookup: returns the identity id only, or NULL for an unknown subject. No tenant, none exists at sign-in.
CREATE FUNCTION "identity_for_subject"(p_issuer text, p_subject text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT i.identity_id FROM public.identity i WHERE i.issuer = p_issuer AND i.subject = p_subject;
$$;--> statement-breakpoint
-- Creates the row on first sign-in. The caller has already checked that the issuer is the configured one.
CREATE FUNCTION "ensure_identity"(p_issuer text, p_subject text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_identity_id uuid;
BEGIN
	IF p_issuer IS NULL OR p_subject IS NULL
		OR char_length(p_issuer) NOT BETWEEN 1 AND 512
		OR char_length(p_subject) NOT BETWEEN 1 AND 512 THEN
		RAISE EXCEPTION 'ensure_identity needs an issuer and a subject of 1 to 512 characters' USING ERRCODE = '22023';
	END IF;
	INSERT INTO public.identity (issuer, subject) VALUES (p_issuer, p_subject)
	ON CONFLICT (issuer, subject) DO NOTHING;
	SELECT i.identity_id INTO v_identity_id FROM public.identity i
	WHERE i.issuer = p_issuer AND i.subject = p_subject;
	RETURN v_identity_id;
END;
$$;--> statement-breakpoint
-- Hand both functions to the NOLOGIN role. ALTER ... OWNER needs CREATE on the schema for the new owner, so
-- it is granted for these two statements only and revoked straight after.
GRANT CREATE ON SCHEMA public TO "pm_identity";--> statement-breakpoint
ALTER FUNCTION "identity_for_subject"(text, text) OWNER TO "pm_identity";--> statement-breakpoint
ALTER FUNCTION "ensure_identity"(text, text) OWNER TO "pm_identity";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_identity";--> statement-breakpoint
REVOKE ALL ON FUNCTION "identity_for_subject"(text, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "ensure_identity"(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "identity_for_subject"(text, text) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "ensure_identity"(text, text) TO "pm_app";
