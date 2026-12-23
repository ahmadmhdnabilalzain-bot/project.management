-- The synthetic project of the hosted demo: Larkspur Heights Tower, with the names of the demo
-- design (docs/design/demo-seed): three companies, four people and one project in
-- construction, with its work packages and locations. Run once on a freshly migrated database,
-- by the database owner of the host, as docs/deployment/demo-render-neon.md describes:
--
--     psql -v issuer=https://<auth host>/realms/pm-demo -f infra/render/demo/seed.sql
--
-- The four logins are those of infra/docker/keycloak/demo/pm-demo-realm.json.
--
-- It links logins to people with SQL, which no operator of a real installation may do
-- (RULINGS §28). Synthetic data, a demo database, and nothing else.
\set ON_ERROR_STOP on
\if :{?issuer}
\else
  \warn 'Set the issuer: psql -v issuer=https://<auth host>/realms/pm-demo -f seed.sql'
  \quit 1
\endif

BEGIN;

INSERT INTO tenants (id, name) VALUES ('10000000-0000-4000-8000-000000000001', 'Demo host');

INSERT INTO projects (id, tenant_id, name, code) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Larkspur Heights Tower', 'LHT1');

INSERT INTO organisations (id, tenant_id, legal_name_en, legal_name_ar, party_types) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Ironbark Contracting LLC', 'آيرونبارك للمقاولات', '{main_contractor}'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
   'Alder and Finch Architects', 'ألدر وفينش للهندسة المعمارية', '{lead_consultant}'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
   'Cedar Plateau Developments LLC', 'سيدار بلاتو للتطوير', '{developer}');

INSERT INTO participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
SELECT tenant_id, '20000000-0000-4000-8000-000000000001', id, party_types[1], 'active', 'user'
  FROM organisations;

INSERT INTO project_stage_transitions
  (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind, evidence_id)
VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   'appointment', 'construction', 'opening', 'Work under way', 'contract', gen_random_uuid());

CREATE TEMPORARY TABLE demo_person (
  subject text, display_name text, organisation_id uuid, role_key text
) ON COMMIT DROP;
INSERT INTO demo_person VALUES
  ('70000000-0000-4000-8000-000000000002', 'Anouk Farouk',
   '30000000-0000-4000-8000-000000000002', 'resident_engineer'),
  ('70000000-0000-4000-8000-000000000003', 'Dina Karlsson',
   '30000000-0000-4000-8000-000000000001', 'contractor_document_controller'),
  ('70000000-0000-4000-8000-000000000004', 'Faris Delacroix',
   '30000000-0000-4000-8000-000000000001', 'project_manager'),
  ('70000000-0000-4000-8000-000000000005', 'Nadia Voss',
   '30000000-0000-4000-8000-000000000003', 'developer_representative');

INSERT INTO identity (identity_id, issuer, subject)
SELECT subject::uuid, :'issuer', subject FROM demo_person;
INSERT INTO users (id, tenant_id, identity_id, display_name)
SELECT subject::uuid, '10000000-0000-4000-8000-000000000001', subject::uuid, display_name
  FROM demo_person;
INSERT INTO identity_tenant (identity_id, tenant_id)
SELECT subject::uuid, '10000000-0000-4000-8000-000000000001' FROM demo_person;
INSERT INTO memberships (tenant_id, user_id, organisation_id, status)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, organisation_id, 'active'
  FROM demo_person;
INSERT INTO project_members (id, tenant_id, project_id, user_id, participant_id)
SELECT p.subject::uuid, t.tenant_id, t.project_id, p.subject::uuid, t.id
  FROM demo_person p JOIN participants t USING (organisation_id);
INSERT INTO project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
SELECT '10000000-0000-4000-8000-000000000001', subject::uuid, role_key,
       '{"disciplines": "all", "locations": "all"}'
  FROM demo_person;

-- Work packages: no screen or command creates them yet, and a shop drawing names one.
INSERT INTO wbs_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, sort_order, path,
   depth, created_by, updated_by)
SELECT n.id::uuid, '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', n.parent::uuid, n.node_type, n.code, n.name_en,
       n.name_ar, n.sort_order, n.path, n.depth,
       '70000000-0000-4000-8000-000000000003', '70000000-0000-4000-8000-000000000003'
  FROM (VALUES
    ('40000000-0000-4000-8000-000000000001', NULL, 'project', 'LHT1', 'Larkspur Heights Tower',
     'برج لاركسبور هايتس', 1, '/LHT1', 0),
    ('40000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 'package',
     'SUB', 'Substructure and piling', 'الأساسات والخوازيق', 1, '/LHT1/SUB', 1),
    ('40000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001', 'package',
     'STR', 'Superstructure', 'الهيكل الإنشائي', 2, '/LHT1/STR', 1),
    ('40000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000001', 'package',
     'FAC', 'Facade and glazing', 'الواجهات والزجاج', 3, '/LHT1/FAC', 1),
    ('40000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001', 'package',
     'BLK', 'Blockwork and plaster', 'أعمال الطابوق واللياسة', 4, '/LHT1/BLK', 1),
    ('40000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000001', 'package',
     'MEP', 'MEP first fix', 'التأسيسات الكهروميكانيكية', 5, '/LHT1/MEP', 1)
  ) AS n(id, parent, node_type, code, name_en, name_ar, sort_order, path, depth)
 ORDER BY n.depth;

INSERT INTO location_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, sort_order, path,
   depth, created_by, updated_by)
SELECT n.id::uuid, '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', n.parent::uuid, n.node_type, n.code, n.name_en,
       n.name_ar, n.sort_order, n.path, n.depth,
       '70000000-0000-4000-8000-000000000003', '70000000-0000-4000-8000-000000000003'
  FROM (VALUES
    ('50000000-0000-4000-8000-000000000001', NULL, 'building', 'TWR', 'Tower', 'البرج', 1,
     '/TWR', 0),
    ('50000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 'floor',
     'B1', 'Basement 1', 'القبو الأول', 1, '/TWR/B1', 1),
    ('50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000001', 'floor',
     'GF', 'Ground floor', 'الطابق الأرضي', 2, '/TWR/GF', 1),
    ('50000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000001', 'floor',
     'L01', 'Level 1', 'الطابق الأول', 3, '/TWR/L01', 1)
  ) AS n(id, parent, node_type, code, name_en, name_ar, sort_order, path, depth)
 ORDER BY n.depth;

COMMIT;
