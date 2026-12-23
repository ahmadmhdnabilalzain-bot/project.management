-- Accepting an invitation (docs/design/auth-session-slice-2.md section 4, ADR-0011 D7).
-- An invitation names an organisation with logins and holds a keyed hash of the invited address. A new
-- identity is created only by identity_for_invitation, for a live invitation of that address.
-- Rows issued before this migration carry neither, so they can no longer be accepted.
-- Calling identity_for_invitation uses the invitation up: the caller links the user in the same
-- transaction, having locked the user's row first.
-- Rollback/restore: drop function identity_for_invitation, policy identity_create and the grants to
-- pm_identity below, then index user_invitations_one_live and the four new columns.
ALTER TABLE "user_invitations" ADD COLUMN "organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD COLUMN "email_hash" text;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD COLUMN "email_key_id" uuid;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_organisation_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id");--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_email_hash_valid" CHECK ("user_invitations"."email_hash" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_address_complete" CHECK (num_nulls("user_invitations"."organisation_id", "user_invitations"."email_hash", "user_invitations"."email_key_id") in (0, 3));--> statement-breakpoint
-- A user has at most one invitation that can still be used: issuing ends the earlier one.
-- pm_migrator has no tenant here, so forced row security is lifted for this one statement.
ALTER TABLE "user_invitations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "user_invitations" i SET "revoked_at" = now()
 WHERE i."used_at" IS NULL AND EXISTS (
   SELECT 1 FROM "user_invitations" newer
    WHERE newer."tenant_id" = i."tenant_id" AND newer."user_id" = i."user_id" AND newer."used_at" IS NULL
      AND (newer."created_at", newer."id") > (i."created_at", i."id"));--> statement-breakpoint
ALTER TABLE "user_invitations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "user_invitations_one_live" ON "user_invitations" USING btree ("tenant_id","user_id") WHERE "user_invitations"."used_at" is null and "user_invitations"."revoked_at" is null;--> statement-breakpoint
-- Already forced (0018). Said again because a draft names every table it changes, a policy included.
ALTER TABLE "identity" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "identity_create" ON "identity" AS PERMISSIVE FOR INSERT TO "pm_identity" WITH CHECK (true);--> statement-breakpoint
GRANT INSERT ("issuer", "subject") ON "identity" TO "pm_identity";--> statement-breakpoint
GRANT SELECT ("tenant_id", "token_hash", "user_id", "organisation_id", "email_hash", "used_at", "revoked_at", "expires_at", "id") ON "user_invitations" TO "pm_identity";--> statement-breakpoint
-- Also what lets the function lock the row it is about to use up.
GRANT UPDATE ("used_at") ON "user_invitations" TO "pm_identity";--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "identity_id", "deleted_at") ON "users" TO "pm_identity";--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "party_types", "deleted_at") ON "organisations" TO "pm_identity";--> statement-breakpoint
-- The identity of a verified sign-in that redeems an invitation, which this uses up: a second call
-- with the same token creates nothing. v_refusal says why not, for the audit trail: the caller gives
-- one answer whatever it says. The row lock makes a concurrent call wait, then see it used.
CREATE FUNCTION "identity_for_invitation"(p_issuer text, p_subject text, p_token_hash text, p_email_hash text,
  OUT v_identity uuid, OUT v_user uuid, OUT v_refusal text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_invitation record;
BEGIN
  SELECT i.id, i.user_id, i.organisation_id, i.email_hash INTO v_invitation
    FROM public.user_invitations i
   WHERE i.tenant_id = v_tenant AND i.token_hash = p_token_hash
     AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
     FOR UPDATE;
  IF NOT FOUND THEN
    v_refusal := 'no_live_invitation';
  ELSIF v_invitation.email_hash IS DISTINCT FROM p_email_hash THEN
    v_refusal := 'address_mismatch';
  ELSIF NOT EXISTS (SELECT 1 FROM public.users u
                     WHERE u.tenant_id = v_tenant AND u.id = v_invitation.user_id
                       AND u.identity_id IS NULL AND u.deleted_at IS NULL) THEN
    v_refusal := 'user_unavailable';
  ELSIF NOT EXISTS (SELECT 1 FROM public.organisations o
                     WHERE o.tenant_id = v_tenant AND o.id = v_invitation.organisation_id
                       AND o.deleted_at IS NULL AND NOT public.organisation_is_record_only(o.party_types)) THEN
    v_refusal := 'organisation_without_login';
  ELSE
    INSERT INTO public.identity (issuer, subject) VALUES (p_issuer, p_subject)
      ON CONFLICT (issuer, subject) DO NOTHING;
    SELECT i.identity_id INTO v_identity FROM public.identity i
     WHERE i.issuer = p_issuer AND i.subject = p_subject;
    UPDATE public.user_invitations SET used_at = now()
     WHERE tenant_id = v_tenant AND id = v_invitation.id;
    v_user := v_invitation.user_id;
  END IF;
END;
$$;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_identity";--> statement-breakpoint
ALTER FUNCTION "identity_for_invitation"(text, text, text, text) OWNER TO "pm_identity";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_identity";--> statement-breakpoint
REVOKE ALL ON FUNCTION "identity_for_invitation"(text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "identity_for_invitation"(text, text, text, text) TO "pm_app";
