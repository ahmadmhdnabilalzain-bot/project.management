import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';

// What the database itself guarantees about transmittals (migration M02-8a), whatever the service
// does: who sees one, and that what was sent stays as it was.

let fixture: GrantsFixture;
let issued = 0;

beforeAll(async () => {
  fixture = await startGrantsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

const refused = (message: string) => ({
  cause: { message: expect.stringContaining(message) as string },
});
const denied = { cause: { code: '42501' } };

const SENDER = IDS.contractor;
const RECIPIENT = IDS.consultant;
const OTHER = IDS.client;

const insertItem = (tx: TenantTransaction, transmittalId: string) =>
  tx.execute(sql`
    insert into transmittal_items (tenant_id, project_id, transmittal_id, record_type, record_id,
      document_version_id, file_sha256)
    values (${IDS.tenantA}, ${IDS.projectA1}, ${transmittalId}, 'submittal_revision', ${newId()},
      ${newId()}, ${'a'.repeat(64)})
  `);

/** An automatic transmittal with one item and one recipient, as a hand-off writes it. */
async function send(): Promise<string> {
  const id = newId();
  issued += 1;
  await fixture.asParty(SENDER, async (tx) => {
    await tx.execute(sql`
      insert into transmittals (id, tenant_id, project_id, owner_org_id, ref, purpose, state,
        origin, trigger, recipient_org_id, auto_key, issued_at)
      values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${SENDER},
        ${`TMT-AAA1-${String(issued).padStart(4, '0')}`}, 'for_approval', 'issued', 'automatic',
        'submit', ${RECIPIENT}, ${id}, now())
    `);
    for (const [org, role] of [
      [SENDER, 'originator'],
      [RECIPIENT, 'addressee'],
    ]) {
      await tx.execute(
        sql`select pm_grants.grant_record_access('transmittal', ${id}::uuid, ${org}::uuid, ${role})`,
      );
    }
    await insertItem(tx, id);
    await tx.execute(sql`
      insert into transmittal_recipients (tenant_id, project_id, transmittal_id, participant_id,
        org_id, kind, sent_at, delivered_at)
      values (${IDS.tenantA}, ${IDS.projectA1}, ${id}, ${newId()}, ${RECIPIENT}, 'to', now(), now())
    `);
  });
  return id;
}

const countOf = async (org: string, table: string, column: string, id: string) =>
  fixture.asParty(org, async (tx) => {
    const result = await tx.execute(
      sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(column)} = ${id}`,
    );
    return (result.rows[0] as { n: number }).n;
  });

const seeOwnReceipt = (org: string, id: string, at: string) =>
  fixture.asParty(org, (tx) =>
    tx.execute(sql`
      update transmittal_recipients set first_viewed_at = ${at}::timestamptz
      where transmittal_id = ${id}
    `),
  );

describe('transmittal tables', () => {
  it.each([
    ['transmittals', 'id'],
    ['transmittal_items', 'transmittal_id'],
    ['transmittal_recipients', 'transmittal_id'],
  ])('shows %s to the sender and the company addressed only', async (table, column) => {
    const id = await send();

    expect(await countOf(SENDER, table, column, id)).toBe(1);
    expect(await countOf(RECIPIENT, table, column, id)).toBe(1);
    expect(await countOf(OTHER, table, column, id)).toBe(0);
  });

  it('never changes an automatic one, for the sender either', async () => {
    const id = await send();

    await expect(
      fixture.asParty(SENDER, (tx) =>
        tx.execute(sql`update transmittals set state = 'void' where id = ${id}`),
      ),
    ).rejects.toMatchObject(refused('transmittal_is_immutable'));
  });

  it.each([
    ['the sender, after it was sent', SENDER],
    ['the company addressed', RECIPIENT],
  ])('takes no item from %s', async (_, org) => {
    const id = await send();

    await expect(fixture.asParty(org, (tx) => insertItem(tx, id))).rejects.toMatchObject(
      refused('transmittal_part_is_of_the_sender'),
    );
  });

  it('lets no item be changed or removed', async () => {
    const id = await send();

    for (const statement of [
      sql`update transmittal_items set file_sha256 = ${'b'.repeat(64)} where transmittal_id = ${id}`,
      sql`delete from transmittal_items where transmittal_id = ${id}`,
    ]) {
      await expect(fixture.asParty(SENDER, (tx) => tx.execute(statement))).rejects.toMatchObject(
        denied,
      );
    }
  });

  it('writes a receipt once, by the company addressed', async () => {
    const id = await send();

    await expect(seeOwnReceipt(SENDER, id, '2027-01-02T08:00:00Z')).rejects.toMatchObject(denied);
    await seeOwnReceipt(RECIPIENT, id, '2027-01-02T08:00:00Z');
    await expect(seeOwnReceipt(RECIPIENT, id, '2027-01-03T08:00:00Z')).rejects.toMatchObject(
      refused('transmittal_receipt_is_written_once'),
    );
  });

  it('is not voided by the company addressed', async () => {
    const id = newId();
    await fixture.asParty(SENDER, async (tx) => {
      await tx.execute(sql`
        insert into transmittals (id, tenant_id, project_id, owner_org_id, ref, purpose, state,
          origin, issued_at)
        values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${SENDER}, 'TMT-AAA1-9001',
          'for_record', 'issued', 'manual', now())
      `);
      await tx.execute(
        sql`select pm_grants.grant_record_access('transmittal', ${id}::uuid, ${SENDER}::uuid, 'originator')`,
      );
      await tx.execute(
        sql`select pm_grants.grant_record_access('transmittal', ${id}::uuid, ${RECIPIENT}::uuid, 'addressee')`,
      );
    });
    const voidIt = sql`update transmittals set state = 'void' where id = ${id}`;

    await expect(fixture.asParty(RECIPIENT, (tx) => tx.execute(voidIt))).rejects.toMatchObject(
      denied,
    );
    await expect(fixture.asParty(SENDER, (tx) => tx.execute(voidIt))).resolves.toMatchObject({
      rowCount: 1,
    });
  });

  it('is written in the name of the company that writes it only', async () => {
    const id = newId();

    await expect(
      fixture.asParty(RECIPIENT, async (tx) => {
        await tx.execute(sql`
          insert into transmittals (id, tenant_id, project_id, owner_org_id, purpose, origin)
          values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${SENDER}, 'for_record', 'manual')
        `);
        await tx.execute(
          sql`select pm_grants.grant_record_access('transmittal', ${id}::uuid, ${SENDER}::uuid, 'originator')`,
        );
      }),
    ).rejects.toMatchObject(denied);
  });

  it.each(['first_viewed_at', 'acknowledged_at'])(
    'takes no recipient that already carries %s',
    async (column) => {
      const id = newId();

      await expect(
        fixture.asParty(SENDER, async (tx) => {
          await tx.execute(sql`
            insert into transmittals (id, tenant_id, project_id, owner_org_id, purpose, origin)
            values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${SENDER}, 'for_record', 'manual')
          `);
          await tx.execute(
            sql`select pm_grants.grant_record_access('transmittal', ${id}::uuid, ${SENDER}::uuid, 'originator')`,
          );
          const by = column === 'acknowledged_at' ? sql`, acknowledged_by` : sql``;
          const byValue = column === 'acknowledged_at' ? sql`, ${newId()}` : sql``;
          await tx.execute(sql`
            insert into transmittal_recipients (tenant_id, project_id, transmittal_id,
              participant_id, org_id, kind, ${sql.identifier(column)}${by})
            values (${IDS.tenantA}, ${IDS.projectA1}, ${id}, ${newId()}, ${RECIPIENT}, 'to',
              now()${byValue})
          `);
        }),
      ).rejects.toMatchObject(denied);
    },
  );

  it('refuses a transmittal to its own sender (RULINGS §14)', async () => {
    await expect(
      fixture.asParty(SENDER, (tx) =>
        tx.execute(sql`
          insert into transmittals (tenant_id, project_id, owner_org_id, ref, purpose, state,
            origin, trigger, recipient_org_id, auto_key, issued_at)
          values (${IDS.tenantA}, ${IDS.projectA1}, ${SENDER}, 'TMT-AAA1-9999', 'for_approval',
            'issued', 'automatic', 'submit', ${SENDER}, 'self', now())
        `),
      ),
    ).rejects.toMatchObject({ cause: { constraint: 'transmittals_other_company' } });
  });
});
