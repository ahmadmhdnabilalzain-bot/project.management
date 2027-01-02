import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { SignableRecord } from '../src/modules/signatures/ports.js';
import { INTENTS_FOR } from '../src/modules/signatures/services/step-signature-verifier.js';
import {
  findDecisionSignature,
  listSignatures,
  signaturesOnRecord,
} from '../src/modules/signatures/signature-read.repository.js';
import { loadStoredSignature } from '../src/modules/signatures/signature-verify.repository.js';
import {
  audit,
  challengeFor,
  commit,
  dependencies,
  harness,
  logger,
  postgres,
  records,
  scope,
  signedIn,
  stored,
  useCommitDatabase,
} from './support/signature-commit.js';
import { actor, IDS, inScope } from './support/workflow-harness.js';
import { ChallengeService } from '../src/modules/signatures/services/challenge.service.js';

/**
 * A signature on a record every party of the project reads (class WSH): its evidence lives in the
 * unprefixed tables, with no record grant. The private half stays with the signer's company.
 */
useCommitDatabase();

const RECORD_VERSION = 2;
const SNAPSHOT = Uint8Array.from(Buffer.from('a variation'));
/** Challenge 2, signed subject 2, event 6, private detail 3 and supersession 3. */
const TRIGGERS = 16;

records.register({
  recordType: 'variation',
  recordClass: 'WSH',
  load: (_tx, { recordId }) => Promise.resolve(stored.get(recordId)),
});

function newVariation(): SignableRecord {
  const record: SignableRecord = {
    recordType: 'variation',
    recordId: randomUUID(),
    ref: 'VO-0003',
    projectId: IDS.projectA1,
    rowVersion: RECORD_VERSION,
    snapshot: SNAPSHOT,
    snapshotSchemaVersion: 1,
    attachments: [],
    fullyVisible: true,
    context: { workflowInstanceId: null, stepId: null, cycle: null, outcome: null },
    intents: INTENTS_FOR.approved,
  };
  stored.set(record.recordId, record);
  return record;
}

const signOnce = async (record = newVariation()) => {
  const challenge = await challengeFor(record);
  return { record, signature: await commit(challenge.challengeId) };
};

const countIn = async (table: string, recordId: string): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ n: string }>(
    `select count(*) as n from ${table} where record_id = $1`,
    [recordId],
  );
  return Number(rows[0]?.n);
};

const WSH_TABLES = [
  'signature_challenge',
  'signed_subject',
  'signature_event',
  'prv_wsh_signature_detail',
];
const GRT_TABLES = [
  'grt_signature_challenge',
  'grt_signed_subject',
  'grt_signature_event',
  'prv_signature_detail',
];

describe('signing a record every party reads', () => {
  it('keeps its evidence in the project tables and nowhere else', async () => {
    const { record } = await signOnce();
    const counts = (tables: readonly string[]) =>
      Promise.all(tables.map((table) => countIn(table, record.recordId)));
    expect(await counts(WSH_TABLES)).toEqual(WSH_TABLES.map(() => 1));
    expect(await counts(GRT_TABLES)).toEqual(GRT_TABLES.map(() => 0));
  });

  it('chains the next signature to the one before', async () => {
    const { record, signature } = await signOnce();
    const { signature: second } = await signOnce(record);
    const { rows } = await postgres.adminPool.query<{ prev_evidence_sha256: string }>(
      'select prev_evidence_sha256 from signature_event where id = $1',
      [second.id],
    );
    expect(rows[0]?.prev_evidence_sha256).toBe(signature.evidenceSha256);
  });

  it('is read by a company with no grant, without the private half', async () => {
    const { record, signature } = await signOnce();
    const seen = await inScope(harness, actor.client, async (tx) => ({
      list: await listSignatures(tx, record),
      onRecord: await signaturesOnRecord(tx, record),
      decision: await findDecisionSignature(tx, signature.id),
      stored: await loadStoredSignature(tx, signature.id),
    }));
    expect(seen.list.map((row) => row.signatureId)).toEqual([signature.id]);
    expect(seen.onRecord).toHaveLength(1);
    expect(seen.decision?.evidenceSha256).toBe(signature.evidenceSha256);
    expect(seen.stored?.detail).toBeUndefined();
    const own = await inScope(harness, actor.reviewer, (tx) =>
      loadStoredSignature(tx, signature.id),
    );
    expect(own?.detail).toBeDefined();
  });

  const CHANGES = WSH_TABLES.slice(1).flatMap((table) => [
    `update ${table} set tenant_id = tenant_id`,
    `delete from ${table}`,
    `truncate ${table} cascade`,
  ]);

  it.each(CHANGES)('refuses "%s"', async (statement) => {
    await signOnce();
    await expect(postgres.adminPool.query(statement)).rejects.toThrow('append-only');
    const asRuntime = inScope(harness, actor.reviewer, (tx) => tx.execute(sql.raw(statement)));
    const denied = expect.stringContaining('permission denied') as string;
    await expect(asRuntime).rejects.toMatchObject({ cause: { message: denied } });
  });

  it('forces row security and enables every trigger always', async () => {
    const names = [...WSH_TABLES, 'signature_supersession'];
    const forced = await postgres.adminPool.query<{ relname: string }>(
      `select relname from pg_class where relname = any($1) and relrowsecurity and relforcerowsecurity`,
      [names],
    );
    expect(forced.rows).toHaveLength(names.length);
    const triggers = await postgres.adminPool.query<{ name: string; enabled: string }>(
      `select t.tgname as name, t.tgenabled as enabled from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
        where not t.tgisinternal and c.relname = any($1)`,
      [names],
    );
    expect(triggers.rows).toHaveLength(TRIGGERS);
    expect(triggers.rows.filter((row) => row.enabled !== 'A')).toEqual([]);
  });
});

