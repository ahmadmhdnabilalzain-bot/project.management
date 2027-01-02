-- Memberships that ended before this release give up the roles they still hold; from now on the
-- application takes them when a membership ends. FORCE row security would hide every row from this
-- role, so it is lifted for the statement and set again in the same transaction.
ALTER TABLE "memberships" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisation_member_roles" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- One exception: where nobody live holds tenant_admin, the ended row is what tells the
-- first-administrator command that there has been one, so it stays.
DELETE FROM "organisation_member_roles" r
 USING "memberships" m
 WHERE m.tenant_id = r.tenant_id AND m.id = r.membership_id AND m.deleted_at IS NOT NULL
   AND (r.role_key <> 'tenant_admin' OR EXISTS (
     SELECT 1 FROM "organisation_member_roles" held
       JOIN "memberships" live ON live.tenant_id = held.tenant_id AND live.id = held.membership_id
      WHERE held.tenant_id = r.tenant_id AND held.role_key = 'tenant_admin'
        AND live.deleted_at IS NULL));--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisation_member_roles" FORCE ROW LEVEL SECURITY;
