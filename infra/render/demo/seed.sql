-- The synthetic project of the hosted demo: "Larkspur Heights Tower" of
-- docs/design/demo-seed, its companies, people, work packages and locations. Every name is
-- invented. Drawings and submittals are added afterwards through the product
-- (scripts/demo/data.py). Run once on a freshly migrated database, by the database owner of the
-- host, as docs/deployment/demo-render-neon.md describes:
--
--     psql -v issuer=https://<auth host>/realms/pm-demo -f infra/render/demo/seed.sql
--
-- The logins are those of infra/docker/keycloak/demo/pm-demo-realm.json.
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
-- The host's database owner may not bypass row-level security (Render's cannot), and every table
-- forces it. So this one transaction works as the tables' owner and lifts the forcing while it
-- inserts. Both are undone before the commit, and a failure rolls the whole of it back: no role
-- gains anything, and no other session ever sees an unforced table.
SET LOCAL ROLE pm_migrator;
SELECT set_config('app.tenant_id', '10000000-0000-4000-8000-000000000001', true),
       set_config('app.project_id', '20000000-0000-4000-8000-000000000001', true) \g /dev/null
CREATE TEMPORARY TABLE demo_forced ON COMMIT DROP AS
  SELECT oid::regclass AS relation FROM pg_class
   WHERE relnamespace = 'public'::regnamespace AND relforcerowsecurity;
DO $$ DECLARE item regclass;
BEGIN
  FOR item IN SELECT relation FROM demo_forced LOOP
    EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', item);
  END LOOP;
END $$;
INSERT INTO tenants (id, name) VALUES ('10000000-0000-4000-8000-000000000001', 'Cedar Plateau (demo)');
INSERT INTO projects (id, tenant_id, name, code) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Larkspur Heights Tower', 'LH');
INSERT INTO organisations (id, tenant_id, legal_name_en, legal_name_ar, party_types) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Ironbark Contracting LLC', 'أيرونبارك للمقاولات', '{main_contractor}'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
   'Alder and Finch Architects', 'ألدر وفينش للاستشارات المعمارية', '{lead_consultant}'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
   'Cedar Plateau Developments LLC', 'هضبة الأرز للتطوير', '{developer}'),
  ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001',
   'Ridgeline Structural Engineers', 'ريدجلاين للهندسة الإنشائية', '{design_subconsultant}'),
  ('30000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001',
   'Palmcool Building Services LLC', 'بالم كول لخدمات المباني', '{main_contractor}'),
  ('30000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001',
   'Sentinel Vision Security Systems LLC', 'سنتينل فيجن للأنظمة الأمنية', '{nominated_subcontractor}'),
  ('30000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001',
   'Meadowlark Ceilings and Partitions LLC', 'ميدولارك للأسقف والقواطع', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000001',
   'Amberfield Switchgear and Panels LLC', 'أمبرفيلد للوحات الكهربائية', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001',
   'Quillon Climate Systems LLC', 'كويلون لأنظمة التكييف', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-000000000001',
   'Northgate Project Controls LLC', 'نورثجيت للتحكم بالمشاريع', '{pmc}'),
  ('30000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000001',
   'Brasswell Cost Consultants', 'براسويل لاستشارات التكلفة', '{cost_consultant}'),
  ('30000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000001',
   'Keystone Site Supervision', 'كيستون للإشراف الموقعي', '{supervision_consultant}'),
  ('30000000-0000-4000-8000-000000000013', '10000000-0000-4000-8000-000000000001',
   'Cobalt Grove Engineering Consultants', 'كوبالت جروف للاستشارات الهندسية', '{mep_consultant}'),
  ('30000000-0000-4000-8000-000000000014', '10000000-0000-4000-8000-000000000001',
   'Emberline Fire Protection LLC', 'إمبرلاين للحماية من الحريق', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000015', '10000000-0000-4000-8000-000000000001',
   'Bluewren Plumbing and Drainage LLC', 'بلورين للسباكة والصرف', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000016', '10000000-0000-4000-8000-000000000001',
   'Skyhollow Vertical Transport LLC', 'سكاي هولو للمصاعد', '{nominated_subcontractor}'),
  ('30000000-0000-4000-8000-000000000017', '10000000-0000-4000-8000-000000000001',
   'Glasswing Facade Systems LLC', 'جلاس وينج لأنظمة الواجهات', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000018', '10000000-0000-4000-8000-000000000001',
   'Tidemark Waterproofing LLC', 'تايد مارك للعزل المائي', '{domestic_subcontractor}'),
  ('30000000-0000-4000-8000-000000000019', '10000000-0000-4000-8000-000000000001',
   'Tidewater Electrical Supplies', 'تايد ووتر للتوريدات الكهربائية', '{supplier}'),
  ('30000000-0000-4000-8000-000000000020', '10000000-0000-4000-8000-000000000001',
   'Sandridge Steel Trading', 'ساندريدج لتجارة الحديد', '{supplier}'),
  ('30000000-0000-4000-8000-000000000021', '10000000-0000-4000-8000-000000000001',
   'Coral Boards and Tiles Trading', 'كورال لتجارة الألواح والبلاط', '{supplier}'),
  ('30000000-0000-4000-8000-000000000022', '10000000-0000-4000-8000-000000000001',
   'Terra Check Materials Testing', 'تيرا تشيك لفحص المواد', '{testing_lab}');
