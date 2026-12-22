import { randomUUID } from 'node:crypto';
import { getTableColumns } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SEALED_COLUMNS,
  UNSEALED_COLUMNS,
} from '../src/modules/signatures/domain/sealed-columns.js';
import {
  type StoredSignature,
  type VerifyContext,
  verifyStored,
} from '../src/modules/signatures/domain/verify-stored.js';
import { prvSignatureDetail } from '../src/modules/signatures/signature-detail.schema.js';
import {
  grtSignatureEvent,
  grtSignedSubject,
} from '../src/modules/signatures/signature-evidence.schema.js';
import {
  columnKeyFrom,
  loadStoredSignature,
} from '../src/modules/signatures/signature-verify.repository.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import type { KeyPort } from '../src/platform/crypto/key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { createCapturingLogger } from './support/capturing-logger.js';
import {
  buildEvidence,
  createSealKey,
  type EvidenceOptions,
  storeEvidence,
} from './support/signature-evidence.js';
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

/** A stored signature is proven from the database alone, and every stored value counts. */
let postgres: WorkflowPostgres;
let harness: Harness;

const key = createSealKey('kid-1');
const keyPort = new DevelopmentKeyPort(new Uint8Array(32).fill(5));
const keysOver = (port: KeyPort) =>
  new PersonDataKeys(port, new DrizzlePersonDataKeyStore(), createCapturingLogger().logger);
const keys = keysOver(keyPort);

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await postgres.adminPool.query(
    `insert into signature_key (tenant_id, purpose, epoch, kid, alg, public_key, provider_ref)
     values ($1, 'signature.seal', 1, $2, 'EdDSA', $3, 'development')`,
    [IDS.tenantA, key.kid, key.publicKeyX],
  );
});

afterAll(async () => {
  await postgres.stop();
});

/** Two chained signatures of the consultant, under `userId`'s data key; returns the second. */
async function chained(userId: string = IDS.userReviewer) {
  const recordId = randomUUID();
  await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  await grant(postgres, 'submittal', recordId, IDS.orgContractor);
  const hmac = await harness.database.withTenant(IDS.tenantA, (tx) => keys.forSubject(tx, userId));
  const sign = async (options: Partial<EvidenceOptions>) => {
    const evidence = await buildEvidence({
      key,
      recordId,
      hmac,
      signerUserId: userId,
      ...options,
    });
    await inScope(harness, actor.reviewer, (tx) => storeEvidence(tx, evidence));
    return evidence;
  };
  const first = await sign({ signedAt: new Date(Date.now() - 1000) });
  const second = await sign({ previous: first.evidenceSha256 });
  return { id: second.eventId, hmac };
}

async function verify(
  id: string,
  options: {
    who?: typeof actor.reviewer | typeof actor.author;
    keys?: PersonDataKeys;
    change?: (stored: StoredSignature) => StoredSignature;
  } = {},
) {
  const who = options.who ?? actor.reviewer;
  return inScope(harness, who, async (tx) => {
    const stored = await loadStoredSignature(tx, id);
    if (!stored) throw new Error('evidence not found');
    const context: VerifyContext = {
      organisationId: who.organisationId,
      columnKey: columnKeyFrom(options.keys ?? keys, tx),
      requirement: { levelMin: 'basic', acrMin: 'pm-password' },
      attachments: { status: 'ok', value: { blobSha256: {}, currentDocumentVersionIds: [] } },
      anchor: { status: 'ok', value: 'match' },
      rendition: { status: 'ok', value: null },
      verifiedAt: new Date().toISOString(),
    };
    return verifyStored(options.change?.(stored) ?? stored, context);
  });
}

/** Any other value of the same kind. */
function altered(value: unknown, column: string): unknown {
  if (value === null) return column === 'geoEncrypted' ? Buffer.from('somewhere') : 'something';
  if (Buffer.isBuffer(value)) {
    const copy = Buffer.from(value);
    copy[copy.length - 2] = (copy[copy.length - 2] ?? 0) ^ 1;
    return copy;
  }
  if (value instanceof Date) return new Date(value.getTime() + 1);
  if (typeof value === 'number') return value + 1;
  if (typeof value === 'object') return [value];
  const text = value as string;
  return `${text.slice(0, -1)}${text.endsWith('1') ? '2' : '1'}`;
}

/** What nothing can check: the platform's own row ids, which no document and no other row names. */
const UNCHECKED = ['event.challengeId', 'detail.id'];

