import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  companyDocuments,
  documentTypes,
} from '../src/platform/database/schema/index.js';
import {
  type CompanyDocumentFixture,
  startCompanyDocumentFixture,
  USER_ID,
} from './support/company-document-fixture.js';
import { type Appointment, refusal } from './support/roster-fixture.js';

// `company_document` (M11-2a): private to the company that holds it, and its life cycle. Each
// policy, trigger condition, key and grant has a case that fails without it.

const MAIN: Appointment = { partyType: 'main_contractor' };
const SUB: Appointment = { partyType: 'domestic_subcontractor', accessMode: 'record_only' };
const PERMISSION_DENIED = '42501';

let fixture: CompanyDocumentFixture;
let A: string;
let B: string;

beforeAll(async () => {
  fixture = await startCompanyDocumentFixture();
  A = await fixture.company(MAIN);
  B = await fixture.company({ partyType: 'enabling_contractor' });
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const submitted = async (holder = A, company = holder) => {
  const id = await fixture.create(holder, company);
  await fixture.submit(holder, id);
  return id;
};

const renewalOf = (sourceId: string, change = {}) =>
  fixture.create(A, A, { supersedesId: sourceId, ...change });

describe('two companies', () => {
  it('shows a document to its holder and to nobody else', async () => {
    const id = await fixture.create(A);
    const count = (org: string) =>
      fixture.asCompany(org, async (transaction) => {
        const rows = await transaction
          .select()
          .from(companyDocuments)
          .where(eq(companyDocuments.id, id));
        return rows.length;
      });

    expect(await count(A)).toBe(1);
    expect(await count(B)).toBe(0);
    expect(
      await fixture.database.withTenant(fixture.tenantId, async (transaction) => {
        const rows = await transaction.select().from(companyDocuments);
        return rows.length;
      }),
    ).toBe(0);
  });

  it('changes nothing of another company', async () => {
    const id = await fixture.create(A);

    expect(await fixture.change(B, id, { issuer: 'changed' })).toEqual([]);
    expect((await fixture.read(id))?.issuer).toBeNull();
  });

  it('writes no document for another holder', async () => {
    const work = fixture.asCompany(B, (transaction) =>
      transaction.insert(companyDocuments).values(fixture.values(A, A)),
    );

    expect(await refusal(work)).toBe(PERMISSION_DENIED);
  });

  it('shows nothing to another tenant', async () => {
    await fixture.create(A);

    const rows = await fixture.database.withScope(
      { tenantId: randomUUID(), partyOrgId: A },
      (transaction) => transaction.select().from(companyDocuments),
    );

    expect(rows).toEqual([]);
  });
});

describe('who holds a company’s documents', () => {
  it('lets the main contractor hold those of a record-only subcontractor', async () => {
    const sub = await fixture.company(SUB);

    await expect(fixture.create(A, sub)).resolves.toEqual(expect.any(String));
  });

  it.each([
    ['a company that has a login', MAIN],
    ['a company the holder has no project with', { ...SUB, project: 'other' as const }],
  ])('refuses one holder for %s', async (_what, appointment) => {
    const other = await fixture.company(appointment);

    expect(await refusal(fixture.create(A, other))).toBe('company_document_holder_rule');
  });

  it('refuses a holder that is not a main contractor', async () => {
    const sub = await fixture.company(SUB);

    expect(await refusal(fixture.create(B, sub))).toBe('company_document_holder_rule');
  });

  it('refuses a record-only company that would hold its own', async () => {
    const sub = await fixture.company(SUB);

    expect(await refusal(fixture.create(sub))).toBe('company_document_holder_rule');
  });

  it.each([
    ['removed', { status: 'removed' as const }],
    ['deleted', { deleted: true }],
  ])('refuses a main contractor whose appointment is %s', async (_how, gone) => {
    const sub = await fixture.company(SUB);
    const former = await fixture.company({ ...MAIN, ...gone });

    expect(await refusal(fixture.create(former, sub))).toBe('company_document_holder_rule');
  });

  it.each([
    ['removed', { status: 'removed' as const }],
    ['deleted', { deleted: true }],
  ])('refuses a subcontractor whose only shared appointment is %s', async (_how, gone) => {
    // Still record-only and live elsewhere, so only the shared project can refuse it.
    const sub = await fixture.company({ ...SUB, ...gone }, { ...SUB, project: 'other' });

    expect(await refusal(fixture.create(A, sub))).toBe('company_document_holder_rule');
  });

  it.each([
    ['removed', { status: 'removed' as const }],
    ['deleted', { deleted: true }],
  ])('names no project where its appointment is %s', async (_how, gone) => {
    const company = await fixture.company(MAIN, { ...MAIN, ...gone, project: 'other' });

    const work = fixture.create(company, company, { scopeProjectId: fixture.projectIds.other });

    expect(await refusal(work)).toBe('company_document_project');
  });

  it('names only a project the company is on', async () => {
    const project = (name: 'main' | 'other') => ({ scopeProjectId: fixture.projectIds[name] });

    await expect(fixture.create(A, A, project('main'))).resolves.toEqual(expect.any(String));
    expect(await refusal(fixture.create(A, A, project('other')))).toBe(
      'company_document_project',
    );
    const id = await fixture.create(A);
    expect(await refusal(fixture.change(A, id, project('other')))).toBe(
      'company_document_project',
    );
  });

  it('waits for a change of the appointment under way, and then sees it', async () => {
    // A subcontractor can never get a login; a testing lab can.
    const sub = await fixture.company({ partyType: 'testing_lab', accessMode: 'record_only' });
    const changer = await fixture.postgres.adminPool.connect();
    try {
      await changer.query('begin');
      await changer.query("update participants set access_mode = 'user' where organisation_id = $1", [
        sub,
      ]);
      const progress = { settled: false };
      const outcome = refusal(fixture.create(A, sub)).finally(() => (progress.settled = true));
      // Until the write waits on the changed row, or finishes without waiting.
      for (;;) {
        const { rows } = await fixture.postgres.adminPool.query(
          "select 1 from pg_stat_activity where wait_event_type = 'Lock'",
        );
        if (progress.settled || rows.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await changer.query('commit');

      expect(await outcome).toBe('company_document_holder_rule');
    } finally {
      await changer.query('rollback');
      changer.release();
    }
  });
});

describe('the document type', () => {
  it.each(['P-PASSPORT', 'O-VAT', 'O-PERMIT'])('refuses the type %s', async (code) => {
    const work = fixture.create(A, A, { documentTypeId: fixture.typeId(code) });

    expect(await refusal(work)).toBe('company_document_type');
  });

  it('refuses an expiry source other than the type’s', async () => {
    const work = fixture.create(A, A, { expirySource: 'organisation_licence', expiryDate: null });

    expect(await refusal(work)).toBe('company_document_type');
  });

  it('refuses a new document of a type switched off, and still renews one', async () => {
    const source = await submitted();
    const type = eq(documentTypes.id, fixture.typeId('O-CLASS-DM'));
    await fixture.admin.update(documentTypes).set({ active: false }).where(type);
    try {
      expect(await refusal(fixture.create(A))).toBe('company_document_type');
      await expect(renewalOf(source)).resolves.toEqual(expect.any(String));
    } finally {
      await fixture.admin.update(documentTypes).set({ active: true }).where(type);
    }
  });
});

describe('the life cycle', () => {
  it.each([
    ['submitted', { state: 'submitted', submittedBy: USER_ID, submittedAt: new Date() }],
    ['in another state', { state: 'archived' }],
    ['removed already', { deletedAt: new Date() }],
    ['with a submitter', { submittedBy: USER_ID }],
    ['with a submission time', { submittedAt: new Date() }],
  ])('cannot be created %s', async (_how, change) => {
    expect(await refusal(fixture.create(A, A, change))).toBe('company_document_state');
  });

  it('records when it was submitted by the database clock', async () => {
    const id = await fixture.create(A);
    await fixture.change(A, id, {
      state: 'submitted',
      submittedBy: USER_ID,
      submittedAt: new Date('2001-01-01T00:00:00Z'),
    });

    expect((await fixture.read(id))?.submittedAt?.getUTCFullYear()).toBeGreaterThan(2001);
  });

  it('needs a submitter', async () => {
    const id = await fixture.create(A);

    expect(await refusal(fixture.change(A, id, { state: 'submitted' }))).toBe(
      'company_document_submitted_has_submitter',
    );
  });

  it('needs an expiry date to be submitted, when the type has one of its own', async () => {
    const id = await fixture.create(A, A, { expiryDate: null });

    expect(await refusal(fixture.submit(A, id))).toBe('company_document_expiry_required');
  });

  it('submits a trade licence with no date of its own, and refuses one', async () => {
    const trade = { documentTypeId: fixture.typeId('O-TRADE') };
    const id = await fixture.create(A, A, trade);
    await expect(fixture.submit(A, id)).resolves.toHaveLength(1);

    const dated = fixture.create(A, A, { ...trade, expiryDate: '2027-01-01' });
    expect(await refusal(dated)).toBe('company_document_licence_has_no_date');
  });

  it('refuses an expiry before the issue', async () => {
    const work = fixture.create(A, A, { issueDate: '2026-02-01', expiryDate: '2026-01-31' });

    expect(await refusal(work)).toBe('company_document_dates_ordered');
  });

  it('keeps a submitted document as it is, except the issuer', async () => {
    const id = await submitted();

    await expect(fixture.change(A, id, { issuer: 'DM' })).resolves.toHaveLength(1);
    for (const set of [
      { referenceNo: '999-OTHER' },
      { expiryDate: '2030-01-01' },
      { issueDate: '2025-01-01' },
      { scopeProjectId: fixture.projectIds.main },
      { submittedBy: randomUUID() },
      { deletedAt: new Date() },
      { state: 'draft' },
    ]) {
      expect(await refusal(fixture.change(A, id, set))).toBe('company_document_state');
    }
  });

  it('archives a submitted document and then freezes it', async () => {
    const id = await submitted();
    await fixture.change(A, id, { state: 'archived' });

    for (const set of [{ state: 'submitted' }, { issuer: 'DM' }]) {
      expect(await refusal(fixture.change(A, id, set))).toBe('company_document_state');
    }
  });

  it('archives no draft', async () => {
    const id = await fixture.create(A);

    expect(await refusal(fixture.change(A, id, { state: 'archived' }))).toBe(
      'company_document_state',
    );
  });

  it('removes a draft that was never submitted, and nothing afterwards', async () => {
    const id = await fixture.create(A);
    await fixture.change(A, id, { deletedAt: new Date() });

    for (const set of [{ deletedAt: null }, { issuer: 'DM' }]) {
      expect(await refusal(fixture.change(A, id, set))).toBe('company_document_state');
    }
    expect(await refusal(fixture.submit(A, id))).toBe('company_document_state');
  });

  it('is never deleted by the application', async () => {
    const id = await fixture.create(A);
    const work = fixture.asCompany(A, (transaction) =>
      transaction.delete(companyDocuments).where(eq(companyDocuments.id, id)),
    );

    expect(await refusal(work)).toBe(PERMISSION_DENIED);
  });

  it.each([
    'owner_org_id',
    'company_org_id',
    'document_type_id',
    'supersedes_id',
    'expiry_source',
    'is_synthetic',
    'created_by',
    'tenant_id',
  ])('lets the application never change %s', async (column) => {
    const id = await fixture.create(A);
    const work = fixture.asCompany(A, (transaction) =>
      transaction.execute(
        sql`update company_document set ${sql.identifier(column)} = ${sql.identifier(column)}
          where id = ${id}`,
      ),
    );

    expect(await refusal(work)).toBe(PERMISSION_DENIED);
  });
});

describe('renewals', () => {
  it('keeps the old document current until the new one is submitted', async () => {
    const old = await submitted();
    const next = await renewalOf(old);
    expect((await fixture.read(old))?.state).toBe('submitted');

    await fixture.submit(A, next);

    expect((await fixture.read(old))?.state).toBe('superseded');
    expect((await fixture.read(next))?.state).toBe('submitted');
  });

  it('supersedes nothing without a submitted successor', async () => {
    const old = await submitted();
    await renewalOf(old);

    expect(await refusal(fixture.change(A, old, { state: 'superseded' }))).toBe(
      'company_document_state',
    );
  });

  it('renews only a current document', async () => {
    const draft = await fixture.create(A);
    expect(await refusal(renewalOf(draft))).toBe('company_document_not_current');

    const archived = await submitted();
    await fixture.change(A, archived, { state: 'archived' });
    expect(await refusal(renewalOf(archived))).toBe('company_document_not_current');
  });

  it('refuses to submit a renewal of a document archived meanwhile', async () => {
    const old = await submitted();
    const next = await renewalOf(old);
    await fixture.change(A, old, { state: 'archived' });

    expect(await refusal(fixture.submit(A, next))).toBe('company_document_not_current');
    expect((await fixture.read(next))?.state).toBe('draft');
  });

  it('has one renewal open at a time, and another once it is removed', async () => {
    const old = await submitted();
    const first = await renewalOf(old);
    expect(await refusal(renewalOf(old))).toBe('company_document_one_renewal');

    await fixture.change(A, first, { deletedAt: new Date() });

    await expect(renewalOf(old)).resolves.toEqual(expect.any(String));
  });

  it('renews the same type of the same company only', async () => {
    const old = await submitted();
    const sub = await fixture.company(SUB);

    const otherType = renewalOf(old, { documentTypeId: fixture.typeId('O-ISO') });
    expect(await refusal(otherType)).toBe('company_document_not_current');
    const otherCompany = fixture.create(A, sub, { supersedesId: old });
    expect(await refusal(otherCompany)).toBe('company_document_not_current');
  });

  it('does not renew another company’s document', async () => {
    const old = await submitted();

    const work = fixture.create(B, B, { supersedesId: old });

    expect(await refusal(work)).toBe('company_document_not_current');
  });
});
