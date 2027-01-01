import { TransmittalSheets } from '../../src/modules/document-control/transmittals/transmittal-sheet.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TransmittalIssuer,
  type AutomaticHandOff,
} from '../../src/modules/document-control/transmittals/transmittal.issuer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';

// The one function every automatic hand-off calls (design 02 §2.8).

let fixture: GrantsFixture;
let issuer: TransmittalIssuer;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  issuer = new TransmittalIssuer({
    numbering: new NumberingService({ debug: () => undefined }),
    grants: fixture.grants,
    audit: new AuditWriter(),
    clock: { now: () => new Date('2027-01-02T08:00:00Z') },
    sheets: new TransmittalSheets(new Outbox()),
  });
});

afterAll(async () => {
  await fixture.stop();
});

const handOff = (patch: Partial<AutomaticHandOff> = {}): AutomaticHandOff => {
  const subjectId = newId();
  return {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    trigger: 'submit',
    fromOrgId: IDS.contractor,
    toOrgId: IDS.consultant,
    subject: { submittalRevisionId: subjectId },
    cycle: 0,
    stepRef: newId(),
    items: [
      {
        recordType: 'submittal_revision',
        recordId: subjectId,
        documentVersionId: newId(),
        revisionRef: 'Rev 0',
        fileSha256: 'a'.repeat(64),
      },
    ],
    recipients: [{ participantId: newId(), orgId: IDS.consultant, kind: 'to' }],
    ...patch,
  };
};

const issue = (input: AutomaticHandOff) =>
  fixture.asParty(input.fromOrgId, (tx) => issuer.issueAutomatic(tx, 'system', input));

const rows = <T extends Record<string, unknown>>(org: string, query: ReturnType<typeof sql>) =>
  fixture.asParty(org, async (tx) => (await tx.execute(query)).rows as T[]);

const transmittal = (org: string, id: string) =>
  rows(
    org,
    sql`select ref, purpose, state, origin, trigger, owner_org_id, recipient_org_id, issued_at
        from transmittals where id = ${id}`,
  );

describe('TransmittalIssuer', () => {
  it('writes an issued, numbered transmittal the recipient reads', async () => {
    const { id, created } = await issue(handOff());

    expect(created).toBe(true);
    expect(await transmittal(IDS.consultant, id)).toEqual([
      expect.objectContaining({
        ref: expect.stringMatching(/^TMT-AAA1-\d{4}$/) as string,
        purpose: 'for_approval',
        state: 'issued',
        origin: 'automatic',
        trigger: 'submit',
        owner_org_id: IDS.contractor,
        recipient_org_id: IDS.consultant,
      }),
    ]);
    expect(
      await rows(
        IDS.consultant,
        sql`select file_sha256 from transmittal_items where transmittal_id = ${id}`,
      ),
    ).toHaveLength(1);
    const [recipient] = await rows(
      IDS.consultant,
      sql`select sent_at, delivered_at, first_viewed_at from transmittal_recipients
          where transmittal_id = ${id}`,
    );
    expect(recipient?.['sent_at']).not.toBeNull();
    expect(recipient?.['delivered_at']).not.toBeNull();
    expect(recipient?.['first_viewed_at']).toBeNull();
    expect(await transmittal(IDS.client, id)).toEqual([]);
  });

  it('says what it did in the audit log', async () => {
    const { id } = await issue(handOff());

    const { rows: entries } = await fixture.postgres.adminPool.query<{ action: string }>(
      `select action from audit_event where record_type = 'transmittal' and record_id = $1`,
      [id],
    );
    expect(entries.map((entry) => entry.action)).toContain('transmittal.issued_automatic');
  });

  it('returns the first one when the same hand-off is asked for again, without a new number', async () => {
    const input = handOff();
    const first = await issue(input);
    const again = await issue(input);
    const next = await issue(handOff());

    expect(again).toEqual({ id: first.id, created: false });
    const numberOf = async (id: string) =>
      Number(String((await transmittal(IDS.contractor, id))[0]?.['ref']).slice(-4));
    expect(await numberOf(next.id)).toBe((await numberOf(first.id)) + 1);
  });

  it.each([
    ['nothing to hand over', { items: [] }],
    ['nobody to address', { recipients: [] }],
    [
      'a recipient of another company',
      { recipients: [{ participantId: newId(), orgId: IDS.client, kind: 'to' as const }] },
    ],
  ])('refuses %s, so that the hand-off rolls back', async (_, patch) => {
    await expect(issue(handOff(patch))).rejects.toThrow(/transmittal/i);
  });
});
