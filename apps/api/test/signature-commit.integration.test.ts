import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyStored } from '../src/modules/signatures/domain/verify-stored.js';
import type { Authentication, SignableRecord } from '../src/modules/signatures/ports.js';
import { ChallengeService } from '../src/modules/signatures/services/challenge.service.js';
import {
  type CommitDependencies,
  CommitService,
} from '../src/modules/signatures/services/commit.service.js';
import { SignableRecords } from '../src/modules/signatures/services/signable-records.js';
import { SignatureKeys } from '../src/modules/signatures/signature-keys.js';
import {
  columnKeyFrom,
  loadStoredSignature,
} from '../src/modules/signatures/signature-verify.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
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

/** Committing a signature: one transaction that writes evidence which then verifies on its own. */
let postgres: WorkflowPostgres;
let harness: Harness;
let sealKeys: SignatureKeys;
const stored = new Map<string, SignableRecord>();
const logger = createCapturingLogger().logger;
const keyPort = new DevelopmentKeyPort(new Uint8Array(32).fill(5));
const personKeys = new PersonDataKeys(keyPort, new DrizzlePersonDataKeyStore(), logger);
const audit = new AuditWriter();
const records = new SignableRecords();
records.register({
  recordType: 'submittal',
  load: (_tx, { recordId }) => Promise.resolve(stored.get(recordId)),
});

const signer = {
  tenantId: IDS.tenantA,
  userId: IDS.userReviewer,
  organisationId: IDS.orgConsultant,
  sidHash: 'f'.repeat(64),
};
const scope = { projectId: IDS.projectA1, signer };

const dependencies = (change: Partial<CommitDependencies> = {}): CommitDependencies => ({
  records,
  signers: {
    describe: () =>
      Promise.resolve({
        idpIssuer: 'https://idp.example.test/realms/pm',
        idpSub: 'subject-0001',
        roleKey: 'resident_engineer',
        name: { nameEn: 'Test Signer', nameAr: null, jobTitle: 'Resident Engineer' },
      }),
  },
  sealKeys,
  sealer: keyPort,
  personKeys,
  columns: new ColumnEncryption(personKeys, logger),
  audit,
  logger,
  ...change,
});

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  sealKeys = new SignatureKeys({
    database: harness.database,
    keyPort,
    audit,
    now: () => new Date(),
    logger,
  });
  await sealKeys.ensureActive(IDS.tenantA);
});

afterAll(async () => {
  await postgres.stop();
});

async function newRecord(): Promise<SignableRecord> {
  const recordId = randomUUID();
  await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  const record: SignableRecord = {
    recordType: 'submittal',
    recordId,
    ref: 'SUB-0012',
    projectId: IDS.projectA1,
    rowVersion: 4,
    snapshot: Uint8Array.from([1, 2, 3]),
    snapshotSchemaVersion: 1,
    attachments: [],
    fullyVisible: true,
    context: { workflowInstanceId: null, stepId: null, cycle: null, outcome: null },
    intents: ['approve_record'],
  };
  stored.set(recordId, record);
  return record;
}

const challengeFor = (record: SignableRecord) =>
  inScope(harness, actor.reviewer, (tx) =>
    new ChallengeService({ records, audit, logger }).create(tx, scope, {
      recordType: 'submittal',
      recordId: record.recordId,
      stepId: null,
      intentCode: 'approve_record',
      expectedVersion: record.rowVersion,
    }),
  );

/** A sign-in as `StepUpCheck` reports it, with its event in the audit chain unless told not to. */
async function signedIn(
  options: { at?: Date; inChain?: boolean; userId?: string } = {},
): Promise<Authentication> {
  const eventId = randomUUID();
  if (options.inChain !== false) {
    await harness.database.withTenant(IDS.tenantA, (tx) =>
      audit.record(tx, {
        actorType: 'user',
        actorId: options.userId ?? signer.userId,
        action: 'auth.stepup.reauthenticated',
        recordType: 'auth_event',
        recordId: eventId,
      }),
    );
  }
  return {
    authTime: options.at ?? new Date(),
    acr: 'pm-mfa',
    amr: [],
    issuerClass: 'platform',
    sidHash: signer.sidHash,
    eventId,
  };
}

async function commit(
  challengeId: string,
  options: {
    authentication?: Authentication;
    change?: Partial<CommitDependencies>;
    sidHash?: string;
  } = {},
) {
  const authentication = options.authentication ?? (await signedIn());
  return inScope(harness, actor.reviewer, (tx) =>
    new CommitService(dependencies(options.change)).commit(
      tx,
      { ...scope, signer: { ...signer, sidHash: options.sidHash ?? signer.sidHash } },
      {
        challengeId,
        localeShown: 'en',
        mark: { kind: 'none', sha256: null },
        minimumAcr: 'pm-password',
        client: {
          channel: 'web_bff',
          appVersion: '1.0.0',
          platformClass: 'desktop',
          browserFamily: 'chromium',
          osFamily: 'linux',
          address: '203.0.113.77',
          installId: 'install-1',
          deviceTime: new Date(),
          geo: null,
        },
      },
      authentication,
    ),
  );
}

