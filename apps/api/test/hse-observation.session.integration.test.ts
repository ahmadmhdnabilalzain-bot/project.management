import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PATH,
  enabling,
  otherEnabling,
  makeEnabler,
  type Row,
  body,
  raise,
  assign,
  patch,
  refusal,
  useObservationScene,
} from './support/hse-observation-scene.js';
import {
  browserFor,
  CONFLICT,
  consultant,
  developer,
  FORBIDDEN,
  fixture,
  foreman,
  get,
  INVALID,
  listed,
  NOT_FOUND,
  officer,
  OK,
  ownWorkers,
  people,
  post,
  rival,
  rivalWorker,
} from './support/hse-training-scene.js';
import { createNode, ctxA, PROJECT_A1 } from './support/project-structure-fixture.js';

/** Raising, reading and correcting observations, as each party through its session. */
useObservationScene();

describe('raising and reading', () => {
  it('numbers each observation, and shows it to the overseeing parties only', async () => {
    const raised = await raise(foreman);
    expect(raised.ref).toMatch(/^OBS-/);
    expect(raised.status).toBe('open');

    for (const who of [officer, rival, consultant, developer]) {
      expect((await get(who, `${PATH}/${raised.id}`)).statusCode).toBe(OK);
    }
    expect((await get(enabling, `${PATH}/${raised.id}`)).statusCode).toBe(NOT_FOUND);
    expect(await listed<Row>(enabling, PATH)).toEqual([]);
    expect((await listed<Row>(officer, PATH)).map((row) => row.id)).toContain(raised.id);

    // The client side watches and never writes.
    expect((await post(developer, PATH, body())).statusCode).toBe(FORBIDDEN);
  });

  it('keeps a enabling to what it raised or was given', async () => {
    const own = await raise(enabling);
    expect((await listed<Row>(enabling, PATH)).map((row) => row.id)).toEqual([own.id]);
    expect((await get(otherEnabling, `${PATH}/${own.id}`)).statusCode).toBe(NOT_FOUND);
  });

  it('lets a suspended appointment add no reach to an active one', async () => {
    const other = await raise(officer);
    const both = await makeEnabler();
    expect((await get(both, `${PATH}/${other.id}`)).statusCode).toBe(NOT_FOUND);
    // The same company once held an overseeing part here, and it was suspended.
    await fixture.adminExec(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       select gen_random_uuid(), tenant_id, project_id, organisation_id, 'main_contractor', 'suspended'
       from participants where id = $1`,
      [both.participantId],
    );
    expect((await get(both, `${PATH}/${other.id}`)).statusCode).toBe(NOT_FOUND);
    expect(await listed<Row>(both, PATH)).toEqual([]);
  });

  it('names the labourer reported for to the raising company only', async () => {
    const raised = await raise(foreman, { reportedForWorkerId: ownWorkers[0] });
    const path = `${PATH}/${raised.id}`;
    expect((await get(officer, path)).json<Row>().reportedForWorkerId).toBe(ownWorkers[0]);
    for (const who of [rival, consultant, developer]) {
      expect((await get(who, path)).json<Row>().reportedForWorkerId).toBeNull();
    }
    const foreign = await post(officer, PATH, body({ reportedForWorkerId: rivalWorker }));
    expect(foreign.statusCode, foreign.body).toBe(INVALID);
  });

  it('refuses an unrated unsafe condition, an unknown place and an amount', async () => {
    expect((await post(officer, PATH, body({ riskRating: null }))).statusCode).toBe(400);
    const nowhere = await post(officer, PATH, body({ locationNodeId: randomUUID() }));
    expect(refusal(nowhere)).toBe('REFERENCE_INVALID');
    const priced = await post(officer, PATH, body({ description: 'Costs AED 5,000 to repair.' }));
    expect(refusal(priced)).toBe('MONEY_IN_TEXT');
  });

  it('keeps a role limited to another place out', async () => {
    const elsewhere = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'FAR'))
      .id;
    const limited = await browserFor(await people().colleague(PROJECT_A1, officer, 'foreman'));
    await fixture.adminExec(
      `update project_member_roles set abac_conditions = $1
       where project_member_id in (select id from project_members where user_id = $2)`,
      [JSON.stringify({ locations: [elsewhere] }), limited.userId],
    );
    const here = await raise(officer);
    const there = await raise(officer, { locationNodeId: elsewhere });

    expect((await get(limited, `${PATH}/${here.id}`)).statusCode).toBe(NOT_FOUND);
    expect((await listed<Row>(limited, PATH)).map((row) => row.id)).toEqual([there.id]);
    expect((await post(limited, PATH, body())).statusCode).toBe(FORBIDDEN);
  });
});

describe('correcting an open observation', () => {
  it('is for the raising company, on the version it read, until it is assigned', async () => {
    const raised = await raise(foreman);
    const change = { description: 'No guard rail on the west edge.' };

    expect((await patch(rival, raised.id, 1, change)).statusCode).toBe(FORBIDDEN);
    expect((await patch(officer, raised.id, 7, change)).statusCode).toBe(CONFLICT);
    const unrated = await patch(officer, raised.id, 1, { riskRating: null });
    expect(unrated.statusCode, unrated.body).toBe(INVALID);
    const edited = await patch(officer, raised.id, 1, change);
    expect(edited.statusCode, edited.body).toBe(OK);

    expect((await assign(officer, raised.id, rival)).statusCode).toBe(OK);
    expect(refusal(await patch(officer, raised.id, 3, change))).toBe('OBSERVATION_NOT_OPEN');
  });
});