INSERT INTO participants
  (tenant_id, project_id, organisation_id, party_type, specialism, status, access_mode, short_code,
   is_host)
VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'main_contractor', NULL, 'active', 'user', 'IC', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'lead_consultant', NULL, 'active', 'user', 'AFA', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003', 'developer', NULL, 'active', 'user', 'CPD', true),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000004', 'design_subconsultant', 'structural', 'active', 'user', 'RSE', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000005', 'main_contractor', NULL, 'active', 'user', 'PBS', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000006', 'nominated_subcontractor', 'other', 'active', 'record_only', 'SVSS', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000007', 'domestic_subcontractor', 'fit_out', 'active', 'record_only', 'MCP', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000008', 'domestic_subcontractor', 'mep', 'active', 'record_only', 'ASP', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000009', 'domestic_subcontractor', 'mep', 'active', 'record_only', 'QCS', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000010', 'pmc', NULL, 'active', 'user', 'NPC', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000011', 'cost_consultant', NULL, 'active', 'user', 'BCC', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000012', 'supervision_consultant', NULL, 'active', 'user', 'KSS', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000013', 'mep_consultant', NULL, 'active', 'user', 'CGEC', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000014', 'domestic_subcontractor', 'other', 'active', 'record_only', 'EFP', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000015', 'domestic_subcontractor', 'mep', 'active', 'record_only', 'BPD', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000016', 'nominated_subcontractor', 'other', 'active', 'record_only', 'SVT', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000017', 'domestic_subcontractor', 'facade', 'active', 'record_only', 'GFS', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000018', 'domestic_subcontractor', 'other', 'active', 'record_only', 'TW', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000019', 'supplier', NULL, 'active', 'record_only', 'TES', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000020', 'supplier', NULL, 'active', 'record_only', 'SST', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000021', 'supplier', NULL, 'active', 'record_only', 'CBTT', false),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000022', 'testing_lab', NULL, 'active', 'record_only', 'TCMT', false);
INSERT INTO project_stage_transitions
  (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind, evidence_id)
VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   'appointment', 'construction', 'opening',
   'Joined the platform while the works were under construction.', 'contract', gen_random_uuid());

CREATE TEMPORARY TABLE demo_person (subject text, display_name text, organisation_id uuid)
  ON COMMIT DROP;
INSERT INTO demo_person VALUES
  ('70000000-0000-4000-8000-000000000002', 'Anouk Farouk', '30000000-0000-4000-8000-000000000002'),
  ('70000000-0000-4000-8000-000000000003', 'Dina Karlsson', '30000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000004', 'Faris Delacroix', '30000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000005', 'Nadia Voss', '30000000-0000-4000-8000-000000000003');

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
  FROM (VALUES
    ('70000000-0000-4000-8000-000000000002', 'resident_engineer'),
    ('70000000-0000-4000-8000-000000000002', 'consultant_document_controller'),
    ('70000000-0000-4000-8000-000000000003', 'contractor_document_controller'),
    ('70000000-0000-4000-8000-000000000004', 'project_manager'),
    ('70000000-0000-4000-8000-000000000005', 'developer_representative')
  ) AS given(subject, role_key);

INSERT INTO wbs_nodes
  (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, sort_order, path,
   depth, created_by, updated_by)
