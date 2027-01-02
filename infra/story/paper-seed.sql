-- Company roles of the story stack's people, for the walk of the paper check
-- (apps/web/story/paper-check.spec.ts). Run after seed.sql. The developer is the host, which the
-- operator command `install-lists` needs.
\set ON_ERROR_STOP on

BEGIN;

UPDATE organisations SET tenant_owned = true
 WHERE id = '30000000-0000-4000-8000-000000000003';

INSERT INTO organisation_member_roles (tenant_id, membership_id, role_key)
SELECT tenant_id, id, 'hr_officer' FROM memberships
 WHERE user_id IN ('70000000-0000-4000-8000-000000000002',
                   '70000000-0000-4000-8000-000000000003');

COMMIT;
