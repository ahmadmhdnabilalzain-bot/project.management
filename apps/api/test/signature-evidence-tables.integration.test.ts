import { randomUUID } from 'node:crypto';
import { hashChannelFields, parseEnvelope, verifySignature } from '@pm/signature-core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  channelFieldsOf,
  storedColumnBytes,
} from '../src/modules/signatures/domain/evidence-bytes.js';
import {
  grtSignatureEvent,
  grtSignedSubject,
} from '../src/modules/signatures/signature-evidence.schema.js';
import { prvSignatureDetail } from '../src/modules/signatures/signature-detail.schema.js';
import {
  listSignatures,
  loadSignatureDetail,
  loadSignatureEvidence,
} from '../src/modules/signatures/signature-read.repository.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { createCapturingLogger } from './support/capturing-logger.js';
import {
  buildEvidence,
  createSealKey,
  type Evidence,
  type EvidenceOptions,
  HMAC_KEY,
  storeEvidence,
} from './support/signature-evidence.js';
import {
  actor,
  type ActorContext,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/** What the database itself refuses about signature evidence, and what it lets be proven. */
let postgres: WorkflowPostgres;
let harness: Harness;

const key = createSealKey('kid-1');
const hex = 'a'.repeat(64);
const RECORD_TYPE = 'submittal';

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

/** A record the consultant and the contractor both hold. */
async function newRecord(): Promise<string> {
  const recordId = randomUUID();
  await grant(postgres, RECORD_TYPE, recordId, IDS.orgConsultant);
  await grant(postgres, RECORD_TYPE, recordId, IDS.orgContractor);
  return recordId;
}

async function sign(
  options: Omit<EvidenceOptions, 'key'>,
  who: ActorContext = actor.reviewer,
): Promise<Evidence> {
  const evidence = await buildEvidence({ key, ...options });
  await inScope(harness, who, (tx) => storeEvidence(tx, evidence));
  return evidence;
}

const signedOnce = async () => sign({ recordId: await newRecord() });

/** The database error behind a failed statement, or an empty string when it succeeded. */
async function refusal(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return '';
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    return (cause as Error).message;
  }
}