const COLUMNS = (
  [
    ['event', grtSignatureEvent],
    ['subject', grtSignedSubject],
    ['detail', prvSignatureDetail],
  ] as const
).flatMap(([row, table]) =>
  Object.keys(getTableColumns(table)).map((column) => ({ name: `${row}.${column}`, row, column })),
);

describe('verifying a stored signature', () => {
  let signature: { id: string };

  beforeAll(async () => {
    signature = await chained();
  });

  it('says valid, from the database alone, for the second link of a chain', async () => {
    await expect(verify(signature.id)).resolves.toMatchObject({ verdict: 'valid', findings: [] });
  });

  it.each(COLUMNS.filter(({ name }) => !UNCHECKED.includes(name)))(
    'does not say valid when $name is altered',
    async ({ row, column }) => {
      const result = await verify(signature.id, {
        change: (stored) => {
          const values = stored[row] as unknown as Record<string, unknown>;
          return { ...stored, [row]: { ...values, [column]: altered(values[column], column) } };
        },
      });
      expect(result.verdict).not.toBe('valid');
      expect(result.findings.length).toBeGreaterThan(0);
    },
  );

  it('has decided for every column of an event whether a sealed field says it', () => {
    const decided = [...SEALED_COLUMNS.map(({ column }) => column), ...UNSEALED_COLUMNS];
    expect(decided.sort()).toEqual(Object.keys(getTableColumns(grtSignatureEvent)).sort());
  });

  it('cannot say when the signer has no private row, and does not call it withheld', async () => {
    const result = await verify(signature.id, {
      change: (stored) => ({ ...stored, detail: undefined }),
    });
    expect(result.verdict).toBe('indeterminate');
    expect(result.findings.map((finding) => finding.code)).not.toContain(
      'PRIVATE_DETAILS_NOT_SHOWN',
    );
  });

  it.each([
    ['signer', 'actingForUserId', 'event.actingForUserId'],
    ['mark', 'sha256', 'event.markSha256'],
  ])('notices a statement that lacks %s.%s', async (object, field, column) => {
    const result = await verify(signature.id, {
      change: (stored) => {
        const statement = JSON.parse(stored.event.statement.toString()) as Record<string, object>;
        Reflect.deleteProperty(statement[object] ?? {}, field);
        const bytes = Buffer.from(JSON.stringify(statement));
        return { ...stored, event: { ...stored.event, statement: bytes } };
      },
    });
    const mismatch = result.findings.find((finding) => finding.code === 'COLUMN_MISMATCH');
    expect(mismatch?.detail).toContain(column);
  });

  it('notices a changed link earlier in the chain, and a replacement', async () => {
    const broken = await verify(signature.id, {
      change: (stored) => ({ ...stored, earlierEnvelopes: [] }),
    });
    expect(broken.verdict).toBe('invalid');
    const replaced = await verify(signature.id, {
      change: (stored) => ({ ...stored, supersededById: randomUUID() }),
    });
    expect(replaced.verdict).toBe('superseded');
  });

  it('lets another holder verify the event, the envelope and the seal', async () => {
    await expect(verify(signature.id, { who: actor.author })).resolves.toMatchObject({
      verdict: 'valid',
      findings: [{ code: 'PRIVATE_DETAILS_NOT_SHOWN', severity: 'informational' }],
    });
  });

  it('keeps the column checks after the data key is rotated', async () => {
    const own = await chained(IDS.userAuthor);
    await harness.database.withTenant(IDS.tenantA, (tx) => keys.rotate(tx, IDS.userAuthor));
    await expect(verify(own.id)).resolves.toMatchObject({ verdict: 'valid', findings: [] });
  });

  it('stays valid after the signer is erased, and says that the details are gone', async () => {
    const own = await chained(IDS.userClient);
    await harness.database.withTenant(IDS.tenantA, (tx) => keys.destroy(tx, IDS.userClient));
    await expect(verify(own.id)).resolves.toMatchObject({
      verdict: 'valid',
      findings: [{ code: 'PRIVATE_DETAILS_ERASED', severity: 'informational' }],
    });
  });

  it('cannot say when the key is unreachable or unknown', async () => {
    const unreachable = keysOver(new DevelopmentKeyPort(new Uint8Array(32).fill(6)));
    const result = await verify(signature.id, { keys: unreachable });
    expect(result.verdict).toBe('indeterminate');
    expect(result.findings.map((finding) => finding.code)).not.toContain('PRIVATE_DETAILS_ERASED');
  });
});
