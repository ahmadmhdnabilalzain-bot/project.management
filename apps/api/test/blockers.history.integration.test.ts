import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type BlockerFixture, provisionBlockerFixture } from './support/blocker-fixture.js';
import { failureMessage, PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

let f: BlockerFixture;

beforeAll(async () => {
  f = await provisionBlockerFixture(1);
});

afterAll(async () => {
  await f.db.postgres.stop();
});

describe('the database holds the history', () => {
  it('lets the application neither delete a blocker nor change its history', async () => {
    const main = await f.company('main_contractor');
    const other = await f.company('enabling_contractor');
    const { blockerId } = await f.as(main, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(main, other)),
    );
    const scoped = (statement: string) =>
      f.db.database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, async (tx) => {
        await tx.execute(sql.raw(statement));
      });

    expect(
      await failureMessage(scoped(`delete from blockers where id = '${blockerId}'`)),
    ).toContain('permission denied');
    expect(await failureMessage(scoped(`update blocker_updates set note = 'x'`))).toContain(
      'permission denied',
    );
    expect(
      await failureMessage(
        f.db.adminExec(`delete from blocker_updates where blocker_id = $1`, [blockerId]),
      ),
    ).toContain('is not allowed');
  });
});