const count = (who: ActorContext, table: string, recordId: string) =>
  inScope(harness, who, async (tx) => {
    const result = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)} where record_id = ${recordId}`,
    );
    return result.rows[0]?.n;
  });

const supersede = (who: ActorContext, recordId: string, eventId: string, byEventId: string) =>
  inScope(harness, who, (tx) =>
    tx.execute(sql`insert into grt_signature_supersession
      (id, tenant_id, project_id, signature_event_id, record_type, record_id,
       superseded_by_event_id, at)
      values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, ${eventId}, ${RECORD_TYPE},
        ${recordId}, ${byEventId}, '2001-01-01T00:00:00Z')`),
  );

async function askChallenge(
  recordId: string,
  change: { orgId?: string; sid?: string; expiresIn?: string; createdAt?: string } = {},
) {
  const id = randomUUID();
  await inScope(harness, actor.reviewer, (tx) =>
    tx.execute(sql`insert into grt_signature_challenge
      (id, tenant_id, project_id, record_type, record_id, user_id, org_id, sid_hash,
       expected_version, subject_sha256, context, intent_code, intent_version, expires_at,
       created_at)
      values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${RECORD_TYPE}, ${recordId},
        ${IDS.userReviewer}, ${change.orgId ?? IDS.orgConsultant}, ${change.sid ?? hex}, 1,
        ${hex}, '{}', 'approve_record', 1,
        clock_timestamp() + ${change.expiresIn ?? '5 minutes'}::interval,
        ${change.createdAt ?? '2001-01-01T00:00:00Z'})`),
  );
  return id;
}

/** Consumes a challenge as `who`; the number of rows that changed. */
const consume = (who: ActorContext, id: string) =>
  inScope(harness, who, async (tx) => {
    const result = await tx.execute(
      sql`update grt_signature_challenge set consumed_at = now(),
          consumed_by_event_id = ${randomUUID()} where id = ${id}`,
    );
    return result.rowCount;
  });

const EVIDENCE_TABLES = [
  'grt_signed_subject',
  'grt_signature_event',
  'grt_signature_supersession',
  'prv_signature_detail',
] as const;

describe('a stored signature', () => {
  it('can be verified from the database alone, chain and private columns included', async () => {
    const recordId = await newRecord();
    const first = await sign({ recordId });
    const second = await sign({ recordId, previous: first.evidenceSha256 });

    const read = await inScope(harness, actor.reviewer, async (tx) => ({
      first: await loadSignatureEvidence(tx, first.eventId),
      second: await loadSignatureEvidence(tx, second.eventId),
      detail: await loadSignatureDetail(tx, second.eventId),
    }));
    if (!read.first || !read.second || !read.detail) throw new Error('evidence not found');

    const json = (bytes: Buffer) => JSON.parse(bytes.toString('utf8')) as unknown;
    const input = {
      statement: json(read.second.statement),
      statementSha256: read.second.statementSha256,
      envelope: json(read.second.envelope),
      evidenceSha256: read.second.evidenceSha256,
      sealSignature: read.second.sealSignature,
      requirement: { levelMin: 'basic', acrMin: 'pm-password' },
      lifecycle: { revokedAt: null, supersededBySignatureId: null },
      columns: {
        status: 'ok',
        value: { hmacKey: HMAC_KEY, storedBytes: storedColumnBytes(read.detail) },
      },
      key: {
        status: 'ok',
        value: {
          kid: key.kid,
          publicKey: key.jwk,
          status: 'active',
          retiredAt: null,
          compromisedAt: null,
        },
      },
      chain: { status: 'ok', value: [{ envelope: json(read.first.envelope) }] },
      subjectSnapshot: { status: 'ok', value: read.detail.snapshot },
      attachments: { status: 'ok', value: { blobSha256: {}, currentDocumentVersionIds: [] } },
      anchor: { status: 'ok', value: 'match' },
      rendition: { status: 'ok', value: null },
      verifiedAt: new Date().toISOString(),
    } as const;

    expect(verifySignature(input)).toMatchObject({ verdict: 'valid', findings: [] });
    expect(parseEnvelope(input.envelope).channelSha256).toBe(
      hashChannelFields(channelFieldsOf(read.detail)),
    );

    const altered = Buffer.from(read.detail.snapshot);
    altered[0] = (altered[0] ?? 0) ^ 1;
    expect(
      verifySignature({ ...input, subjectSnapshot: { status: 'ok', value: altered } }).verdict,
    ).toBe('invalid');
    const changed = Buffer.from(read.second.statement);
    changed[changed.indexOf('SUB-0012')] = 'X'.charCodeAt(0);
    expect(verifySignature({ ...input, statement: json(changed) }).verdict).toBe('invalid');
  });

  it('keeps its column checks after the data key that made them is rotated', async () => {
    const keys = new PersonDataKeys(
      new DevelopmentKeyPort(new Uint8Array(32).fill(5)),
      new DrizzlePersonDataKeyStore(),
      createCapturingLogger().logger,
    );
    const made = await harness.database.withTenant(IDS.tenantA, (tx) =>
      keys.forSubject(tx, IDS.userReviewer),
    );
    const signature = await sign({ recordId: await newRecord(), hmac: made });
    await harness.database.withTenant(IDS.tenantA, (tx) => keys.rotate(tx, IDS.userReviewer));

    const detail = await inScope(harness, actor.reviewer, (tx) =>
      loadSignatureDetail(tx, signature.eventId),
    );
    const again = await harness.database.withTenant(IDS.tenantA, (tx) =>
      keys.byKeyId(tx, detail?.columnsHmacKeyId ?? '', IDS.userReviewer),
    );
    expect(Buffer.from(again.keyMaterial)).toEqual(Buffer.from(made.keyMaterial));
  });

  it.each([
    ['another statement than its hash', { statement: Buffer.from('{}') }, 'statement_digest'],
    ['another envelope than its hash', { envelope: Buffer.from('{}') }, 'evidence_digest|envelope'],
    ['another key than its envelope names', { sealKid: 'other' }, 'envelope_columns'],
    [
      'another predecessor than its envelope names',
      { previousEvidenceSha256: hex },
      'envelope_columns|previous',
    ],
    ['a level of authentication outside the list', { acr: 'pm-none' }, 'event_acr'],
    ['a mark without its image hash', { markKind: 'drawn' }, 'mark_digest'],
    ['an image hash without a mark', { markSha256: hex }, 'mark_digest'],
    ['a seal of the wrong length', { sealSignature: Buffer.alloc(8) }, 'event_seal'],
  ] as const)('is refused with %s', async (_name, tamper, constraint) => {
    const run = sign({ recordId: await newRecord(), tamper });
    expect(await refusal(run)).toMatch(new RegExp(constraint));
  });

  it('is not stored without its private detail', async () => {
    const recordId = await newRecord();
    const evidence = await buildEvidence({ key, recordId });
    const run = inScope(harness, actor.reviewer, async (tx) => {
      await tx.insert(grtSignedSubject).values(evidence.subject);
      await tx.insert(grtSignatureEvent).values(evidence.event);
    });
    expect(await refusal(run)).toMatch(/signature_detail_required/);
  });
});

describe('who sees and writes it', () => {
  it('is seen by the holders of the record and no one else', async () => {
    const { event } = await signedOnce();
    const recordId = event.recordId;
    for (const table of ['grt_signature_event', 'grt_signed_subject']) {
      expect(await count(actor.reviewer, table, recordId)).toBe(1);
      expect(await count(actor.author, table, recordId)).toBe(1);
      expect(await count(actor.client, table, recordId)).toBe(0);
    }
  });

  it('keeps the device, the session, the name and the content to the signer', async () => {
    const { eventId, event } = await signedOnce();
    expect(await count(actor.reviewer, 'prv_signature_detail', event.recordId)).toBe(1);
    expect(await count(actor.author, 'prv_signature_detail', event.recordId)).toBe(0);
    const theirs = await inScope(harness, actor.author, (tx) => loadSignatureDetail(tx, eventId));
    expect(theirs).toBeUndefined();
    const shared = await postgres.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_name in ('grt_signature_event', 'grt_signed_subject')`,
    );
    const names = shared.rows.map((row) => row.column_name);
    for (const name of [
      'sid_hash',
      'ip_trunc',
      'ip_enc',
      'geo_enc',
      'ua_class',
      'app_version',
      'channel',
      'install_id_hmac',
      'device_time',
      'signer_snapshot_enc',
      'snapshot',
      'idp_sub',
    ]) {
      expect(names, name).not.toContain(name);
    }
  });

  it('gives no one a way to add a private detail to another company signature', async () => {
    const recordId = await newRecord();
    const mine = await signedOnce();
    const other = await buildEvidence({ key, recordId });
    const run = inScope(harness, actor.author, (tx) =>
      tx.insert(prvSignatureDetail).values({
        ...other.detail,
        recordId: mine.event.recordId,
        signatureEventId: mine.eventId,
        ownerOrgId: IDS.orgContractor,
      }),
    );
    expect(await refusal(run)).toMatch(/row-level security/);
  });

  it('cannot be written by a company that holds no grant', async () => {
    const run = sign({ recordId: await newRecord() }, actor.client);
    expect(await refusal(run)).toMatch(/row-level security/);
  });

  it('signs and asks only in its own name', async () => {
    const recordId = await newRecord();
    const event = sign({ recordId, signerOrganisationId: IDS.orgContractor });
    expect(await refusal(event)).toMatch(/row-level security/);
    const challenge = askChallenge(recordId, { orgId: IDS.orgContractor });
    expect(await refusal(challenge)).toMatch(/row-level security/);
  });
});

