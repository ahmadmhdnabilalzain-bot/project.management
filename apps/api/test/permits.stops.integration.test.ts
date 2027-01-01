/**
 * Who lifts a stop, and who reads the whole of a permit (leader's rulings on M08): per party,
 * through real sessions, and the lift rule also against the database itself.
 */
import { permitDetailSchema, permitListSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  act,
  active,
  adviser,
  appDatabase,
  authoriser,
  BASE,
  colleague,
  company,
  developer,
  file,
  get,
  holder,
  ok,
  prepared,
  PROJECT,
  refused,
  rival,
  run,
  submit,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';

usePermitWorld();

const STOP = { reason: 'Unsafe.' };
const lift = async (person: typeof holder, id: string) => {
  await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
  return act(person, id, '/lift-suspension');
};

/** A stop written to the table by a company, as a fault in the service would write it. */
const liftInDatabase = (organisationId: string, id: string) =>
  appDatabase().withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: organisationId },
    (tx) =>
      tx.execute(
        `update ptw_permits set status = 'active', suspended_reason = null, suspended_by = null,
           suspended_org_id = null, suspended_at = null where id = '${id}'` as never,
      ),
  );

const causeOf = (error: unknown) => String((error as { cause?: unknown }).cause ?? error);

describe('who lifts a stop', () => {
  it('lets no contractor lift the stop of a consultant, in the service or the database', async () => {
    const id = await active();
    await ok(act(adviser, id, '/suspend', STOP));
    await refused(lift(authoriser, id), 403);
    await expect(liftInDatabase(holder.organisationId, id).catch(causeOf)).resolves.toContain(
      'does not lift that stop',
    );
    await expect(liftInDatabase(rival.organisationId, id).catch(causeOf)).resolves.toContain(
      'does not lift that stop',
    );
    const second = await colleague(adviser, 'consultant_hse_adviser');
    await ok(lift(second, id));
  });

  it('lets the contractor and the consultant lift the contractor’s own stop', async () => {
    const own = await active();
    await ok(act(holder, own, '/suspend', STOP));
    await ok(lift(authoriser, own));
    const other = await active();
    await ok(act(holder, other, '/suspend', STOP));
    await ok(lift(adviser, other));
  });

  it('lets one consultant lift another’s stop only when that company is gone', async () => {
    const id = await active();
    const leaving = await company('mep_consultant', 'consultant_hse_adviser');
    await ok(act(leaving, id, '/suspend', STOP));
    await refused(lift(adviser, id), 403);
    await run(`update participants set status = 'suspended' where id = $1`, [
      leaving.participantId,
    ]);
    await refused(lift(authoriser, id), 403);
    await ok(lift(adviser, id));
  });
});

describe('what each party reads of a sent permit', () => {
  it('gives another contractor only what its safety needs', async () => {
    const id = await prepared();
    const attachment = await file(id);
    await ok(submit(id));
    const other = await company('main_contractor', 'hse_officer');
    for (const viewer of [rival, other]) {
      const response = await get(viewer, `/permits/${id}`);
      expect(response.statusCode, response.body).toBe(200);
      const permit = permitDetailSchema.strict().parse(response.json());
      expect(permit).toMatchObject({
        limited: true,
        type: 'hot_works',
        status: 'pending_checks',
        description: null,
        wbsNodeId: null,
        holderUserId: null,
        files: {},
        team: null,
        readings: [],
        checks: [],
        history: [],
        suspendedReason: null,
      });
      expect(permit.ref).not.toBe('');
      expect(permit.holderName.en).not.toBe('');
      expect(response.body).not.toContain('Welding');
      expect(response.body).not.toContain(attachment);
      const listed = await get(viewer, '/permits');
      const row = permitListSchema.parse(listed.json()).items.find((item) => item.id === id);
      expect(row).toMatchObject({ wbsNodeId: null, holderName: permit.holderName });
      await refused(get(viewer, `/attachments/${attachment}`), 404);
      await refused(get(viewer, `/attachments/${attachment}/download`), 404);
      await refused(get(viewer, `/attachments?recordType=ptw&recordId=${id}`), 404);
    }
  });

  it('gives the holder, the client side and the consultants the whole', async () => {
    const id = await prepared();
    const attachment = await file(id);
    await ok(submit(id));
    for (const viewer of [holder, developer, adviser]) {
      const response = await get(viewer, `/permits/${id}`);
      const permit = permitDetailSchema.parse(response.json());
      expect(permit, BASE).toMatchObject({
        limited: false,
        description: 'Welding of the stair handrail.',
      });
      expect(permit.checks.length).toBeGreaterThan(0);
      await ok(get(viewer, `/attachments/${attachment}`));
    }
  });
});
