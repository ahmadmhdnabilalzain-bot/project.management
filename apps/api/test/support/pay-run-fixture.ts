import type { PayLine } from '@pm/payroll';
import { eq } from 'drizzle-orm';
import {
  type Calculation,
  PayRunError,
  PayRunStore,
  type WorkerLine,
} from '../../src/modules/payroll/index.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { ColumnEncryption } from '../../src/platform/crypto/column-encryption.js';
import { DevelopmentKeyPort } from '../../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../../src/platform/crypto/person-data-keys.js';
import { payRuns } from '../../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { startPersonDocumentFixture, USER_ID } from './person-document-fixture.js';
import { type Appointment, refusal } from './roster-fixture.js';

/** A migrated database with employers, their workers, and the calls on the pay run store. */

export const MAIN: Appointment = { partyType: 'main_contractor' };
export const SUB: Appointment = { partyType: 'domestic_subcontractor', accessMode: 'record_only' };
export const PERMISSION_DENIED = '42501';
export const MONTH = '2027-01';
/** The way a run goes after its calculation. */
export const PATH = ['in_review', 'approved', 'submitted', 'accepted', 'closed'] as const;

const silent = { debug: () => undefined, error: () => undefined, info: () => undefined };
export const keys = new PersonDataKeys(
  new DevelopmentKeyPort(new Uint8Array(32).fill(7)),
  new DrizzlePersonDataKeyStore(),
  silent,
);
const store = new PayRunStore(new ColumnEncryption(keys, silent), new AuditWriter());

export const payLine = (changes: Partial<PayLine> = {}): PayLine => ({
  month: MONTH,
  rulePacks: [{ pack_id: 'ae.labour', version: '1.0.0', content_hash: 'sha256:a' }],
  rulesVerified: false,
  status: 'ready',
  blockers: [],
  warnings: [],
  parts: [
    { code: 'basic', effect: 'earning', fils: 7_654_321 },
    { code: 'overtime_day', effect: 'earning', fils: 12_345, minutes: 90 },
    { code: 'unpaid_time', effect: 'reduction', fils: 500, days: 0.5 },
  ],
  grossFils: 7_666_666,
  deductionFils: 500,
  netFils: 7_666_166,
  ...changes,
});

export const blockedLine = payLine({
  status: 'blocked',
  netFils: null,
  blockers: [{ reason: 'day_missing', date: '2027-01-03' }],
});

export const calculation = (
  lines: readonly WorkerLine[],
  expectedRowVersion: number | null = null,
): Calculation => ({ month: MONTH, lines, expectedRowVersion });

export const linesFor = (workers: { workerId: string }[], line = payLine()): WorkerLine[] =>
  workers.map(({ workerId }) => ({ workerId, line }));

export const reasonOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    if (error instanceof PayRunError) return error.reason;
    throw error;
  }
  return undefined;
};

/** Who the database asks to be named at a step: the approver is never the submitter. */
const WHO: Partial<Record<(typeof PATH)[number], { submittedBy?: string; approvedBy?: string }>> = {
  in_review: { submittedBy: USER_ID },
  approved: { approvedBy: '00000000-0000-4000-8000-000000000002' },
};

export type PayRunFixture = Awaited<ReturnType<typeof startPayRunFixture>>;

export async function startPayRunFixture() {
  const fixture = await startPersonDocumentFixture();

  /** Each case gets a company of its own: one run for each company and month. */
  async function employer(people = 2) {
    const org = await fixture.company(MAIN);
    const workers: { workerId: string; personId: string }[] = [];
    for (let index = 0; index < people; index += 1) {
      const workerId = await fixture.addWorker(org, org);
      const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
        'select id from person_record where worker_id = $1',
        [workerId],
      );
      workers.push({ workerId, personId: rows[0]?.id ?? '' });
    }
    return { org, workers };
  }

  const save = (org: string, input: Calculation) =>
    fixture.asCompany(org, (tx) =>
      store.save(tx, { tenantId: fixture.tenantId, ownerOrgId: org, actorUserId: USER_ID }, input),
    );

  const read = (org: string, owner = org) =>
    fixture.asCompany(org, (tx) => store.read(tx, owner, MONTH));

  const inDatabase = (org: string, work: (tx: TenantTransaction) => Promise<unknown>) =>
    refusal(fixture.asCompany(org, work));

  /** Walks a calculated run to `status`, step by step as the database demands. */
  async function moveTo(runId: string, status: (typeof PATH)[number]) {
    for (const next of PATH.slice(0, PATH.indexOf(status) + 1)) {
      await fixture.admin
        .update(payRuns)
        .set({ status: next, ...WHO[next] })
        .where(eq(payRuns.id, runId));
    }
  }

  return { ...fixture, employer, save, read, inDatabase, moveTo };
}
