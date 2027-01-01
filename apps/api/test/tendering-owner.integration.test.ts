import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import {
  draft,
  type Member,
  ownerTender,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

/** The owner's main-contract and MEP tenders, through real sessions (tender design 4.2). */
let world: TenderWorld;
let consultant: Member;
let developer: Member;

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  ({ consultant, developer } = world.members);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const one = (id: string) => `${tendersUrl()}/${id}`;

const drafted = async (titleEn: string, kind?: 'main_contract' | 'mep_contract') => {
  const response = await draft(consultant, ownerTender(developer.participantId, kind, titleEn));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
};

const listed = async (member: Member) => {
  const response = await member.browser.request('GET', tendersUrl());
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: { id: string }[] }>().data.map(({ id }) => id);
};

const rename = (member: Member, id: string) =>
  member.browser.request('PATCH', one(id), writeHeaders({ 'if-match': '"1"' }), undefined, {
    titleEn: 'Renamed',
  });

describe("the lead consultant drafting the owner's tender", () => {
  it.each(['main_contract', 'mep_contract'] as const)(
    'creates a %s tender with the developer as employer and itself as runner',
    async (kind) => {
      const id = await drafted(`Draft ${kind}`, kind);

      const read = await consultant.browser.request('GET', one(id));
      expect(read.json()).toMatchObject({ kind, status: 'draft', parentContractId: null });
      const party = await world.run(
        `select participant_id, role from tender_party where tender_id = $1 order by role`,
        [id],
      );
      expect(party).toEqual([
        { participant_id: developer.participantId, role: 'employer' },
        { participant_id: consultant.participantId, role: 'runner' },
      ]);
    },
  );

  it('changes its draft', async () => {
    const response = await rename(consultant, await drafted('To rename'));

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ titleEn: 'Renamed', rowVersion: 2 });
  });
});

describe('the developer as employer', () => {
  it('reads and lists the tender, and may not change it', async () => {
    const id = await drafted('For the owner');

    expect((await developer.browser.request('GET', one(id))).statusCode).toBe(200);
    expect(await listed(developer)).toContain(id);
    expect((await rename(developer, id)).statusCode).toBe(403);
  });

  it('may not draft one', async () => {
    const response = await draft(developer, ownerTender(developer.participantId));

    expect(response.statusCode, response.body).toBe(403);
  });
});

describe('everybody who is not on the tender', () => {
  it.each(['runner', 'otherContractor', 'pmc'] as const)(
    'is not told to %s that it exists',
    async (key) => {
      const id = await drafted(`Hidden from ${key}`);
      const member = world.members[key];

      expect((await member.browser.request('GET', one(id))).statusCode).toBe(404);
      expect((await rename(member, id)).statusCode).toBe(404);
      expect(await listed(member)).not.toContain(id);
    },
  );

  it.each(['runner', 'developer', 'pmc'] as const)(
    'refuses %s the draft of an owner tender',
    async (key) => {
      const response = await draft(world.members[key], ownerTender(developer.participantId));

      expect(response.statusCode, response.body).toBe(403);
    },
  );
});

