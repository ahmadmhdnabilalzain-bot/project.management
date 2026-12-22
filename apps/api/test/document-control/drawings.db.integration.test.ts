import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';

// What the database itself guarantees about the drawing register (migration M02-2a), whatever the
// service does.

let fixture: GrantsFixture;
let issued = 0;

beforeAll(async () => {
  fixture = await startGrantsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

const sqlState = (code: string) => ({ cause: { code } });

/** A number as `NumberingService` records it. */
async function issueNumber(): Promise<string> {
  issued += 1;
  const number = `DWG-AAA1-${String(issued).padStart(4, '0')}`;
  await fixture.postgres.adminPool.query(
    `insert into record_number_issue (tenant_id, project_id, series, number, sequence_value, scheme_version)
     values ($1, $2, 'DWG', $3, $4, 0)`,
    [IDS.tenantA, IDS.projectA1, number, issued],
  );
  return number;
}

const insertDrawing = (tx: TenantTransaction, id: string, ref: string, owner: string) =>
  tx.execute(sql`
    insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en, discipline_code, drawing_type)
    values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${owner}, ${ref}, 'Ground floor', 'ARC', 'ifc')
  `);

async function createDrawing(owner: string = IDS.contractor): Promise<string> {
  const id = newId();
  const ref = await issueNumber();
  await fixture.asParty(owner, (tx) => insertDrawing(tx, id, ref, owner));
  return id;
}

const insertRevision = (tx: TenantTransaction, id: string, drawingId: string, seq: number) =>
  tx.execute(sql`
    insert into drawing_revisions (id, tenant_id, project_id, drawing_id, owner_org_id, seq, code, reason_for_issue)
    values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${drawingId}, ${IDS.contractor}, ${seq},
      ${`P0${String(seq)}`}, 'First issue')
  `);

async function createRevision(drawingId: string, seq = 1): Promise<string> {
  const id = newId();
  await fixture.asParty(IDS.contractor, async (tx) => {
    await insertRevision(tx, id, drawingId, seq);
    await tx.execute(
      sql`select pm_grants.grant_record_access('drawing_revision', ${id}::uuid, ${IDS.contractor}::uuid, 'originator')`,
    );
  });
  return id;
}

const visibleRevisions = (org: string, drawingId: string) =>
  fixture.asParty(org, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`select id from drawing_revisions where drawing_id = ${drawingId}`,
    );
    return rows.map((row) => row.id);
  });

const moveTo = (id: string, container: string) =>
  fixture.asParty(IDS.contractor, (tx) =>
    tx.execute(sql`update drawing_revisions set container = ${container} where id = ${id}`),
  );

describe('the number of a drawing', () => {
  it('is only one that NumberingService issued on the project', async () => {
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        insertDrawing(tx, newId(), 'DWG-TYPED-0001', IDS.contractor),
      ),
    ).rejects.toMatchObject(sqlState('DC001'));
  });

  it('never changes', async () => {
    const id = await createDrawing();
    const other = await issueNumber();

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`update drawings set ref = ${other} where id = ${id}`),
      ),
    ).rejects.toMatchObject(sqlState('DC002'));
  });
});

describe('who sees a revision', () => {
  it('is its originator alone, while the register row is visible to the project', async () => {
    const drawing = await createDrawing();
    const revision = await createRevision(drawing);

    expect(await visibleRevisions(IDS.contractor, drawing)).toEqual([revision]);
    expect(await visibleRevisions(IDS.consultant, drawing)).toEqual([]);
    const { rows } = await fixture.asParty(IDS.consultant, (tx) =>
      tx.execute(sql`select ref from drawings where id = ${drawing}`),
    );
    expect(rows).toHaveLength(1);
  });

  it('cannot be left without an originator', async () => {
    const drawing = await createDrawing();

    await expect(
      fixture.asParty(IDS.contractor, (tx) => insertRevision(tx, newId(), drawing, 1)),
    ).rejects.toThrow();
  });
});

describe('a revision that left work in progress', () => {
  it.each(['code', 'reason_for_issue', 'file_sha256'])('keeps its %s', async (column) => {
    const revision = await createRevision(await createDrawing());
    await moveTo(revision, 'shared');

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(
          sql`update drawing_revisions set ${sql.identifier(column)} = 'x' where id = ${revision}`,
        ),
      ),
    ).rejects.toMatchObject(sqlState('DC003'));
  });

  it('can still be edited while in work in progress', async () => {
    const revision = await createRevision(await createDrawing());

    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`update drawing_revisions set reason_for_issue = 'Corrected' where id = ${revision}`,
      ),
    );
  });

  it('never goes back once published, and nothing moves it once archived', async () => {
    const revision = await createRevision(await createDrawing());
    await moveTo(revision, 'published');

    await expect(moveTo(revision, 'wip')).rejects.toMatchObject(sqlState('DC005'));
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`update drawing_revisions set container = 'archived', archive_reason = 'withdrawn' where id = ${revision}`,
      ),
    );
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`update drawing_revisions set status_code = 'IFC' where id = ${revision}`),
      ),
    ).rejects.toMatchObject(sqlState('DC005'));
  });

  it('is never deleted, not even by the database owner', async () => {
    const revision = await createRevision(await createDrawing());

    await expect(
      fixture.postgres.adminPool.query(`delete from drawing_revisions where id = $1`, [revision]),
    ).rejects.toMatchObject({ code: 'DC004' });
  });

  it('is the only published one of its drawing', async () => {
    const drawing = await createDrawing();
    const [first, second] = [await createRevision(drawing, 1), await createRevision(drawing, 2)];
    await moveTo(first, 'published');

    await expect(moveTo(second, 'published')).rejects.toMatchObject(sqlState('23505'));
  });
});

describe('who writes the register', () => {
  it('is a party that takes part and is active', async () => {
    const ref = await issueNumber();

    await expect(
      fixture.asParty(IDS.outsider, (tx) => insertDrawing(tx, newId(), ref, IDS.outsider)),
    ).rejects.toMatchObject(sqlState('42501'));
  });
});