describe('append-only', () => {
  it.each(EVIDENCE_TABLES)('refuses a change, a delete and a truncate of %s', async (table) => {
    const recordId = await newRecord();
    const first = await sign({ recordId });
    const second = await sign({ recordId, previous: first.evidenceSha256 });
    await supersede(actor.reviewer, recordId, first.eventId, second.eventId);
    for (const statement of [
      `update ${table} set tenant_id = tenant_id`,
      `delete from ${table}`,
      `truncate ${table} cascade`,
    ]) {
      expect(await refusal(postgres.adminPool.query(statement))).toMatch(/append-only/);
      const asRuntime = inScope(harness, actor.reviewer, (tx) => tx.execute(sql.raw(statement)));
      expect(await refusal(asRuntime)).toMatch(/permission denied/);
    }
  });

  it('holds in a replication session too: every trigger is enabled always', async () => {
    const { rows } = await postgres.adminPool.query<{ name: string; enabled: string }>(
      `select t.tgname as name, t.tgenabled as enabled from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
        where not t.tgisinternal and c.relname like any (array['grt\\_sign%', 'prv\\_signature%'])
          and t.tgname not like 'grt\\_originator%'`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(rows.filter((row) => row.enabled !== 'A')).toEqual([]);
  });
});

describe('a challenge', () => {
  it('is private to the company that asked for it', async () => {
    const recordId = await newRecord();
    const id = await askChallenge(recordId);
    expect(await count(actor.reviewer, 'grt_signature_challenge', recordId)).toBe(1);
    expect(await count(actor.author, 'grt_signature_challenge', recordId)).toBe(0);
    expect(await consume(actor.author, id)).toBe(0);
  });

  it('is consumed once and stays consumed', async () => {
    const id = await askChallenge(await newRecord());
    expect(await consume(actor.reviewer, id)).toBe(1);
    expect(await refusal(consume(actor.reviewer, id))).toMatch(/already consumed/);
    const owner = postgres.adminPool.query(
      'update grt_signature_challenge set consumed_at = now() where id = $1',
      [id],
    );
    expect(await refusal(owner)).toMatch(/already consumed/);
  });

  it('cannot be consumed once it has expired', async () => {
    const id = await askChallenge(await newRecord(), { expiresIn: '20 milliseconds' });
    await new Promise((done) => setTimeout(done, 40));
    expect(await refusal(consume(actor.reviewer, id))).toMatch(/expired/);
  });

  it('takes its creation time from the database and lasts ten minutes at most', async () => {
    const long = askChallenge(await newRecord(), { expiresIn: '11 minutes' });
    expect(await refusal(long)).toMatch(/challenge_lifetime/);
    const forged = askChallenge(await newRecord(), {
      expiresIn: '1 day',
      createdAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(await refusal(forged)).toMatch(/challenge_lifetime/);
  });

  it('holds only a hash of the session', async () => {
    const run = askChallenge(await newRecord(), { sid: 'the-session-id' });
    expect(await refusal(run)).toMatch(/challenge_sid/);
  });

  it('has a consuming event whenever it is consumed', async () => {
    const id = await askChallenge(await newRecord());
    const half = inScope(harness, actor.reviewer, (tx) =>
      tx.execute(sql`update grt_signature_challenge set consumed_at = now() where id = ${id}`),
    );
    expect(await refusal(half)).toMatch(/challenge_consumed/);
  });

  it('makes one event only, also from two connections at once', async () => {
    const challengeId = randomUUID();
    const records = [await newRecord(), await newRecord()];
    const results = await Promise.all(
      records.map((recordId) => refusal(sign({ recordId, challengeId }))),
    );
    expect(results.filter((message) => message === '')).toHaveLength(1);
    expect(results.join('')).toMatch(/grt_signature_event_challenge_uq/);
  });
});

describe('the chain', () => {
  it('starts once', async () => {
    const recordId = await newRecord();
    await sign({ recordId });
    const again = sign({ recordId, snapshot: 'other' });
    expect(await refusal(again)).toMatch(/grt_signature_event_chain_uq/);
  });

  it('cannot point at a signature that does not exist yet, also within one insert', async () => {
    const recordId = await newRecord();
    const nothing = sign({ recordId, previous: hex });
    expect(await refusal(nothing)).toMatch(/signature_previous_missing/);

    // Its predecessor comes later in the same statement: a foreign key alone would accept that.
    const before = await buildEvidence({ key, recordId });
    const after = await buildEvidence({ key, recordId, previous: before.evidenceSha256 });
    const backwards = inScope(harness, actor.reviewer, (tx) =>
      tx.insert(grtSignatureEvent).values([after.event, before.event]),
    );
    expect(await refusal(backwards)).toMatch(/signature_previous_missing/);
  });

  it('keeps a signature with its subject', async () => {
    const recordId = await newRecord();
    const run = sign({ recordId, tamper: { subjectId: randomUUID() } });
    expect(await refusal(run)).toMatch(/grt_signature_event_subject_fk/);
  });

  it('cannot name a seal key that does not exist', async () => {
    const evidence = await buildEvidence({
      key: createSealKey('no-such-key'),
      recordId: await newRecord(),
    });
    const run = inScope(harness, actor.reviewer, (tx) => storeEvidence(tx, evidence));
    expect(await refusal(run)).toMatch(/grt_signature_event_seal_key_fk/);
  });
});

describe('superseding a signature', () => {
  /** Two signatures of the consultant and one of the contractor, on one record. */
  async function chain() {
    const recordId = await newRecord();
    const at = (seconds: number) => new Date(Date.now() - 60_000 + seconds * 1000);
    const first = await sign({ recordId, signedAt: at(1) });
    const second = await sign({ recordId, signedAt: at(2), previous: first.evidenceSha256 });
    const theirs = await sign(
      {
        recordId,
        signedAt: at(3),
        previous: second.evidenceSha256,
        signerOrganisationId: IDS.orgContractor,
        signerUserId: IDS.userAuthor,
      },
      actor.author,
    );
    return { recordId, first: first.eventId, second: second.eventId, theirs: theirs.eventId };
  }

  it('is recorded with the database time', async () => {
    const { recordId, first, second } = await chain();
    await supersede(actor.reviewer, recordId, first, second);
    const { rows } = await postgres.adminPool.query<{ at: Date }>(
      'select at from grt_signature_supersession where signature_event_id = $1',
      [first],
    );
    expect(Date.now() - (rows[0]?.at.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it('is refused unless both signatures are the acting company own', async () => {
    const { recordId, first, second, theirs } = await chain();
    for (const [who, replaced, replacement] of [
      [actor.author, first, second],
      [actor.reviewer, first, theirs],
      [actor.author, first, theirs],
    ] as const) {
      const run = supersede(who, recordId, replaced, replacement);
      expect(await refusal(run)).toMatch(/row-level security/);
    }
    expect(await count(actor.reviewer, 'grt_signature_supersession', recordId)).toBe(0);
  });

  it('happens once, and only by a later signature that still stands', async () => {
    const recordId = await newRecord();
    const at = (seconds: number) => new Date(Date.now() - 60_000 + seconds * 1000);
    const first = await sign({ recordId, signedAt: at(1) });
    const second = await sign({ recordId, signedAt: at(2), previous: first.evidenceSha256 });
    const third = await sign({ recordId, signedAt: at(3), previous: second.evidenceSha256 });

    const earlier = supersede(actor.reviewer, recordId, second.eventId, first.eventId);
    expect(await refusal(earlier)).toMatch(/signature_replacement_not_later/);
    await supersede(actor.reviewer, recordId, second.eventId, third.eventId);
    const twice = supersede(actor.reviewer, recordId, second.eventId, third.eventId);
    expect(await refusal(twice)).toMatch(/grt_signature_supersession_once_uq/);
    const gone = supersede(actor.reviewer, recordId, first.eventId, second.eventId);
    expect(await refusal(gone)).toMatch(/signature_replacement_superseded/);
  });

  it('cannot say that a signature replaced itself, or name one that does not exist', async () => {
    const { recordId, first } = await chain();
    const self = supersede(actor.reviewer, recordId, first, first);
    expect(await refusal(self)).toMatch(/not_later|not_itself/);
    const missing = postgres.adminPool.query(
      `insert into grt_signature_supersession
         (id, tenant_id, project_id, signature_event_id, record_type, record_id,
          superseded_by_event_id)
       values ($1, $2, $3, $4, $5, $6, $1)`,
      [randomUUID(), IDS.tenantA, IDS.projectA1, first, RECORD_TYPE, recordId],
    );
    expect(await refusal(missing)).toMatch(/grt_signature_supersession_replacement_fk/);
  });
});

describe('what a reader of a signature gets', () => {
  it('says who signed, for which company, when and what', async () => {
    const signature = await signedOnce();

    const signatures = await inScope(harness, actor.author, (tx) =>
      listSignatures(tx, { recordType: RECORD_TYPE, recordId: signature.event.recordId }),
    );

    expect(signatures).toEqual([
      {
        signatureId: signature.eventId,
        kind: 'signature',
        level: 'basic',
        recordType: RECORD_TYPE,
        recordId: signature.event.recordId,
        signerUserId: IDS.userReviewer,
        signerOrganisationId: IDS.orgConsultant,
        roleKey: 'resident_engineer',
        actingForUserId: null,
        intentCode: 'approve_record',
        intentVersion: signature.event.intentVersion,
        signedAt: signature.event.signedAt,
        statementSha256: signature.event.statementSha256,
        evidenceSha256: signature.evidenceSha256,
        supersededById: null,
      },
    ]);
    const sent = JSON.stringify(signatures);
    for (const name of ['ip', 'sid', 'geo', 'userAgent', 'installId', 'deviceTime', 'idpSub']) {
      expect(sent, name).not.toContain(`"${name}`);
    }
  });
});