describe('the request', () => {
  it.each([
    ['a contractor', () => world.members.runner.participantId],
    ['the consultant itself', () => consultant.participantId],
    ['nobody', () => randomUUID()],
  ])('refuses %s as the employer', async (_label, participantId) => {
    const response = await draft(consultant, ownerTender(participantId()));

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('says when a developer becomes active, to a buyer whose developer never signed in', async () => {
    const setStatus = (status: string) =>
      world.run(`update participants set status = $2 where id = $1`, [
        developer.participantId,
        status,
      ]);
    await setStatus('invited');
    try {
      const response = await draft(consultant, ownerTender(developer.participantId));

      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({
        code: 'REFERENCE_INVALID',
        detail: expect.stringContaining(
          'is not an active developer of this project. A developer is active once its administrator has signed in.',
        ) as string,
      });
    } finally {
      await setStatus('active');
    }
  });

  it.each([
    ['a parent contract on an owner tender', { parentContractId: randomUUID() }],
    ['no employer', { employerParticipantId: undefined }],
  ])('refuses %s', async (_label, change) => {
    const body = { ...ownerTender(developer.participantId), ...change };

    expect((await draft(consultant, body)).statusCode).toBe(400);
  });

  it('refuses a subcontract tender with an employer', async () => {
    const body = {
      ...subcontract(world.members.runner),
      employerParticipantId: developer.participantId,
    };

    expect((await draft(world.members.runner, body)).statusCode).toBe(400);
  });
});

describe('the stage of the project', () => {
  const moveTo = (stage: string) =>
    world.run(
      `insert into project_stage_transitions
         (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
          evidence_id)
       select tenant_id, id, stage, $1, 'guard_met', 'Test', 'contract', gen_random_uuid()
         from projects`,
      [stage],
    );

  it('keeps a main contract tender to design and tender, and allows MEP afterwards', async () => {
    const draftInDesign = await drafted('Drafted in design');

    await moveTo('tender');
    const inTender = await drafted('Drafted in tender');
    expect((await rename(consultant, inTender)).statusCode).toBe(200);

    for (const stage of ['award', 'construction']) {
      await moveTo(stage);
      const main = await draft(consultant, ownerTender(developer.participantId));
      expect(main.statusCode, `${stage}: ${main.body}`).toBe(422);
      expect(main.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
      expect((await rename(consultant, draftInDesign)).statusCode, stage).toBe(422);

      const mep = await draft(consultant, ownerTender(developer.participantId, 'mep_contract'));
      expect(mep.statusCode, `${stage}: ${mep.body}`).toBe(201);
    }
  });
});

/** The same rules with no service in the way (RULINGS §18). */
describe('the database', () => {
  const insert = (
    caller: Member,
    kind: string,
    employer: string | null,
    parent: string | null = null,
  ) =>
    world.database.withScope(
      { tenantId: TENANT, projectId: PROJECT, participantId: caller.participantId },
      (tx) =>
        tx.execute(sql`
          insert into tenders
            (tenant_id, project_id, kind, employer_participant_id, parent_contract_id, title_en)
          values (${TENANT}, ${PROJECT}, ${kind}, ${employer}, ${parent}, 'Direct')`),
    );
  const refusal = async (work: Promise<unknown>) => {
    try {
      await work;
    } catch (error) {
      return (error as { cause?: Error }).cause?.message ?? (error as Error).message;
    }
    throw new Error('the database accepted the write');
  };

  it('lets only the lead consultant create an owner tender', async () => {
    const work = insert(developer, 'mep_contract', developer.participantId);

    expect(await refusal(work)).toMatch(/only the active lead consultant/);
  });

  it('takes only a developer as the employer', async () => {
    const work = insert(consultant, 'mep_contract', world.members.runner.participantId);

    expect(await refusal(work)).toMatch(/active developer/);
  });

  it('refuses an owner tender without an employer or with a parent contract', async () => {
    expect(await refusal(insert(consultant, 'mep_contract', null))).toMatch(/active developer/);
    const parented = insert(
      consultant,
      'mep_contract',
      developer.participantId,
      world.members.runner.contractId,
    );
    expect(await refusal(parented)).toMatch(/tenders_parent_contract_by_kind/);
  });

  it('never lets the application change the employer', async () => {
    const id = await drafted('Fixed employer', 'mep_contract');
    const work = world.database.withScope(
      { tenantId: TENANT, projectId: PROJECT, participantId: consultant.participantId },
      (tx) => tx.execute(sql`update tenders set employer_participant_id = null where id = ${id}`),
    );

    expect(await refusal(work)).toMatch(/permission denied/);
  });

  it.each([
    ['suspended', `status = 'suspended'`],
    ['deleted', 'deleted_at = now()'],
  ])('refuses a %s developer, through the API and in the database', async (_label, change) => {
    await world.run(`update participants set ${change} where id = $1`, [developer.participantId]);
    try {
      const response = await draft(
        consultant,
        ownerTender(developer.participantId, 'mep_contract'),
      );
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
      const work = insert(consultant, 'mep_contract', developer.participantId);
      expect(await refusal(work)).toMatch(/active developer/);
    } finally {
      await world.run(
        `update participants set status = 'active', deleted_at = null
          where id = $1`,
        [developer.participantId],
      );
    }
  });

  /** So the "with a login" clause of the employer check has no case of its own to fail on. */
  it('cannot hold a developer without a login at all', async () => {
    const work = world.run(`update participants set access_mode = 'record_only' where id = $1`, [
      developer.participantId,
    ]);

    await expect(work).rejects.toMatchObject({ constraint: 'participants_access_mode_by_type' });
  });
});
