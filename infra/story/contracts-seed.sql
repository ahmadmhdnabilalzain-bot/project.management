-- A second project for the walk of the contract register (apps/web/story/contract-parties.spec.ts):
-- the client, the lead consultant, two main contractors and one record-only subcontractor of each.
-- No contract: the walk writes them through the product. Run after seed.sql, which makes the
-- tenant and the first three companies. Synthetic data only.
\set ON_ERROR_STOP on

BEGIN;

INSERT INTO projects (id, tenant_id, name, code) VALUES
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
   'Creek Tower', 'CT1');

INSERT INTO organisations (id, tenant_id, legal_name_en, legal_name_ar, party_types) VALUES
  ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001',
   'Palm Building Services', 'بالم لخدمات المباني', '{main_contractor}'),
  ('30000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001',
   'Glasswing Facades', 'جلاس وينج للواجهات', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001',
   'Quillon Climate', 'كويلون للتكييف', '{domestic_subcontractor}');

INSERT INTO participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
SELECT tenant_id, '20000000-0000-4000-8000-000000000002', id, party_types[1], 'active',
       CASE WHEN party_types[1] = 'domestic_subcontractor' THEN 'record_only' ELSE 'user' END
  FROM organisations;

INSERT INTO project_stage_transitions
  (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind, evidence_id)
VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002',
   'appointment', 'construction', 'opening', 'Work under way', 'contract', gen_random_uuid());

CREATE TEMPORARY TABLE story_person (
  subject text, display_name text, organisation_id uuid, role_key text
) ON COMMIT DROP;
INSERT INTO story_person VALUES
  ('70000000-0000-4000-8000-000000000011', 'Huda Karim',
   '30000000-0000-4000-8000-000000000003', 'developer_finance'),
  ('70000000-0000-4000-8000-000000000012', 'Yusuf Amin',
   '30000000-0000-4000-8000-000000000002', 'resident_engineer'),
  ('70000000-0000-4000-8000-000000000013', 'Lina Farouk',
   '30000000-0000-4000-8000-000000000001', 'project_manager'),
  ('70000000-0000-4000-8000-000000000014', 'Karim Zayed',
   '30000000-0000-4000-8000-000000000004', 'project_manager');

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
 WHERE t.project_id = '20000000-0000-4000-8000-000000000002';
INSERT INTO project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, role_key,
       '{"disciplines": "all", "locations": "all"}'
  FROM story_person;
-- A place and an activity, which the walk of search (apps/web/story/search-records.spec.ts) needs
-- for its site blocker and inspection request.
INSERT INTO location_nodes
  (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
VALUES ('a0000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000002', 'building', 'B1', 'Podium block', '/B1', 0,
        '70000000-0000-4000-8000-000000000013', '70000000-0000-4000-8000-000000000013');
INSERT INTO wbs_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
VALUES
  ('a0000000-0000-4000-8000-0000000000b1', '10000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000002', NULL, 'project', 'P', 'Works', '/P', 0,
   '70000000-0000-4000-8000-000000000013', '70000000-0000-4000-8000-000000000013'),
  ('a0000000-0000-4000-8000-0000000000b2', '10000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-0000000000b1', 'activity',
   'A1', 'Screeding', '/P/A1', 1,
   '70000000-0000-4000-8000-000000000013', '70000000-0000-4000-8000-000000000013');

-- A payment claim takes a second role: the contractor's own amounts, and the engineer's
-- certificate. The client's finance role above approves.
INSERT INTO project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, role_key,
       '{"disciplines": "all", "locations": "all"}'
  FROM (VALUES
    ('70000000-0000-4000-8000-000000000012', 'certifier'),
    ('70000000-0000-4000-8000-000000000013', 'quantity_surveyor')
  ) AS given(subject, role_key);

COMMIT;
