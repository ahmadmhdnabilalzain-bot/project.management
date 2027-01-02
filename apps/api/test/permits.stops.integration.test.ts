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
  aCommandWaits,
  BASE,
  colleague,
  company,
  developer,
  decide,
  file,
  get,
  holder,
  holding,
  issuer,
  newPlace,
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

describe('what a stop holds back', () => {
  const HANDBACK = { siteLeftSafe: true, handbackNote: 'Area handed back.' };

  it('is not got round by closing the permit, in the service or the database', async () => {
    const id = await active();
    await ok(act(adviser, id, '/suspend', STOP));

    for (const person of [holder, issuer]) {
      await refused(act(person, id, '/close', HANDBACK), 422, 'PTW_NOT_ACTIVE');
    }
    await expect(
      appDatabase()
        .withScope(
          { tenantId: TENANT, projectId: PROJECT, partyOrgId: holder.organisationId },
          (tx) =>
            tx.execute(`update ptw_permits set status = 'closed' where id = '${id}'` as never),
        )
        .catch(causeOf),
    ).resolves.toContain('a stopped permit is not closed');
  });

  it('lets a consultant put its own stop on a contractor’s, which then only its side lifts', async () => {
    const id = await active();
    await ok(act(holder, id, '/suspend', STOP));
    await ok(act(adviser, id, '/suspend', { reason: 'The guard is missing.' }));

    await refused(lift(authoriser, id), 403);
    await expect(liftInDatabase(holder.organisationId, id).catch(causeOf)).resolves.toContain(
      'does not lift that stop',
    );
    // Neither a contractor nor a second consultant takes it back.
    await refused(act(issuer, id, '/suspend', STOP), 422, 'PTW_NOT_ACTIVE');
    const other = await company('mep_consultant', 'consultant_hse_adviser');
    await refused(act(other, id, '/suspend', STOP), 422, 'PTW_NOT_ACTIVE');
    await ok(lift(await colleague(adviser, 'consultant_hse_adviser'), id));
  });

  it('lets a second contractor stop another’s work, lifted by its side or a consultant', async () => {
    const id = await active();
    await ok(act(rival, id, '/suspend', { reason: 'Sparks over our crew.' }));
    await refused(lift(authoriser, id), 403);
    await ok(lift(adviser, id));
  });
});

describe('while a stop of a consultant or the client side stands', () => {
  const STANDS = 'PTW_STOP_STANDS';

  /** A permit stopped by `stopper`, and one of the same holder ready at the same place. */
  async function stoppedAt(stopper: typeof holder) {
    const place = await newPlace();
    const stopped = await active({ place });
    await ok(act(stopper, stopped, '/suspend', STOP));
    return { place, stopped };
  }

  it('is not sent again for the same place until the stop is lifted', async () => {
    const { place, stopped } = await stoppedAt(adviser);
    const next = await prepared({ place });
    await refused(submit(next), 422, STANDS);
    // Elsewhere work of the kind goes on.
    await ok(submit(await prepared()));
    await ok(lift(await colleague(adviser, 'consultant_hse_adviser'), stopped));
    await ok(act(holder, next, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(submit(next));
  });

  it('does not go to work when the stop came after it was sent, and does once lifted', async () => {
    const place = await newPlace();
    const waiting = await prepared({ place });
    await ok(submit(waiting));
    await ok(decide(issuer, waiting));
    const there = await active({ place });
    await ok(act(adviser, there, '/suspend', STOP));

    await refused(act(holder, waiting, '/accept'), 422, STANDS);
    await expect(
      appDatabase()
        .withScope(
          { tenantId: TENANT, projectId: PROJECT, partyOrgId: holder.organisationId },
          (tx) =>
            tx.execute(`update ptw_permits set status = 'active' where id = '${waiting}'` as never),
        )
        .catch(causeOf),
    ).resolves.toContain('is stopped at this place');
    await ok(lift(await colleague(adviser, 'consultant_hse_adviser'), there));
    await ok(act(holder, waiting, '/accept'));
  });

  it('lets each of two stops of that side be lifted, and no contractor’s stop beside them', async () => {
    const place = await newPlace();
    const one = await active({ place });
    const two = await active({ place });
    const own = await active({ place });
    await ok(act(holder, own, '/suspend', STOP));
    await ok(act(adviser, one, '/suspend', STOP));
    await ok(act(adviser, two, '/suspend', STOP));

    await refused(lift(authoriser, own), 422, STANDS);
    const second = await colleague(adviser, 'consultant_hse_adviser');
    await ok(lift(second, one));
    await ok(lift(second, two));
    await ok(lift(authoriser, own));
  });

  it('holds nothing back when the contractor stopped its own work', async () => {
    // Another appointment of the contractor, as a supplier, does not make its stop an overseer's.
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values (gen_random_uuid(), $1, $2, $3, 'supplier', 'record_only', 'active')`,
      [TENANT, PROJECT, holder.organisationId],
    );
    const { place } = await stoppedAt(holder);
    await ok(submit(await prepared({ place })));
    // Nor does it keep a consultant from putting their own stop on it, and lifting it.
    const own = await active();
    await ok(act(holder, own, '/suspend', STOP));
    await ok(act(adviser, own, '/suspend', STOP));
    await ok(lift(await colleague(adviser, 'consultant_hse_adviser'), own));
    // The database agrees, for the take over and for the lift.
    const [taken, lifted] = [await active(), await active()];
    await ok(act(holder, taken, '/suspend', STOP));
    await ok(act(holder, lifted, '/suspend', STOP));
    await appDatabase().withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: adviser.organisationId },
      (tx) =>
        tx.execute(
          `update ptw_permits set suspended_org_id = '${adviser.organisationId}' where id = '${taken}'` as never,
        ),
    );
    await liftInDatabase(adviser.organisationId, lifted);
    // The other tests judge the holder as a contractor and nothing else.
    await run(`delete from participants where organisation_id = $1 and party_type = 'supplier'`, [
      holder.organisationId,
    ]);
  });

  it('is decided with the row taken before the place', async () => {
    const id = await prepared();
    await ok(submit(id));
    const release = await holding(`select id from ptw_permits where id = '${id}' for update`);
    const decided = decide(issuer, id);
    await aCommandWaits();
    // Waiting for the row, the decision holds no place lock that another command would wait on.
    const { rows } = await run(
      `select count(*)::int as n from pg_locks where locktype = 'advisory' and granted
         and (classid::bigint << 32 | objid::bigint) =
             hashtextextended($1, 0)`,
      [`ptw.places:${PROJECT}`],
    );
    await release();
    expect(rows[0]).toEqual({ n: 0 });
    await ok(decided);
  });
});

describe('who takes over a stop, in the database', () => {
  const takeOver = (organisationId: string, id: string) =>
    appDatabase().withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: organisationId },
      (tx) =>
        tx.execute(
          `update ptw_permits set suspended_org_id = '${organisationId}' where id = '${id}'` as never,
        ),
    );

  it('is a consultant or the client side on a contractor’s stop, and nobody else', async () => {
    const id = await active();
    await ok(act(holder, id, '/suspend', STOP));
    await expect(takeOver(rival.organisationId, id).catch(causeOf)).resolves.toContain(
      'only to a stronger side',
    );
    await takeOver(adviser.organisationId, id);
    for (const other of [holder, developer]) {
      await expect(takeOver(other.organisationId, id).catch(causeOf)).resolves.toContain(
        'only to a stronger side',
      );
    }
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
