/**
 * What happens to record grants when an organisation leaves a project: revoked with its last
 * appointment.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers } from './grants-helpers.js';

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

/** Changes the consultant's appointments on A1 as the superuser, the way an administrator would. */
const change = (set: string, partyType = 'lead_consultant'): Promise<unknown> =>
  fixture.postgres.adminPool.query(
    `update participants set ${set} where project_id = $1 and organisation_id = $2 and party_type = $3`,
    [IDS.projectA1, IDS.consultant, partyType],
  );

async function sharedNote(): Promise<string> {
  const note = newId();
  await fixture.createNote(IDS.contractor, note);
  await grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.consultant, 'reviewer');
  return note;
}

describe('an organisation that leaves a project', () => {
  it.each([
    ["status = 'removed'", "status = 'active'"],
    ['deleted_at = now()', 'deleted_at = null'],
  ])('loses its grants on %s and does not get them back', async (leave, back) => {
    const note = await sharedNote();
    await change(leave);
    await change(back);
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.not.toContain(note);
  });

  it('keeps them while suspended', async () => {
    const note = await sharedNote();
    await change("status = 'suspended'");
    await change("status = 'active'");
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toContain(note);
  });

  it('keeps them while another appointment of the organisation takes part', async () => {
    const note = await sharedNote();
    await fixture.postgres.adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, 'supervision_consultant', 'active')`,
      [IDS.tenantA, IDS.projectA1, IDS.consultant],
    );
    await change("status = 'removed'");
    await expect(fixture.visibleNotes(IDS.consultant)).resolves.toContain(note);
    await change("status = 'removed'", 'supervision_consultant');
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
    await change("status = 'active'");
  });

  // The hand-over slice refuses this removal first (docs/design/party-hand-over.md rule 1).
  it('loses an originator grant too, even the only one', async () => {
    const note = newId();
    await fixture.createNote(IDS.consultant, note);
    await change("status = 'removed'");
    await change("status = 'active'");
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([]);
  });

  it('is revoked by the runtime role too, which has no project in scope', async () => {
    const note = newId();
    await fixture.createNote(IDS.contractor, note);
    await grantHelpers(fixture).grantAs(IDS.contractor, note, IDS.client, 'copy');
    await fixture.database.withTenant(IDS.tenantA, (tx) =>
      tx.execute(
        sql`update participants set status = 'removed'
            where project_id = ${IDS.projectA1} and organisation_id = ${IDS.client}`,
      ),
    );
    await expect(grantHelpers(fixture).grantRows(note)).resolves.toEqual([
      `${IDS.contractor}:originator`,
    ]);
  });
});
