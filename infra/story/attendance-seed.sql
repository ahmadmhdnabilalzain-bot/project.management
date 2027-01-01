-- The set-up data of the attendance walk (apps/web/story/attendance-presence.spec.ts), on the
-- project of seed.sql: a gate location, two trades, one more company and four more people. Every
-- person on site, gate and swipe is made by the walk itself, through the product's routes.
--
-- Like seed.sql it links logins to people with SQL, which no operator of a real installation may do
-- (RULINGS §28): it exists only for this throwaway stack.
\set ON_ERROR_STOP on

BEGIN;

INSERT INTO organisations (id, tenant_id, legal_name_en, legal_name_ar, party_types) VALUES
  ('30000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001',
   'Story Early Works Company', 'شركة الأعمال التمهيدية', '{enabling_contractor}');

INSERT INTO participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
VALUES ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000009', 'enabling_contractor', 'active', 'user');

INSERT INTO trade (tenant_id, code, name_en, name_ar) VALUES
  ('10000000-0000-4000-8000-000000000001', 'mason', 'Mason', 'بنّاء')
  ON CONFLICT DO NOTHING;

INSERT INTO location_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, sort_order, path,
   depth, created_by, updated_by)
VALUES ('50000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001', NULL, 'plot', 'GATE', 'Gate', 'البوابة', 1,
        '/GATE', 0, '70000000-0000-4000-8000-000000000002',
        '70000000-0000-4000-8000-000000000002');

CREATE TEMPORARY TABLE story_person (
  subject text, display_name text, organisation_id uuid, role_key text
) ON COMMIT DROP;
INSERT INTO story_person VALUES
  ('70000000-0000-4000-8000-000000000021', 'Khalid Saeed',
   '30000000-0000-4000-8000-000000000001', 'security_supervisor'),
  ('70000000-0000-4000-8000-000000000022', 'Huda Karim',
   '30000000-0000-4000-8000-000000000001', 'timekeeper_hr'),
  ('70000000-0000-4000-8000-000000000023', 'Faisal Amin',
   '30000000-0000-4000-8000-000000000003', 'developer_representative'),
  ('70000000-0000-4000-8000-000000000024', 'Laila Hassan',
   '30000000-0000-4000-8000-000000000009', 'project_manager');

INSERT INTO identity (identity_id, issuer, subject)
SELECT subject::uuid, 'https://127.0.0.1:8443/realms/pm-story', subject FROM story_person;
INSERT INTO users (id, tenant_id, identity_id, display_name)
SELECT subject::uuid, '10000000-0000-4000-8000-000000000001', subject::uuid, display_name
  FROM story_person;
INSERT INTO identity_tenant (identity_id, tenant_id)
SELECT subject::uuid, '10000000-0000-4000-8000-000000000001' FROM story_person;
INSERT INTO memberships (tenant_id, user_id, organisation_id, status)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, organisation_id, 'active'
  FROM story_person;
INSERT INTO project_members (id, tenant_id, project_id, user_id, participant_id)
SELECT p.subject::uuid, t.tenant_id, t.project_id, p.subject::uuid, t.id
  FROM story_person p
  JOIN participants t ON t.organisation_id = p.organisation_id
   AND t.project_id = '20000000-0000-4000-8000-000000000001';
INSERT INTO project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, role_key,
       '{"disciplines": "all", "locations": "all"}'
  FROM story_person;

COMMIT;
