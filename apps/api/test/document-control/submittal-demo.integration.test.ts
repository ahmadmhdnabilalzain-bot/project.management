import { randomUUID } from 'node:crypto';
import type { DemoSheet } from '../../src/modules/document-control/demo-sheets.js';
import { appoint } from '../support/appoint.js';
import { makeCopyIn } from '../support/made-copies.js';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorkPackage } from '../support/work-package.js';
import { parse } from 'yaml';
import {
  DEMO_SUBMITTALS,
  type DemoPerson,
  seedDemoSubmittals,
} from '../../src/modules/document-control/submittals/demo-seed.js';
import { SubmittalDraftService } from '../../src/modules/document-control/submittals/submittal-draft.service.js';
import { SubmittalFileRepository } from '../../src/modules/document-control/submittals/submittal-file.repository.js';
import { SubmittalFileService } from '../../src/modules/document-control/submittals/submittal-file.service.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  actors,
  engine,
  fixture,
  service,
  silent,
  startSubmitFixtureWithoutChain,
} from './submittal-submit.fixture.js';

interface YamlSubmittal {
  id: string;
  kind: string;
  title: string;
  status: string;
  review_code: string | null;
  subcontractor_company: string | null;
  register_only?: boolean;
}

const yaml = parse(
  readFileSync(
    new URL('../../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml', import.meta.url),
    'utf8',
  ),
) as { submittals: YamlSubmittal[] };

/** Appointed by the demo's main contractor, which submits: it names no other (L-061). */
const OWN_SUBCONTRACTORS = [
  'dom-glasswing-facade',
  'dom-meadowlark-ceilings',
  'dom-tidemark-wp',
  'nsc-skyhollow-lifts',
];

/**
 * What the module cannot produce yet: method statements, the incomplete return, the developer's
 * approval and the acknowledgement of code B.
 */
const NOT_YET = ['sub-001', 'sub-004', 'sub-008', 'sub-009'];
/** A closed record with code A is what an approved one is today. */
const TARGETS: Record<string, string> = {
  submitted: 'contractor_check',
  contractor_check: 'contractor_check',
  in_review: 'in_review',
  review_a: 'A',
  review_b: 'B',
  review_c: 'C',
  review_d: 'D',
  closed_approved: 'A',
};

let wbsNode: string;

beforeAll(async () => {
  await startSubmitFixtureWithoutChain();
  await appoint(fixture.postgres.adminPool, IDS.contractor, IDS.subcontractor);
  wbsNode = await seedWorkPackage(
    (text, values) => fixture.postgres.adminPool.query(text, values),
    { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: actors.engineer.userId },
  );
});

afterAll(async () => {
  await fixture.stop();
});

/** The sheet the seed named for each file it attached, `null` where it named none. */
const attached: (string | null)[] = [];

