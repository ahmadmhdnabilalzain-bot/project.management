/**
 * The two rules the register adds around the database: a consultant is appointed in any stage while
 * every other kind waits for the contracts stages, and an appointment does not end while its holder
 * has a role on another employer's contract.
 */
import { Controller, Inject, Param, Post } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PROJECT_STAGES, stageAllows } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Public } from '../src/platform/authz/public.decorator.js';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { BASE, startContractApp, USER } from './support/contract-app.js';
import { PARTY, PROJECT, seedContract, TENANT } from './support/contract-fixtures.js';

/**
 * No route ends a participation yet. This one calls the real service, so that its refusal is seen
 * as a client will see it, through the application's filter.
 */
@Controller()
class RemovalProbe {
  constructor(@Inject(ModuleRef) private readonly modules: ModuleRef) {}

  @Public()
  @Post('test/participants/:id/remove')
  remove(@Param('id') id: string) {
    return this.modules
      .get(ParticipantService, { strict: false })
      .remove({ tenantId: TENANT, actorUserId: USER.mainContractor }, id);
  }
}

let world: Awaited<ReturnType<typeof startContractApp>>;
let main: string;

const under = (kind: 'subcontract' | 'supply' | 'consultancy', contractor: string) => ({
  kind,
  parentContractId: main,
  parties: [
    { participantId: PARTY.mainContractor, role: 'employer' },
    { participantId: contractor, role: 'contractor' },
  ],
});
const subcontract = () => under('subcontract', PARTY.domestic);
const supply = () => under('supply', PARTY.supplier);
const consultancy = () => under('consultancy', PARTY.subConsultant);
const create = (payload: object, seat: 'mainContractor' | 'developer' = 'mainContractor') =>
  world.call(seat, 'POST', BASE, { payload });
/** The owner tier's two kinds: developer finance writes them. */
const owners = (kind: 'main' | 'other') => ({
  kind,
  parties: [
    { participantId: PARTY.developer, role: 'employer' },
    { participantId: PARTY.mepContractor, role: 'contractor' },
  ],
});

