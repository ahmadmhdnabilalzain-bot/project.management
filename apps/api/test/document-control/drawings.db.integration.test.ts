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

const insertDrawing = (
  tx: TenantTransaction,
  id: string,
  ref: string,
  owner: string,
  drawingType = 'ifc',
) =>
  tx.execute(sql`
    insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en, discipline_code, drawing_type)
    values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${owner}, ${ref}, 'Ground floor', 'ARC', ${drawingType})
  `);

async function createDrawing(owner: string = IDS.contractor, drawingType = 'ifc'): Promise<string> {
  const id = newId();
  const ref = await issueNumber();
  await fixture.asParty(owner, (tx) => insertDrawing(tx, id, ref, owner, drawingType));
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

/** Along the legal moves, one at a time. */
async function publish(id: string): Promise<void> {
  await moveTo(id, 'shared');
  await moveTo(id, 'published');
}

const change = (statement: ReturnType<typeof sql>) =>
  fixture.asParty(IDS.contractor, (tx) => tx.execute(statement));

describe('the revision phase of a drawing', () => {
  const phaseOf = async (id: string) =>
    (
      await fixture.postgres.adminPool.query<{ revision_phase: string }>(
        'select revision_phase from drawings where id = $1',
        [id],
      )
    ).rows[0]?.revision_phase;

  it('is contract for an IFC drawing, whoever writes the row', async () => {
    expect(await phaseOf(await createDrawing())).toBe('contract');
  });

  it.each([
    ['goes back', sql`revision_phase = 'preliminary'`],
    [
      'turns back into design',
      sql`drawing_type = 'detailed_design', revision_phase = 'preliminary'`,
    ],
    [
      'turns into a shop drawing',
      sql`drawing_type = 'shop_drawing', revision_phase = 'preliminary'`,
    ],
  ])('never %s', async (_what, assignment) => {
    const id = await createDrawing();

    await expect(
      change(sql`update drawings set ${assignment} where id = ${id}`),
    ).rejects.toMatchObject(sqlState('DC007'));
  });

  it.each([
    ['detailed_design', 'shop_drawing', 'preliminary'],
    ['concept', 'schematic', 'preliminary'],
    ['shop_drawing', 'ifc', 'contract'],
    ['as_built', 'ifc', 'contract'],
  ])('never turns a %s drawing into a %s one', async (from, to, phase) => {
    const id = await createDrawing(IDS.contractor, from);

    await expect(
      change(
        sql`update drawings set drawing_type = ${to}, revision_phase = ${phase} where id = ${id}`,
      ),
    ).rejects.toMatchObject(sqlState('DC007'));
  });

  const refusedBy = (constraint: string) => ({ cause: { code: '23514', constraint } });

  it('is contract for an IFC drawing only', async () => {
    const id = newId();
    const ref = await issueNumber();

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`
          insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en,
            discipline_code, drawing_type, revision_phase)
          values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${ref}, 'Plan',
            'ARC', 'shop_drawing', 'contract')`),
      ),
    ).rejects.toMatchObject(refusedBy('drawings_contract_is_ifc'));
  });

  it.each([
    ['a moment without a person', 'ifc', sql`construction_issued_at = now()`],
    ['a person without a moment', 'ifc', sql`construction_issued_by = ${IDS.user}`],
    [
      'both on a drawing that is not for construction',
      'concept',
      sql`construction_issued_at = now(), construction_issued_by = ${IDS.user}`,
    ],
  ])('records no issue for construction with %s', async (_what, type, assignment) => {
    const id = await createDrawing(IDS.contractor, type);

    await expect(
      change(sql`update drawings set ${assignment} where id = ${id}`),
    ).rejects.toMatchObject(refusedBy('drawings_construction_issue_complete'));
  });

  it('says whether the current revision is a contract one, whoever writes the row', async () => {
    const id = await createDrawing();
    const revisionId = await createRevision(id);
    const isContract = async () =>
      (
        await fixture.postgres.adminPool.query<{ current_is_contract: boolean }>(
          'select current_is_contract from drawings where id = $1',
          [id],
        )
      ).rows[0]?.current_is_contract;

    await change(sql`update drawings set current_is_contract = true where id = ${id}`);
    const claimed = await isContract();
    await publish(revisionId);
    await change(sql`update drawings set current_published_revision_id = ${revisionId},
      current_is_contract = true where id = ${id}`);

    // The fixture's code is P01, which is no contract revision.
    expect([claimed, await isContract()]).toEqual([false, false]);
  });

  it('keeps the moment and the person of an issue for construction', async () => {
    const id = await createDrawing(IDS.contractor, 'concept');
    await change(sql`update drawings set drawing_type = 'ifc', revision_phase = 'contract',
      construction_issued_at = now(), construction_issued_by = ${IDS.user} where id = ${id}`);

    await expect(
      change(sql`update drawings set construction_issued_by = ${newId()} where id = ${id}`),
    ).rejects.toMatchObject(sqlState('DC007'));
  });
});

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
    await publish(revision);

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
    await publish(first);
    await moveTo(second, 'shared');

    await expect(moveTo(second, 'published')).rejects.toMatchObject(sqlState('23505'));
  });
});

describe('the moves of a revision', () => {
  it.each([
    ['wip', 'published'],
    ['wip', 'archived'],
    ['shared', 'archived'],
  ])('never go from %s straight to %s', async (from, to) => {
    const revision = await createRevision(await createDrawing());
    if (from !== 'wip') await moveTo(revision, from);

    await expect(
      change(sql`update drawing_revisions set container = ${to},
        archive_reason = ${to === 'archived' ? 'withdrawn' : null} where id = ${revision}`),
    ).rejects.toMatchObject(sqlState('DC005'));
  });

  it('start in work in progress', async () => {
    const drawing = await createDrawing();

    await expect(
      change(sql`insert into drawing_revisions (id, tenant_id, project_id, drawing_id, owner_org_id,
          seq, code, reason_for_issue, container)
        values (${newId()}, ${IDS.tenantA}, ${IDS.projectA1}, ${drawing}, ${IDS.contractor}, 1, 'P01',
          'First issue', 'published')`),
    ).rejects.toMatchObject(sqlState('DC005'));
  });
});

describe('a published revision', () => {
  it.each([
    ['status_code', sql`'IFC'`],
    ['deleted_at', sql`now()`],
    ['published_at', sql`now()`],
    ['issued_by', sql`gen_random_uuid()`],
  ])('keeps its %s', async (column, value) => {
    const revision = await createRevision(await createDrawing());
    await publish(revision);

    await expect(
      change(
        sql`update drawing_revisions set ${sql.identifier(column)} = ${value} where id = ${revision}`,
      ),
    ).rejects.toMatchObject(sqlState('DC003'));
  });

  it('is named as current only by its own drawing', async () => {
    const revision = await createRevision(await createDrawing());
    await publish(revision);
    const other = await createDrawing();

    await expect(
      change(
        sql`update drawings set current_published_revision_id = ${revision} where id = ${other}`,
      ),
    ).rejects.toMatchObject(sqlState('23503'));
  });
});

describe('the originator', () => {
  it('of a drawing never changes', async () => {
    const drawing = await createDrawing();

    await expect(
      change(sql`update drawings set owner_org_id = ${IDS.consultant} where id = ${drawing}`),
    ).rejects.toMatchObject(sqlState('DC006'));
  });

  it('of a revision is that of its drawing', async () => {
    const drawing = await createDrawing(IDS.consultant);

    await expect(createRevision(drawing)).rejects.toMatchObject(sqlState('23503'));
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