const verdictOf = (signatureId: string) =>
  inScope(harness, actor.reviewer, async (tx) => {
    const found = await loadStoredSignature(tx, signatureId);
    if (!found) throw new Error('evidence not found');
    return verifyStored(found, {
      organisationId: signer.organisationId,
      columnKey: columnKeyFrom(personKeys, tx),
      requirement: { levelMin: 'basic', acrMin: 'pm-password' },
      attachments: { status: 'ok', value: { blobSha256: {}, currentDocumentVersionIds: [] } },
      anchor: { status: 'ok', value: 'match' },
      rendition: { status: 'ok', value: null },
      verifiedAt: new Date().toISOString(),
    });
  });

const count = async (sql: string, values: unknown[]): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ n: number }>(sql, values);
  return rows[0]?.n ?? 0;
};
const eventsOf = (recordId: string) =>
  count('select count(*)::int as n from grt_signature_event where record_id = $1', [recordId]);
const consumed = (challengeId: string) =>
  count(
    'select count(*)::int as n from grt_signature_challenge where id = $1 and consumed_at is not null',
    [challengeId],
  );

describe('committing a signature', () => {
  it('writes evidence that verifies from the database alone and uses up the challenge', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    const authentication = await signedIn();

    const signature = await commit(challengeId, { authentication });

    await expect(verdictOf(signature.id)).resolves.toMatchObject({
      verdict: 'valid',
      findings: [],
    });
    expect(await consumed(challengeId)).toBe(1);
    const { rows } = await postgres.adminPool.query(
      `select e.step_up_event_id, e.challenge_id, d.ip_trunc, d.sid_hash
         from grt_signature_event e join prv_signature_detail d on d.signature_event_id = e.id
        where e.id = $1`,
      [signature.id],
    );
    expect(rows[0]).toEqual({
      step_up_event_id: authentication.eventId,
      challenge_id: challengeId,
      ip_trunc: '203.0.113.0/24',
      sid_hash: signer.sidHash,
    });
    expect(
      await count(
        `select count(*)::int as n from audit_event
          where action = 'signature.created' and record_id = $1`,
        [record.recordId],
      ),
    ).toBe(1);
  });

  it('chains the next signature of the record, strictly later', async () => {
    const record = await newRecord();
    const first = await commit((await challengeFor(record)).challengeId);
    const second = await commit((await challengeFor(record)).challengeId);

    expect(second.signedAt.getTime()).toBeGreaterThan(first.signedAt.getTime());
    await expect(verdictOf(second.id)).resolves.toMatchObject({ verdict: 'valid', findings: [] });
  });

  it('moves a signature past one that is dated a little ahead, and does not refuse it', async () => {
    const record = await newRecord();
    const ahead = new Date(Date.now() + 3_000);
    const first = await commit((await challengeFor(record)).challengeId, {
      change: { clock: () => Promise.resolve(ahead) },
    });

    const second = await commit((await challengeFor(record)).challengeId);

    expect(second.signedAt.getTime()).toBe(first.signedAt.getTime() + 1);
  });

  it('refuses a challenge a second time', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    await commit(challengeId);

    await expect(commit(challengeId)).rejects.toMatchObject({
      code: 'SIGNATURE_CHALLENGE_USED',
      status: 422,
    });
    expect(await eventsOf(record.recordId)).toBe(1);
  });

  it('refuses an expired challenge', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);

    await expect(
      commit(challengeId, {
        change: { clock: () => Promise.resolve(new Date(Date.now() + 301_000)) },
      }),
    ).rejects.toMatchObject({ code: 'SIGNATURE_CHALLENGE_EXPIRED', status: 422 });
  });

  it('does not know a challenge of another session, or one that does not exist', async () => {
    const { challengeId } = await challengeFor(await newRecord());

    await expect(commit(challengeId, { sidHash: 'e'.repeat(64) })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(commit(randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a record that changed since the challenge', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    stored.set(record.recordId, { ...record, rowVersion: 5 });

    await expect(commit(challengeId)).rejects.toMatchObject({ code: 'STALE_VERSION' });
    expect(await consumed(challengeId)).toBe(0);
  });

  it.each([
    ['older than five minutes', { at: new Date(Date.now() - 301_000) }],
    ['with no event in the audit chain', { inChain: false }],
    ["whose event is another person's", { userId: IDS.userReviewer2 }],
  ])('asks to sign in again for a sign-in %s', async (_name, options) => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    const authentication = await signedIn(options);

    await expect(commit(challengeId, { authentication })).rejects.toMatchObject({
      code: 'STEP_UP_REQUIRED',
      status: 401,
    });
    expect(await eventsOf(record.recordId)).toBe(0);
  });

  it('records nothing when the key store cannot seal', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    const down = { sign: () => Promise.reject(new Error('the key store does not answer')) };

    await expect(commit(challengeId, { change: { sealer: down } })).rejects.toMatchObject({
      code: 'SIGNATURE_KEY_UNAVAILABLE',
      status: 503,
    });
    expect(await eventsOf(record.recordId)).toBe(0);
    expect(await consumed(challengeId)).toBe(0);
  });
});
