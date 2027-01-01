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
   'Quillon Climate', 'كويلون للتكييف', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001',
   'Meridian Project Managers', 'ميريديان لإدارة المشاريع', '{pmc}'),
  ('30000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000001',
   'Bright Cost Consultants', 'برايت لاستشارات التكاليف', '{cost_consultant}');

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
   '30000000-0000-4000-8000-000000000004', 'project_manager'),
  ('70000000-0000-4000-8000-000000000015', 'Nadia Rahman',
   '30000000-0000-4000-8000-000000000007', 'developer_representative'),
  ('70000000-0000-4000-8000-000000000016', 'Tariq Mansour',
   '30000000-0000-4000-8000-000000000008', 'developer_finance');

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

COMMIT;