/** Both callers wait here until the second one arrives. */
function meetingPoint() {
  let arrived = 0;
  let open: () => void = () => undefined;
  const both = new Promise<void>((resolve) => (open = resolve));
  return () => {
    arrived += 1;
    if (arrived === 2) open();
    return both;
  };
}

/** A row as JSON, read past row security, so that a test can write a changed copy of it. */
async function rowOf(table: string, column: string, value: string): Promise<object> {
  const { rows } = await postgres.adminPool.query<{ row: object }>(
    `select to_jsonb(t) as row from ${table} t where ${column} = $1`,
    [value],
  );
  if (rows[0] === undefined) throw new Error(`No row in ${table}.`);
  return rows[0].row;
}

/** Writes the row as the company of `who`, through the runtime role. */
const insertAs = (who: typeof actor.client | typeof actor.reviewer, table: string, row: object) =>
  inScope(harness, who, (tx) =>
    tx.execute(
      sql`insert into ${sql.raw(table)}
          select * from jsonb_populate_record(null::${sql.raw(table)}, ${JSON.stringify(row)}::jsonb)`,
    ),
  );

const refusedBy = (message: string) => ({
  cause: { message: expect.stringContaining(message) as string },
});

describe('what the database keeps to the signer’s own company', () => {
  it('lets one of two commits at once sign, and tells the other to read again', async () => {
    const record = newVariation();
    const attempt = async () => ({
      challengeId: (await challengeFor(record)).challengeId,
      authentication: await signedIn(),
    });
    const attempts = [await attempt(), await attempt()];
    const meet = meetingPoint();
    const { signers } = dependencies();
    const change = {
      signers: {
        describe: async (...args: Parameters<typeof signers.describe>) => {
          await meet();
          return signers.describe(...args);
        },
      },
    };

    const results = await Promise.allSettled(
      attempts.map(({ challengeId, authentication }) =>
        commit(challengeId, { authentication, change }),
      ),
    );

    const outcomes = results.map((result) =>
      result.status === 'fulfilled' ? 'signed' : (result.reason as { code: string }).code,
    );
    expect(outcomes.sort()).toEqual(['STALE_VERSION', 'signed']);
    expect(await countIn('signature_event', record.recordId)).toBe(1);
  });

  it('takes a signing request from, and shows it to, that company alone', async () => {
    const record = newVariation();
    const issue = inScope(harness, actor.client, (tx) =>
      new ChallengeService({ records, audit, logger }).create(tx, scope, {
        recordType: record.recordType,
        recordId: record.recordId,
        stepId: null,
        intentCode: 'approve_record',
        expectedVersion: record.rowVersion,
        outcome: null,
        commentSha256: null,
      }),
    );
    await expect(issue).rejects.toMatchObject(refusedBy('row-level security'));

    const { challengeId } = await challengeFor(record);
    // A bare insert: it reads nothing back, so the rule about reading cannot be what refuses it.
    const request = await rowOf('signature_challenge', 'id', challengeId);
    await expect(
      insertAs(actor.client, 'signature_challenge', { ...request, id: randomUUID() }),
    ).rejects.toMatchObject(refusedBy('row-level security'));
    const seenBy = async (who: typeof actor.client | typeof actor.reviewer) => {
      const { rows } = await inScope(harness, who, (tx) =>
        tx.execute(sql`select id from signature_challenge where id = ${challengeId}`),
      );
      return rows.length;
    };
    expect(await seenBy(actor.reviewer)).toBe(1);
    expect(await seenBy(actor.client)).toBe(0);
  });

  it('takes no evidence, and no private detail, written for another company', async () => {
    const { signature } = await signOnce();
    const event = await rowOf('signature_event', 'id', signature.id);
    const detail = await rowOf('prv_wsh_signature_detail', 'signature_event_id', signature.id);

    await expect(
      insertAs(actor.client, 'signature_event', { ...event, id: randomUUID() }),
    ).rejects.toMatchObject(refusedBy('row-level security'));
    const planted = { ...detail, owner_org_id: actor.client.organisationId, id: randomUUID() };
    await expect(insertAs(actor.client, 'prv_wsh_signature_detail', planted)).rejects.toMatchObject(
      refusedBy('row-level security'),
    );
  });

  it('takes no signature of a subject that is not what was sealed', async () => {
    const { signature } = await signOnce();
    const event = (await rowOf('signature_event', 'id', signature.id)) as { subject_id: string };
    const subject = (await rowOf('signed_subject', 'id', event.subject_id)) as {
      record_version: number;
    };
    const other = { ...subject, id: randomUUID(), record_version: subject.record_version + 1 };
    await insertAs(actor.reviewer, 'signed_subject', other);

    for (const subjectId of [other.id, randomUUID()]) {
      const forged = { ...event, id: randomUUID(), subject_id: subjectId };
      await expect(insertAs(actor.reviewer, 'signature_event', forged)).rejects.toMatchObject(
        refusedBy('signature_subject_mismatch'),
      );
    }
  });
});
