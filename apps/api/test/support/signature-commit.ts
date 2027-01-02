import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll } from 'vitest';
import type { Authentication, SignableRecord } from '../../src/modules/signatures/ports.js';
import { ChallengeService } from '../../src/modules/signatures/services/challenge.service.js';
import {
  type CommitDependencies,
  CommitService,
} from '../../src/modules/signatures/services/commit.service.js';
import { SignableRecords } from '../../src/modules/signatures/services/signable-records.js';
import { SignatureKeys } from '../../src/modules/signatures/signature-keys.js';
import {
  columnKeyFrom,
  loadStoredSignature,
} from '../../src/modules/signatures/signature-verify.repository.js';
import type { AcrLevel } from '../../src/platform/authz/step-up.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { ColumnEncryption } from '../../src/platform/crypto/column-encryption.js';
import { DevelopmentKeyPort } from '../../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../../src/platform/crypto/person-data-keys.js';
import { createCapturingLogger } from './capturing-logger.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  seedWorld,
} from './workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './workflow-postgres.js';
import { verifyStored } from '../../src/modules/signatures/domain/verify-stored.js';

export let postgres: WorkflowPostgres;
export let harness: Harness;
export let sealKeys: SignatureKeys;
export const stored = new Map<string, SignableRecord>();
export const logger = createCapturingLogger().logger;
export const keyPort = new DevelopmentKeyPort(new Uint8Array(32).fill(5));
export const personKeys = new PersonDataKeys(keyPort, new DrizzlePersonDataKeyStore(), logger);
export const audit = new AuditWriter();
export const records = new SignableRecords();
records.register({
  recordType: 'submittal',
  recordClass: 'GRT',
  revocationApprovals: 1,
  load: (_tx, { recordId }) => Promise.resolve(stored.get(recordId)),
});

export const signer = {
  tenantId: IDS.tenantA,
  userId: IDS.userReviewer,
  organisationId: IDS.orgConsultant,
  sidHash: 'f'.repeat(64),
};
export const scope = { projectId: IDS.projectA1, signer };

export const dependencies = (change: Partial<CommitDependencies> = {}): CommitDependencies => ({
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

/** A database with one seal key and the world of the workflow tests. */
export function useCommitDatabase(): void {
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
}

export async function newRecord(): Promise<SignableRecord> {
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

export const challengeFor = (record: SignableRecord, from: SignableRecords = records) =>
  inScope(harness, actor.reviewer, (tx) =>
    new ChallengeService({ records: from, audit, logger }).create(tx, scope, {
      recordType: record.recordType,
      recordId: record.recordId,
      stepId: null,
      intentCode: 'approve_record',
      expectedVersion: record.rowVersion,
      outcome: null,
      commentSha256: null,
    }),
  );

/** A sign-in as `StepUpCheck` reports it, with its event in the audit chain unless told not to. */
export async function signedIn(
  options: {
    at?: Date;
    inChain?: boolean;
    userId?: string;
    acr?: Authentication['acr'];
    action?: string;
  } = {},
): Promise<Authentication> {
  const eventId = randomUUID();
  if (options.inChain !== false) {
    await harness.database.withTenant(IDS.tenantA, (tx) =>
      audit.record(tx, {
        actorType: 'user',
        actorId: options.userId ?? signer.userId,
        action: options.action ?? 'auth.stepup.reauthenticated',
        recordType: 'auth_event',
        recordId: eventId,
      }),
    );
  }
  return {
    authTime: options.at ?? new Date(),
    acr: options.acr ?? 'pm-mfa',
    amr: [],
    issuerClass: 'platform',
    sidHash: signer.sidHash,
    eventId,
    identity: { issuer: 'https://idp.example.test/realms/pm', subject: 'subject-0001' },
  };
}

export async function commit(
  challengeId: string,
  options: {
    authentication?: Authentication;
    change?: Partial<CommitDependencies>;
    sidHash?: string;
    projectId?: string;
    minimumAcr?: AcrLevel;
    channel?: 'web_bff' | 'mobile_bearer';
    /** The step the request decides, which the challenge must be for. */
    stepId?: string;
    /** Seconds the transaction is already open when the commit starts. */
    openFor?: number;
  } = {},
) {
  const authentication = options.authentication ?? (await signedIn());
  return inScope(harness, actor.reviewer, async (tx) => {
    if (options.openFor) await tx.execute(sql`select pg_sleep(${options.openFor})`);
    const service = new CommitService(dependencies(options.change));
    const signature = await service.commit(
      tx,
      {
        projectId: options.projectId ?? scope.projectId,
        signer: { ...signer, sidHash: options.sidHash ?? signer.sidHash },
      },
      {
        challengeId,
        localeShown: 'en',
        mark: { kind: 'none', sha256: null },
        minimumAcr: options.minimumAcr ?? 'pm-password',
        stepId: options.stepId ?? null,
        outcome: null,
        commentSha256: null,
        permission: 'submittal:approve',
        client: {
          channel: options.channel ?? 'web_bff',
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
    );
    await service.recordAudit(tx, signer.userId, signature);
    return signature;
  });
}

export const verdictOf = (signatureId: string) =>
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

export const count = async (sql: string, values: unknown[]): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ n: number }>(sql, values);
  return rows[0]?.n ?? 0;
};
export const eventsOf = (recordId: string) =>
  count('select count(*)::int as n from grt_signature_event where record_id = $1', [recordId]);
export const consumed = (challengeId: string) =>
  count(
    'select count(*)::int as n from grt_signature_challenge where id = $1 and consumed_at is not null',
    [challengeId],
  );