SELECT n.id::uuid, '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', n.parent::uuid, n.node_type, n.code, n.name_en,
       n.name_ar, n.sort_order, n.path, n.depth,
       '70000000-0000-4000-8000-000000000003', '70000000-0000-4000-8000-000000000003'
  FROM (VALUES
    ('40000000-0000-4000-8000-000000000001', NULL, 'project', 'LH', 'Larkspur Heights Tower',
     'برج لاركسبور هايتس', 1, '/LH', 0),
    ('40000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 'package', 'SUB', 'Substructure and piling',
     'الأساسات والخوازيق', 1, '/LH/SUB', 1),
    ('40000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001', 'package', 'STR', 'Superstructure',
     'الهيكل الإنشائي', 2, '/LH/STR', 1),
    ('40000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000001', 'package', 'FAC', 'Facade and glazing',
     'الواجهات والزجاج', 3, '/LH/FAC', 1),
    ('40000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001', 'package', 'BLK', 'Blockwork and plaster',
     'الطوب واللياسة', 4, '/LH/BLK', 1),
    ('40000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000001', 'package', 'MEP', 'MEP first fix',
     'التمديدات الكهروميكانيكية', 5, '/LH/MEP', 1),
    ('40000000-0000-4000-8000-000000000007', '40000000-0000-4000-8000-000000000001', 'package', 'CEI', 'Ceilings and partitions',
     'الأسقف والقواطع', 6, '/LH/CEI', 1),
    ('40000000-0000-4000-8000-000000000008', '40000000-0000-4000-8000-000000000001', 'package', 'ELV', 'Security and CCTV',
     'الأمن وكاميرات المراقبة', 7, '/LH/ELV', 1),
    ('40000000-0000-4000-8000-000000000009', '40000000-0000-4000-8000-000000000001', 'package', 'FIN', 'Internal finishes',
     'التشطيبات الداخلية', 8, '/LH/FIN', 1),
    ('40000000-0000-4000-8000-000000000010', '40000000-0000-4000-8000-000000000001', 'package', 'EXT', 'External works and landscaping',
     'الأعمال الخارجية وتنسيق الموقع', 9, '/LH/EXT', 1)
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
    ('50000000-0000-4000-8000-000000000001', NULL, 'building', 'TWR', 'Tower',
     'البرج', 1, '/TWR', 0),
    ('50000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 'floor', 'B1', 'Basement 1',
     'القبو الأول', 1, '/TWR/B1', 1),
    ('50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000001', 'floor', 'GF', 'Ground floor',
     'الطابق الأرضي', 2, '/TWR/GF', 1),
    ('50000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000001', 'floor', 'PD', 'Podium',
     'منصة المواقف', 3, '/TWR/PD', 1),
    ('50000000-0000-4000-8000-000000000005', '50000000-0000-4000-8000-000000000001', 'floor', 'L01', 'Level 1',
     'الطابق 1', 4, '/TWR/L01', 1),
    ('50000000-0000-4000-8000-000000000006', '50000000-0000-4000-8000-000000000001', 'floor', 'L02', 'Level 2',
     'الطابق 2', 5, '/TWR/L02', 1),
    ('50000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-000000000001', 'floor', 'L03', 'Level 3',
     'الطابق 3', 6, '/TWR/L03', 1),
    ('50000000-0000-4000-8000-000000000008', '50000000-0000-4000-8000-000000000001', 'floor', 'L04', 'Level 4',
     'الطابق 4', 7, '/TWR/L04', 1),
    ('50000000-0000-4000-8000-000000000009', '50000000-0000-4000-8000-000000000001', 'floor', 'L05', 'Level 5',
     'الطابق 5', 8, '/TWR/L05', 1),
    ('50000000-0000-4000-8000-000000000010', '50000000-0000-4000-8000-000000000001', 'floor', 'L06', 'Level 6',
     'الطابق 6', 9, '/TWR/L06', 1),
    ('50000000-0000-4000-8000-000000000011', '50000000-0000-4000-8000-000000000001', 'floor', 'L07', 'Level 7',
     'الطابق 7', 10, '/TWR/L07', 1),
    ('50000000-0000-4000-8000-000000000012', '50000000-0000-4000-8000-000000000001', 'floor', 'L08', 'Level 8',
     'الطابق 8', 11, '/TWR/L08', 1),
    ('50000000-0000-4000-8000-000000000013', '50000000-0000-4000-8000-000000000001', 'floor', 'L09', 'Level 9',
     'الطابق 9', 12, '/TWR/L09', 1),
    ('50000000-0000-4000-8000-000000000014', '50000000-0000-4000-8000-000000000001', 'floor', 'L10', 'Level 10',
     'الطابق 10', 13, '/TWR/L10', 1),
    ('50000000-0000-4000-8000-000000000015', '50000000-0000-4000-8000-000000000001', 'floor', 'RF', 'Roof',
     'السطح', 14, '/TWR/RF', 1)
  ) AS n(id, parent, node_type, code, name_en, name_ar, sort_order, path, depth)
 ORDER BY n.depth;

-- Deferred constraint triggers run now, while the rows they read are still visible to them.
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ DECLARE item regclass;
BEGIN
  FOR item IN SELECT relation FROM demo_forced LOOP
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', item);
  END LOOP;
END $$;
COMMIT;