/** Stands in for the upload and the scan. */
async function attachFile(
  tx: TenantTransaction,
  person: DemoPerson,
  revisionId: string,
  sheet: DemoSheet | undefined,
): Promise<string> {
  attached.push(sheet?.file ?? null);
  const id = randomUUID();
  await tx.execute(sql`
    insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
      uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
      storage_key)
    values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, 'submittal_revision', ${revisionId},
      ${person.organisationId}, ${person.userId}, ${sheet?.file ?? 'file.pdf'}, 'application/pdf', 2048,
      ${`test/protected-${id}`})`);
  await tx.execute(
    sql`update grt_attachments set status = 'quarantined', sha256 = ${'a'.repeat(64)}
        where id = ${id}`,
  );
  await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${id}`);
  await makeCopyIn(tx, { attachmentId: id, revisionId, userId: person.userId });
  return id;
}

function seed(): Promise<void> {
  const repository = new SubmittalRepository();
  const drafts = new SubmittalDraftService(
    fixture.database,
    repository,
    fixture.grants,
    new AuditWriter(),
    { now: () => new Date() },
    silent,
    engine,
  );
  const person = (name: 'engineer' | 'checker' | 'resident') => actors[name];
  return seedDemoSubmittals(
    {
      database: fixture.database,
      repository,
      drafts,
      files: new SubmittalFileService(
        drafts,
        new SubmittalFileRepository(),
        { discard: () => Promise.resolve() },
        new AuditWriter(),
      ),
      submit: service,
      engine,
    },
    {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      preparer: person('engineer'),
      checker: person('checker'),
      reviewer: person('resident'),
      organisationIds: new Map(
        DEMO_SUBMITTALS.flatMap(({ subcontractorCompany }) =>
          subcontractorCompany === null ? [] : [[subcontractorCompany, IDS.subcontractor] as const],
        ),
      ),
      wbsNodeId: wbsNode,
      attachFile,
    },
  );
}

const stored = async () => {
  const { rows } = await fixture.postgres.adminPool.query<{
    title_en: string;
    state: string;
    code: string | null;
    steps: number;
    open_step: string | null;
  }>(
    `select r.title_en, r.state, count(s.id)::int as steps,
            max(s.step_key) filter (where w.status = 'open') as open_step,
            (array_agg(s.code_letter) filter (where s.step_key = 'consultantReview'))[1] as code
       from submittal_revisions r
       left join submittal_review_steps s on s.submittal_revision_id = r.id
       left join workflow_step_all w on w.id = s.workflow_step_id
      group by r.id order by r.title_en`,
  );
  return rows;
};

/** State, review code and the step still open. */
const STANDS: Record<string, [string, string | null, string | null]> = {
  contractor_check: ['in_review', null, 'contractorCheck'],
  in_review: ['in_review', null, 'consultantReview'],
  A: ['approved', 'A', null],
  B: ['approved_with_comments', 'B', null],
  C: ['returned', 'C', null],
  D: ['rejected', 'D', null],
};

describe('the demo submittals', () => {
  it('are the records of the seed file that the module can produce', () => {
    const expected = yaml.submittals
      .filter(({ id, register_only }) => register_only !== true && !NOT_YET.includes(id))
      .map(({ id, kind, title, status, subcontractor_company }) => ({
        key: id,
        kind: kind === 'MAS' ? 'mas' : kind,
        titleEn: title,
        subcontractorCompany: OWN_SUBCONTRACTORS.includes(subcontractor_company ?? '')
          ? subcontractor_company
          : null,
        target: TARGETS[status],
      }));
    const fromCode = DEMO_SUBMITTALS.map(
      ({ key, kind, titleEn, subcontractorCompany, target }) => ({
        key,
        kind,
        titleEn,
        subcontractorCompany,
        target,
      }),
    );

    expect(fromCode).toEqual(expected);
  });

  it('stand where the seed file puts them, and a second run adds nothing', async () => {
    await seed();
    // The three shop drawings have their sheet; a material submittal has two files and no sheet.
    // The answered reviews are seeded first, so their sheets are attached first.
    expect(attached.filter((file) => file !== null)).toEqual([
      'STR-SD-101-C.pdf',
      'ARC-SD-502-A.pdf',
      'ARC-SD-501-A.pdf',
    ]);
    const materials = DEMO_SUBMITTALS.filter(({ kind }) => kind === 'mas').length;
    expect(attached.filter((file) => file === null)).toHaveLength(2 * materials);
    const named = await fixture.postgres.adminPool.query<{ title_en: string }>(
      `select title_en from submittal_revisions where subcontractor_org_id = $1 order by title_en`,
      [IDS.subcontractor],
    );
    expect(named.rows.map((row) => row.title_en)).toEqual(
      DEMO_SUBMITTALS.filter((demo) => demo.subcontractorCompany !== null)
        .map((demo) => demo.titleEn)
        .sort((left, right) => left.localeCompare(right)),
    );
    const first = await stored();
    await seed();

    expect(await stored()).toEqual(first);
    expect(
      first.map(({ title_en, state, code, open_step }) => [title_en, state, code, open_step]),
    ).toEqual(
      DEMO_SUBMITTALS.map(({ titleEn, target }) => [titleEn, ...(STANDS[target] ?? [])]).sort(
        (a, b) => String(a[0]).localeCompare(String(b[0])),
      ),
    );
    // Two versions, the second run adding none: the past reviews under a chain that asked for no
    // signature, published by a person, then the product's own.
    const { rows } = await fixture.postgres.adminPool.query(
      `select version, published_by is not null as by_a_person
         from workflow_template_version order by version`,
    );
    expect(rows).toEqual([
      { version: 1, by_a_person: true },
      { version: 2, by_a_person: false },
    ]);
    // It enters the whole example through the product, twice.
  }, 120_000);

  it('asks a signature of what is still open and invents none for what was answered', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ version: number; state: string }>(
      `select i.template_version as version, r.state
         from submittal_revisions r
         join workflow_instance_all i on i.id = r.workflow_instance_id`,
    );
    for (const row of rows) {
      expect(row.version, row.state).toBe(row.state === 'in_review' ? 2 : 1);
    }
    const { rows: signed } = await fixture.postgres.adminPool.query(
      `select count(*)::int as n from grt_signature_event`,
    );
    expect(signed).toEqual([{ n: 0 }]);
  });
});
