-- A third project for the walk of permits to work (apps/web/story/permits-api.spec.ts): the
-- client, the lead consultant (two advisers), the main contractor with a holder, an issuer and an authoriser, and
-- a second contractor that has no part in the permits. Run after contracts-seed.sql, which makes
-- the companies. No permit: the walk writes them through the product. Synthetic data only.
\set ON_ERROR_STOP on

BEGIN;

INSERT INTO projects (id, tenant_id, name, code) VALUES
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
   'Harbour Tower', 'HT1');

-- The consultant hosts this project: its safety role sets the gas limits.
INSERT INTO participants
  (tenant_id, project_id, organisation_id, party_type, status, access_mode, is_host)
SELECT tenant_id, '20000000-0000-4000-8000-000000000003', id, party_types[1], 'active', 'user',
       id = '30000000-0000-4000-8000-000000000002'
  FROM organisations
 WHERE id IN ('30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002',
              '30000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000004');

INSERT INTO project_stage_transitions
  (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind, evidence_id)
VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003',
   'appointment', 'construction', 'opening', 'Work under way', 'contract', gen_random_uuid());

CREATE TEMPORARY TABLE story_person (
  subject text, display_name text, organisation_id uuid, role_key text
) ON COMMIT DROP;
INSERT INTO story_person VALUES
  ('70000000-0000-4000-8000-000000000031', 'Hani Saad',
   '30000000-0000-4000-8000-000000000001', 'hse_officer'),
  ('70000000-0000-4000-8000-000000000032', 'Imad Sultan',
   '30000000-0000-4000-8000-000000000001', 'permit_issuer'),
  ('70000000-0000-4000-8000-000000000033', 'Amal Rashid',
   '30000000-0000-4000-8000-000000000001', 'permit_authoriser'),
  ('70000000-0000-4000-8000-000000000034', 'Nora Jaber',
   '30000000-0000-4000-8000-000000000002', 'consultant_hse_adviser'),
  ('70000000-0000-4000-8000-000000000036', 'Faris Nabil',
   '30000000-0000-4000-8000-000000000003', 'developer_representative'),
  ('70000000-0000-4000-8000-000000000037', 'Rami Aziz',
   '30000000-0000-4000-8000-000000000004', 'hse_officer'),
  ('70000000-0000-4000-8000-000000000035', 'Dana Khalil',
   '30000000-0000-4000-8000-000000000002', 'consultant_hse_adviser'),
  ('70000000-0000-4000-8000-000000000038', 'Sami Haddad',
   '30000000-0000-4000-8000-000000000001', 'hse_manager');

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
  JOIN participants t USING (organisation_id)
 WHERE t.project_id = '20000000-0000-4000-8000-000000000003';
INSERT INTO project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, role_key,
       '{"disciplines": "all", "locations": "all"}'
  FROM story_person;

-- The work and the place the permits name. A real installation imports them from a file.
INSERT INTO wbs_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth,
                       created_by, updated_by)
VALUES ('80000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000003', 'project', 'P', 'Harbour Tower', '/P', 0,
        '70000000-0000-4000-8000-000000000031', '70000000-0000-4000-8000-000000000031');
INSERT INTO wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar,
                       path, depth, created_by, updated_by)
VALUES ('80000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000001',
        'package', 'STL', 'Steelwork', 'الأعمال الحديدية', '/P/STL', 1,
        '70000000-0000-4000-8000-000000000031', '70000000-0000-4000-8000-000000000031');
INSERT INTO location_nodes (id, tenant_id, project_id, node_type, code, name_en, name_ar, path,
                            depth, created_by, updated_by)
SELECT ('80000000-0000-4000-8000-00000000001' || n)::uuid,
       '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003',
       'building', 'B' || n, 'Block ' || n, 'المبنى ' || n, '/B' || n, 0,
       '70000000-0000-4000-8000-000000000031', '70000000-0000-4000-8000-000000000031'
  FROM generate_series(1, 3) AS n;

COMMIT;
