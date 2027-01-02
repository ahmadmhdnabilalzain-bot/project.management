-- The synthetic project of the story stack: three companies, three people, one project in
-- construction. Run once, as the database superuser, on a freshly migrated database
-- (scripts/story/run.py). The logins are those of realm/pm-story-realm.json.
--
-- This links logins to people with SQL, which no operator of a real installation may do
-- (RULINGS §28): it exists only for this throwaway stack.
\set ON_ERROR_STOP on

BEGIN;

INSERT INTO tenants (id, name) VALUES ('10000000-0000-4000-8000-000000000001', 'Story host');

INSERT INTO projects (id, tenant_id, name, code) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Marina Tower', 'MT1');

INSERT INTO organisations (id, tenant_id, legal_name_en, legal_name_ar, party_types) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Gulf Build Contracting', 'الخليج للمقاولات', '{main_contractor}'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
   'Gulf Design Consultants', 'الخليج للاستشارات', '{lead_consultant}'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
   'Marina Developments', 'مارينا للتطوير', '{developer}');

INSERT INTO participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
SELECT tenant_id, '20000000-0000-4000-8000-000000000001', id, party_types[1], 'active', 'user'
  FROM organisations;

INSERT INTO project_stage_transitions
  (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind, evidence_id)
VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   'appointment', 'construction', 'opening', 'Work under way', 'contract', gen_random_uuid());

CREATE TEMPORARY TABLE story_person (
  subject text, display_name text, organisation_id uuid, role_key text
) ON COMMIT DROP;
INSERT INTO story_person VALUES
  ('70000000-0000-4000-8000-000000000001', 'Sara Nasser',
   '30000000-0000-4000-8000-000000000001', 'contractor_document_controller'),
  ('70000000-0000-4000-8000-000000000002', 'Omar Haddad',
   '30000000-0000-4000-8000-000000000001', 'project_manager'),
  ('70000000-0000-4000-8000-000000000003', 'Mariam Saleh',
   '30000000-0000-4000-8000-000000000002', 'resident_engineer');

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
  FROM story_person p JOIN participants t USING (organisation_id);
INSERT INTO project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, role_key,
       '{"disciplines": "all", "locations": "all"}'
  FROM story_person;

-- A small work breakdown and location breakdown: a shop drawing names a work package, a method
-- statement an activity, and a record may name a place.
INSERT INTO wbs_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, path, depth,
   created_by, updated_by)
SELECT node.id::uuid, '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', node.parent::uuid, node.node_type, node.code,
       node.name_en, node.name_ar, node.path, node.depth,
       '70000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001'
  FROM (VALUES
    ('80000000-0000-4000-8000-000000000001', NULL, 'project', 'MT1',
     'Marina Tower', 'برج المارينا', '/MT1', 0),
    ('80000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000001', 'package',
     'AR', 'Architectural works', 'الأعمال المعمارية', '/MT1/AR', 1),
    ('80000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000002', 'activity',
     'TILE', 'Floor tiling', 'تبليط الأرضيات', '/MT1/AR/TILE', 2)
  ) AS node (id, parent, node_type, code, name_en, name_ar, path, depth);

INSERT INTO location_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, path, depth,
   created_by, updated_by)
SELECT node.id::uuid, '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', node.parent::uuid, node.node_type, node.code,
       node.name_en, node.name_ar, node.path, node.depth,
       '70000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001'
  FROM (VALUES
    ('90000000-0000-4000-8000-000000000001', NULL, 'plot', 'P1',
     'Plot 1', 'القطعة ١', '/P1', 0),
    ('90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'building',
     'T1', 'Tower 1', 'البرج ١', '/P1/T1', 1)
  ) AS node (id, parent, node_type, code, name_en, name_ar, path, depth);

COMMIT;
