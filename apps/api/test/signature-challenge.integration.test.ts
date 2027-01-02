import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SignableRecord } from '../src/modules/signatures/ports.js';
import { ChallengeService } from '../src/modules/signatures/services/challenge.service.js';
import { SignableRecords } from '../src/modules/signatures/services/signable-records.js';
import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../src/platform/errors/domain-error.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { createCapturingLogger } from './support/capturing-logger.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/** Asking to sign: what the signer is shown is fixed, and only for a record they may sign. */
let postgres: WorkflowPostgres;
let harness: Harness;
let service: ChallengeService;
const stored = new Map<string, SignableRecord>();

const signer = {
  tenantId: IDS.tenantA,
  userId: IDS.userReviewer,
  organisationId: IDS.orgConsultant,
  sidHash: 'f'.repeat(64),
};
const scope = { projectId: IDS.projectA1 };

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  const records = new SignableRecords();
  records.register({
    recordType: 'submittal',
    recordClass: 'GRT',
    revocationApprovals: 1,
    load: (_tx, { recordId }) => Promise.resolve(stored.get(recordId)),
  });
  service = new ChallengeService({
    records,
    audit: new AuditWriter(),
    logger: createCapturingLogger().logger,
  });
});

afterAll(async () => {
  await postgres.stop();
});

async function newRecord(change: Partial<SignableRecord> = {}): Promise<SignableRecord> {
  const recordId = randomUUID();
  await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  const record: SignableRecord = {
    recordType: 'submittal',
    recordId,
    ref: 'SUB-0012',
    projectId: IDS.projectA1,
    rowVersion: 4,
    snapshot: Uint8Array.from([1]),
    snapshotSchemaVersion: 1,
    attachments: [],
    fullyVisible: true,
    context: { workflowInstanceId: null, stepId: null, cycle: null, outcome: null },
    intents: ['approve_record'],
    ...change,
  };
  stored.set(recordId, record);
  return record;
}

const ask = (recordId: string, change: Record<string, unknown> = {}) =>
  inScope(harness, actor.reviewer, (tx) =>
    service.create(
      tx,
      { ...scope, signer },
      {
        recordType: 'submittal',
        recordId,
        stepId: null,
        intentCode: 'approve_record',
        outcome: null,
        commentSha256: null,
        expectedVersion: 4,
        ...change,
      },
    ),
  );

describe('asking for a signature challenge', () => {
  it('stores what was shown, for this person, company and session, for five minutes', async () => {
    const record = await newRecord();
    const before = Date.now();

    const issued = await ask(record.recordId);

    expect(issued.intent).toMatchObject({
      code: 'approve_record',
      textEn: expect.any(String) as string,
    });
    expect(issued.ref).toBe('SUB-0012');
    expect(issued.expiresAt.getTime() - before).toBeGreaterThan(290_000);
    expect(issued.expiresAt.getTime() - before).toBeLessThan(310_000);
    const { rows } = await postgres.adminPool.query(
      `select user_id, org_id, sid_hash, record_id, expected_version::int, subject_sha256,
              intent_code, consumed_at from grt_signature_challenge where id = $1`,
      [issued.challengeId],
    );
    expect(rows[0]).toEqual({
      user_id: signer.userId,
      org_id: signer.organisationId,
      sid_hash: signer.sidHash,
      record_id: record.recordId,
      expected_version: 4,
      subject_sha256: issued.subjectSha256,
      intent_code: 'approve_record',
      consumed_at: null,
    });
  });

  it('writes an audit event that holds no more than ids', async () => {
    const record = await newRecord();
    const issued = await ask(record.recordId);
    const { rows } = await postgres.adminPool.query(
      `select action, actor_id, record_type from audit_event where record_id = $1`,
      [record.recordId],
    );
    expect(rows).toEqual([
      { action: 'signature.challenge_created', actor_id: signer.userId, record_type: 'submittal' },
    ]);
    expect(issued.challengeId).toBeTruthy();
  });

  it.each([
    ['a record of an unknown type', {}, { recordType: 'letter' }, 'REFERENCE_INVALID'],
    ['a record the company does not see', {}, { recordId: randomUUID() }, 'REFERENCE_INVALID'],
    ['a record of another project', { projectId: IDS.projectA2 }, {}, 'REFERENCE_INVALID'],
    ['an old version', {}, { expectedVersion: 3 }, 'STALE_VERSION'],
    [
      'a record whose files are still being prepared',
      { intents: [], unready: new DomainError(PROBLEM_CODES.validationFailed, 422, 'Not yet.') },
      {},
      'VALIDATION_FAILED',
    ],
    ['an act the record does not accept', {}, { intentCode: 'certify' }, 'REFERENCE_INVALID'],
    ['a record seen in part', { fullyVisible: false }, {}, 'SIGNATURE_SUBJECT_NOT_VISIBLE'],
  ])('refuses %s', async (_name, record, request, code) => {
    const { recordId } = await newRecord(record);
    await expect(ask(recordId, request)).rejects.toMatchObject({ code });
    const { rows } = await postgres.adminPool.query(
      'select 1 from grt_signature_challenge where record_id = $1',
      [recordId],
    );
    expect(rows).toEqual([]);
  });

  const file = {
    documentVersionId: '33333333-3333-4333-8333-333333333333',
    sha256: 'a'.repeat(64),
    role: 'submittal_file',
  };

  it.each([
    ['an empty snapshot', { snapshot: new Uint8Array() }, 'snapshot'],
    ['a snapshot over a megabyte', { snapshot: new Uint8Array(1_048_577) }, 'snapshot'],
    ['more files than a statement lists', { attachments: Array(1001).fill(file) }, 'attachments'],
    ['a file without a real hash', { attachments: [{ ...file, sha256: 'x' }] }, 'sha256'],
    ['a reference too long to print', { ref: 'R'.repeat(129) }, 'ref'],
    [
      'a workflow position that is no key',
      { context: { workflowInstanceId: 'w', stepId: null, cycle: 0, outcome: 'Not A Key' } },
      'workflowInstanceId',
    ],
  ])('stops before the signer signs in again on %s', async (_name, change, field) => {
    const { recordId } = await newRecord(change);
    await expect(ask(recordId)).rejects.toThrow(new RegExp(`cannot be signed: .*${field}`));
    const { rows } = await postgres.adminPool.query(
      'select 1 from grt_signature_challenge where record_id = $1',
      [recordId],
    );
    expect(rows).toEqual([]);
  });

  it('takes a snapshot of exactly a megabyte', async () => {
    const { recordId } = await newRecord({ snapshot: new Uint8Array(1_048_576) });
    await expect(ask(recordId)).resolves.toMatchObject({ ref: 'SUB-0012' });
  });

  it('has one port per record type', () => {
    const records = new SignableRecords();
    const port = {
      recordType: 'submittal',
      recordClass: 'GRT' as const,
      revocationApprovals: 1 as const,
      load: () => Promise.resolve(undefined),
    };
    records.register(port);
    expect(() => {
      records.register({ ...port });
    }).toThrow(/already has/);
    expect(records.find('submittal')).toBe(port);
  });

  it('cannot be made for a record the company holds no grant on', async () => {
    const record = await newRecord();
    const hidden = { ...record, recordId: randomUUID() };
    stored.set(hidden.recordId, hidden);
    await expect(ask(hidden.recordId)).rejects.toThrow();
    const { rows } = await postgres.adminPool.query(
      'select 1 from grt_signature_challenge where record_id = $1',
      [hidden.recordId],
    );
    expect(rows).toEqual([]);
  });
});
