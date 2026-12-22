import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { prvSignatureDetail } from '../src/modules/signatures/signature-detail.schema.js';
import {
  grtSignatureEvent,
  grtSignedSubject,
} from '../src/modules/signatures/signature-evidence.schema.js';
import { loadStoredSignature } from '../src/modules/signatures/signature-verify.repository.js';
import {
  postgres,
  harness,
  key,
  hex,
  newRecord,
  sign,
  signedOnce,
  refusal,
  count,
  supersede,
  askChallenge,
  EVIDENCE_TABLES,
  useSignatureDatabase,
} from './support/signature-database.js';
import { buildEvidence, storeEvidence } from './support/signature-evidence.js';
import { actor, IDS, inScope } from './support/workflow-harness.js';

/** What the database holds a signature to, and who may see and write it. */
useSignatureDatabase();

describe('what the database holds a signature to', () => {
  it.each([
    ['another statement than its hash', { statementSha256: hex }, 'statement'],
    ['another envelope than its hash', { envelope: Buffer.from('{}') }, 'evidence_digest|envelope'],
    ['a level of authentication outside the list', { acr: 'pm-none' }, 'event_acr'],
    ['a mark without its image hash', { markKind: 'drawn' }, 'mark_digest'],
    ['an image hash without a mark', { markSha256: hex }, 'mark_digest'],
    ['a seal of the wrong length', { sealSignature: Buffer.alloc(8) }, 'event_seal'],
  ] as const)('is refused with %s', async (_name, tamper, constraint) => {
    const run = sign({ recordId: await newRecord(), tamper });
    expect(await refusal(run)).toMatch(new RegExp(constraint));
  });

  const other = '99999999-9999-4999-8999-999999999999';

  const says = (column: string) => `grt_signature_event_says_${column}`;

  it.each([
    [{ kind: 'acknowledgement' }, says('kind')],
    [{ signerUserId: other }, says('signer_user_id')],
    [{ signerOrganisationId: IDS.orgContractor }, says('signer_organisation_id')],
    [{ roleKey: 'client_representative' }, says('role_key')],
    [{ actingForUserId: other }, says('acting_for_user_id')],
    [{ intentCode: 'reject_record' }, says('intent_code')],
    [{ intentVersion: 99 }, says('intent_version')],
    [{ signedAt: new Date(Date.now() - 60_000) }, says('signed_at')],
    [{ markKind: 'drawn', markSha256: hex }, says('mark_kind')],
    [{ authTime: new Date('2020-01-01T00:00:00.000Z') }, says('auth_time')],
    [{ acr: 'pm-password' }, says('acr')],
    [{ stepUpEventId: other }, says('step_up_event_id')],
    [{ sealKid: 'other' }, says('seal_kid')],
    // The subject and chain triggers answer before the policy or the CHECK can.
    [{ tenantId: other }, 'signature_subject_mismatch'],
    [{ projectId: other }, 'row-level security|_fk'],
    [{ previousEvidenceSha256: hex }, 'signature_previous_missing'],
  ])('keeps the columns %o to what was sealed', async (tamper, expected) => {
    const run = sign(
      { recordId: await newRecord(), tamper },
      'signerOrganisationId' in tamper ? actor.author : actor.reviewer,
    );
    expect(await refusal(run)).toMatch(new RegExp(expected));
  });

  it.each([
    ['subject', { recordId: other }, 'record_id'],
    ['subject', { recordType: 'drawing' }, 'record_type'],
    ['level', 'advanced', 'level'],
    ['tenantId', other, 'tenant_id'],
    ['projectId', other, 'project_id'],
  ])('refuses columns that the statement contradicts in %s: %o', async (key, value, column) => {
    const run = sign({
      recordId: await newRecord(),
      editStatement: (statement) => {
        statement[key] =
          typeof value === 'object' ? { ...(statement[key] as object), ...value } : value;
      },
    });
    expect(await refusal(run)).toMatch(new RegExp(says(column)));
  });

  it.each([
    ['statementSha256', hex, 'statement_sha256'],
    ['prevEvidenceSha256', hex, 'previous_evidence_sha256'],
  ])('refuses columns that the envelope contradicts in %s', async (key, value, column) => {
    const run = sign({
      recordId: await newRecord(),
      editEnvelope: (envelope) => {
        envelope[key] = value;
      },
    });
    expect(await refusal(run)).toMatch(new RegExp(says(column)));
  });

  it.each([
    ['signer', 'actingForUserId', 'acting_for_user_id'],
    ['mark', 'sha256', 'mark_sha256'],
  ] as const)('refuses a statement without the key %s.%s', async (object, key, column) => {
    const run = sign({
      recordId: await newRecord(),
      editStatement: (statement) => {
        Reflect.deleteProperty(statement[object] as object, key);
      },
    });
    expect(await refusal(run)).toMatch(new RegExp(`event_says_${column}`));
  });

  it('refuses an envelope without a step-up event', async () => {
    const run = sign({
      recordId: await newRecord(),
      editEnvelope: (envelope) => {
        Reflect.deleteProperty(envelope['auth'] as object, 'stepupRef');
      },
    });
    expect(await refusal(run)).toMatch(/event_says_step_up_event_id/);
  });

  it('has a step-up event on every signature', async () => {
    const { rows } = await postgres.adminPool.query<{ is_nullable: string }>(
      `select is_nullable from information_schema.columns
        where table_name = 'grt_signature_event' and column_name = 'step_up_event_id'`,
    );
    expect(rows).toEqual([{ is_nullable: 'NO' }]);
  });

  it('keeps a signed subject to the statement and a snapshot to its subject', async () => {
    const recordId = await newRecord();
    const evidence = await buildEvidence({ key, recordId });
    const wrongSubject = { ...evidence, subject: { ...evidence.subject, recordVersion: 2 } };
    const first = inScope(harness, actor.reviewer, (tx) => storeEvidence(tx, wrongSubject));
    expect(await refusal(first)).toMatch(/signature_subject_mismatch/);
    const snapshot = Buffer.from('not what was shown');
    const wrongSnapshot = { ...evidence, detail: { ...evidence.detail, snapshot } };
    const second = inScope(harness, actor.reviewer, (tx) => storeEvidence(tx, wrongSnapshot));
    expect(await refusal(second)).toMatch(/signature_snapshot_mismatch/);
  });

  it.each([
    ['a session hash that is none', { sidHash: 'the-session' }, 'prv_signature_detail_sid'],
    ['a snapshot over a megabyte', { snapshot: Buffer.alloc(1_048_577) }, 'snapshot'],
  ] as const)('refuses a private detail with %s', async (_name, change, constraint) => {
    const evidence = await buildEvidence({ key, recordId: await newRecord() });
    const run = inScope(harness, actor.reviewer, (tx) =>
      storeEvidence(tx, { ...evidence, detail: { ...evidence.detail, ...change } }),
    );
    expect(await refusal(run)).toMatch(new RegExp(constraint));
  });

  it.each([
    ['dated ahead of the database clock', 60_000],
    ['dated long before it', -600_000],
  ])('refuses a signature %s', async (_name, offset) => {
    const run = sign({ recordId: await newRecord(), signedAt: new Date(Date.now() + offset) });
    expect(await refusal(run)).toMatch(/signature_time_out_of_window/);
  });

  it('takes a signature a few seconds ahead or minutes behind', async () => {
    for (const offset of [2_000, -240_000]) {
      await sign({ recordId: await newRecord(), signedAt: new Date(Date.now() + offset) });
    }
  });

  it('refuses an event whose subject is not there yet, also within one statement', async () => {
    const evidence = await buildEvidence({ key, recordId: await newRecord() });
    const run = inScope(harness, actor.reviewer, async (tx) => {
      const subject = tx
        .$with('later')
        .as(tx.insert(grtSignedSubject).values(evidence.subject).returning());
      // An unreferenced CTE runs after the main statement: the event is inserted first.
      await tx.with(subject).insert(grtSignatureEvent).values(evidence.event);
      await tx.insert(prvSignatureDetail).values(evidence.detail);
    });
    expect(await refusal(run)).toMatch(/signature_subject_mismatch/);
  });

  it('keeps a snapshot of exactly a megabyte', async () => {
    const snapshot = 'x'.repeat(1_048_576);
    await sign({ recordId: await newRecord(), snapshot });
  });

  it('refuses a second signature at the same instant', async () => {
    const recordId = await newRecord();
    const signedAt = new Date();
    const first = await sign({ recordId, signedAt });
    const same = sign({ recordId, signedAt, previous: first.evidenceSha256 });
    expect(await refusal(same)).toMatch(/signature_time_not_later/);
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
    const theirs = await inScope(harness, actor.author, (tx) => loadStoredSignature(tx, eventId));
    expect(theirs?.detail).toBeUndefined();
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
        snapshot: mine.detail.snapshot,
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