beforeAll(async () => {
  world = await startContractApp([RemovalProbe]);
  main = await seedContract(world.database, {
    kind: 'main',
    employer: PARTY.developer,
    contractor: PARTY.mainContractor,
  });
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const CASES = PROJECT_STAGES.flatMap((stage) => [
  { stage, earlyWorks: false },
  { stage, earlyWorks: true },
]);

describe('the stage of each kind', () => {
  it.each(CASES)('in $stage (early works: $earlyWorks)', async ({ stage, earlyWorks }) => {
    await world.setStage(stage, { earlyWorks });
    const appointed = await create(consultancy());
    expect(appointed.statusCode, appointed.body).toBe(201);
    const gated = [
      [subcontract(), 'mainContractor'],
      [supply(), 'mainContractor'],
      [owners('main'), 'developer'],
      [owners('other'), 'developer'],
    ] as const;
    for (const [body, seat] of gated) {
      const response = await create(body, seat);
      if (stageAllows('subcontract:create', stage, earlyWorks)) {
        expect(response.statusCode, response.body).toBe(201);
      } else {
        expect(response.statusCode, response.body).toBe(422);
        expect(response.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
      }
    }
  });

  it('closes changes and parties of a kind along with its creation', async () => {
    await world.setStage('construction');
    const { id } = (await create(subcontract())).json<{ id: string }>();
    await world.setStage('design');
    const patched = await world.call('mainContractor', 'PATCH', `${BASE}/${id}`, {
      payload: { title: 'Later' },
      ifMatch: 1,
    });
    const added = await world.call('mainContractor', 'POST', `${BASE}/${id}/parties`, {
      payload: { participantId: PARTY.mainContractor, role: 'administrator' },
    });
    for (const response of [patched, added]) {
      expect(response.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
    }
  });

  it('lets no create overtake a stage move that is committing', async () => {
    await world.setStage('construction');
    const mover = await world.postgres.adminPool.connect();
    try {
      await mover.query('begin');
      await mover.query('set local session_replication_role = replica');
      await mover.query(`update projects set stage = 'design' where id = $1`, [PROJECT]);
      const racing = create(subcontract());
      // Injected requests start when awaited or chained.
      const answered = racing.then((response) => response);
      await expect
        .poll(async () => (await world.rows('select 1 from pg_locks where not granted')).length, {
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
      await mover.query('commit');
      expect((await answered).json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
    } finally {
      mover.release();
    }
  });
});

describe('ending an appointment', () => {
  const remove = (participantId: string, actorUserId: string) =>
    world.app.get(ParticipantService).remove({ tenantId: TENANT, actorUserId }, participantId);
  const statusOf = async (participantId: string) =>
    (
      await world.rows<{ status: string }>('select status from participants where id = $1', [
        participantId,
      ])
    )[0]?.status;

  it('is refused while the holder works for another employer, naming the contract', async () => {
    await world.setStage('construction');
    const { reference } = (await create(subcontract())).json<{ reference: string }>();
    expect(reference).toBeTruthy();
    await expect(remove(PARTY.domestic, USER.developer)).rejects.toMatchObject({
      code: 'APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES',
      status: 422,
      message: expect.stringMatching(/contract \S+ of another employer/) as unknown,
    });
    expect(await statusOf(PARTY.domestic)).toBe('active');
  });

  it('does not name the contract to someone with no part in the project', async () => {
    // An administrator of the installation: a user with no seat on the project.
    const outsider = 'e0000000-0000-4000-8000-0000000000ff';
    await world.rows(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Outsider')`,
      [outsider, TENANT],
    );
    await expect(remove(PARTY.domestic, outsider)).rejects.toMatchObject({
      message: expect.stringContaining('a role on a contract of another employer') as unknown,
    });
  });

  it('is allowed to the employer of every contract the holder has a role on', async () => {
    await expect(remove(PARTY.domestic, USER.mainContractor)).resolves.toMatchObject({
      status: 'removed',
    });
  });

  it('keeps its refusal apart from the hand-over rule for sole originators (GR015)', async () => {
    await world.rows(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       values ($1, $2, 'submittal', gen_random_uuid(), $3, 'originator', $3)`,
      [TENANT, PROJECT, PARTY.subConsultant],
    );
    // Another employer's contract: the appointment rule answers first.
    await expect(remove(PARTY.subConsultant, USER.developer)).rejects.toMatchObject({
      code: 'APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES',
    });
    // Its own employer passes that rule and meets the hand-over one.
    await expect(remove(PARTY.subConsultant, USER.mainContractor)).rejects.toMatchObject({
      rule: 'RECORDS_TO_HAND_OVER',
      code: 'RECORDS_TO_HAND_OVER',
      message: expect.stringContaining('Suspend it, or leave it suspended') as unknown,
      cause: { cause: { code: 'GR015' } },
    });
    const response = await world.app.inject({
      method: 'POST',
      url: `/api/test/participants/${PARTY.subConsultant}/remove`,
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'RECORDS_TO_HAND_OVER',
      title: 'Company Alone Responsible for Records',
      detail: expect.stringContaining('Suspend it, or leave it suspended') as unknown,
    });
    expect(await statusOf(PARTY.subConsultant)).toBe('active');
  });

  it('is never held up for a party with no contract role, nor is a suspension', async () => {
    await expect(remove(PARTY.otherDomestic, USER.developer)).resolves.toMatchObject({
      status: 'removed',
    });
    const participants = world.app.get(ParticipantService);
    await expect(
      participants.suspend({ tenantId: TENANT, actorUserId: USER.developer }, PARTY.subConsultant),
    ).resolves.toMatchObject({ status: 'suspended' });
  });
});
