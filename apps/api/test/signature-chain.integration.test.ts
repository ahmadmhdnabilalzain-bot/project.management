import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { grtSignatureEvent } from '../src/modules/signatures/signature-evidence.schema.js';
import { listSignatures } from '../src/modules/signatures/signature-read.repository.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import {
  postgres,
  harness,
  key,
  hex,
  RECORD_TYPE,
  newRecord,
  sign,
  signedOnce,
  refusal,
  count,
  supersede,
  askChallenge,
  consume,
  useSignatureDatabase,
} from './support/signature-database.js';
import { buildEvidence, createSealKey, storeEvidence } from './support/signature-evidence.js';
import { actor, IDS, inScope } from './support/workflow-harness.js';

/** Challenges, the chain of a record, superseding, and what a reader gets. */
useSignatureDatabase();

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

  it('holds two replacements on one record apart, also from two connections', async () => {
    const recordId = await newRecord();
    const at = (seconds: number) => new Date(Date.now() - 60_000 + seconds * 1000);
    const first = await sign({ recordId, signedAt: at(1) });
    const second = await sign({ recordId, signedAt: at(2), previous: first.evidenceSha256 });
    const third = await sign({ recordId, signedAt: at(3), previous: second.evidenceSha256 });
    const written = Promise.withResolvers<undefined>();
    const commit = Promise.withResolvers<undefined>();
    const insert = (tx: TenantTransaction, replaced: string, by: string) =>
      tx.execute(sql`insert into grt_signature_supersession
        (id, tenant_id, project_id, signature_event_id, record_type, record_id,
         superseded_by_event_id)
        values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, ${replaced}, ${RECORD_TYPE},
          ${recordId}, ${by})`);

    const holding = inScope(harness, actor.reviewer, async (tx) => {
      await insert(tx, second.eventId, third.eventId);
      written.resolve(undefined);
      await commit.promise;
    });
    await written.promise;
    const waiting = refusal(
      inScope(harness, actor.reviewer, (tx) => insert(tx, first.eventId, second.eventId)),
    );
    await new Promise((done) => setTimeout(done, 200));
    commit.resolve(undefined);
    await holding;

    expect(await waiting).toMatch(/signature_replacement_superseded/);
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
