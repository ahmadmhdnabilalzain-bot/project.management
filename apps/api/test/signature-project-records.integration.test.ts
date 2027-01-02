import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { SignableRecord } from '../src/modules/signatures/ports.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { INTENTS_FOR } from '../src/modules/signatures/services/step-signature-verifier.js';
import {
  findDecisionSignature,
  listSignatures,
  signaturesOnRecord,
} from '../src/modules/signatures/signature-read.repository.js';
import { loadStoredSignature } from '../src/modules/signatures/signature-verify.repository.js';
import {
  challengeFor,
  commit,
  harness,
  logger,
  personKeys,
  postgres,
  records,
  stored,
  useCommitDatabase,
} from './support/signature-commit.js';
import { actor, IDS, inScope } from './support/workflow-harness.js';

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

  it('seals the personal values to the table that holds the row', async () => {
    const { signature } = await signOnce();
    const opened = await inScope(harness, actor.reviewer, async (tx) => {
      const found = await loadStoredSignature(tx, signature.id);
      if (!found?.detail) throw new Error('The signer reads the private half.');
      const { detail, event } = found;
      return new ColumnEncryption(personKeys, logger).decryptText(tx, {
        subjectId: event.signerUserId,
        envelope: detail.signerSnapshotEncrypted,
        binding: {
          table: 'prv_wsh_signature_detail',
          column: 'signer_snapshot_enc',
          rowId: detail.id,
        },
      });
    });
    expect(Object.keys(JSON.parse(opened) as object).length).toBeGreaterThan(0);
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
