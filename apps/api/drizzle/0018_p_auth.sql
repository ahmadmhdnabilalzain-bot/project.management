-- Browser-session storage (ADR-0011 D2, D7) and the identity lookup (ADR-0005 Amendment 1).
-- Prerequisites (infra/docker/postgres/init/01-roles.sql): roles `pm_app` and `pm_identity` exist,
-- `pm_identity` is NOLOGIN, NOBYPASSRLS and owns no table, and the migration owner `pm_migrator` is a member
-- of it (so it can hand the function over). `session_key` has no tenant data and no RLS (allow-listed in
-- the RLS fitness test with that reason). `identity` is global: RLS is enabled, and only `pm_identity` has a
-- policy and a grant, so `pm_app` can read nothing from it and reaches it only through the SECURITY
-- DEFINER function identity_for_subject (pinned search_path, EXECUTE for `pm_app` only, no tenant argument).
-- Nothing creates identity rows yet: the invitation-acceptance slice adds that, behind its own definer function.
-- Rollback/restore: drop function identity_for_subject(text, text), then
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
GRANT INSERT, SELECT ON "session_key" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("retired_at") ON "session_key" TO "pm_app";--> statement-breakpoint
GRANT SELECT ON "identity" TO "pm_identity";--> statement-breakpoint
-- Lookup: returns the identity id only, or NULL for an unknown subject. No tenant, none exists at sign-in.
CREATE FUNCTION "identity_for_subject"(p_issuer text, p_subject text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT i.identity_id FROM public.identity i WHERE i.issuer = p_issuer AND i.subject = p_subject;
$$;--> statement-breakpoint
-- Hand the function to the NOLOGIN role. ALTER ... OWNER needs CREATE on the schema for the new owner, so
-- it is granted for this statement only and revoked straight after.
GRANT CREATE ON SCHEMA public TO "pm_identity";--> statement-breakpoint
ALTER FUNCTION "identity_for_subject"(text, text) OWNER TO "pm_identity";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_identity";--> statement-breakpoint
REVOKE ALL ON FUNCTION "identity_for_subject"(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "identity_for_subject"(text, text) TO "pm_app";
