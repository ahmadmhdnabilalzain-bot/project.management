/**
 * A company's distribution lists, through real sessions: its own, and nothing of them for any
 * other company.
 */
import type { DistributionList, DistributionLists } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, run, startStory, stopStory } from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

type Who = Parameters<typeof call>[0];

const participants = new Map<string, string>();
const participant = (organisation: string): string => participants.get(organisation) ?? '';

beforeAll(async () => {
  await startStory();
  const { rows } = await run(`select id, organisation_id from participants where project_id = $1`, [
    IDS.projectA1,
  ]);
  for (const row of rows as { id: string; organisation_id: string }[]) {
    participants.set(row.organisation_id, row.id);
  }
}, 240_000);
afterAll(stopStory);

const list = (to: string[] = [IDS.consultant], name = 'Structure, to the consultant') => ({
  name,
  docTypes: ['drawing_revision'],
  disciplines: ['STR'],
  purposeDefault: 'for_construction',
  members: to.map((organisation) => ({ participantId: participant(organisation), kind: 'to' })),
});

const read = async (who: Who): Promise<DistributionList[]> => {
  const response = await call(who, 'GET', '/distribution-lists');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DistributionLists>().data;
};
const create = (who: Who, body: object = list()) =>
  call(who, 'POST', '/distribution-lists', { body });
const replace = (who: Who, id: string, version: number | undefined, body: object) =>
  call(who, 'PUT', `/distribution-lists/${id}`, {
    body,
    ...(version === undefined ? {} : { version }),
  });
const retire = (who: Who, id: string, version: number) =>
  call(who, 'POST', `/distribution-lists/${id}/retire`, { version });

describe('a distribution list', () => {
  let made: DistributionList;

  it('is made by one who may send, and read with its companies', async () => {
    const response = await create('checker', list([IDS.consultant, IDS.client]));

    expect(response.statusCode, response.body).toBe(201);
    made = response.json<DistributionList>();
    expect(made).toMatchObject({
      rowVersion: 1,
      disciplines: ['STR'],
      members: [
        { organisationId: IDS.client, name: 'Client' },
        { organisationId: IDS.consultant, name: 'Consultant' },
      ],
    });
    expect(await read('manager')).toEqual([made]);
  });

  it('does not exist for another company', async () => {
    expect(await read('resident')).toEqual([]);
    expect((await replace('resident', made.id, 1, list([IDS.contractor]))).statusCode).toBe(404);
    expect((await retire('resident', made.id, 1)).statusCode).toBe(404);
  });

  it('is closed to one who may only read transmittals', async () => {
    for (const who of ['engineer', 'developer'] as const) {
      expect((await call(who, 'GET', '/distribution-lists')).statusCode).toBeGreaterThan(400);
      expect((await create(who)).statusCode).toBeGreaterThan(400);
    }
    expect(await read('checker')).toHaveLength(1);
  });

  it.each([
    ['its own company', () => list([IDS.contractor])],
    ['a company without a login', () => list([IDS.subcontractor])],
    [
      'nobody of the project',
      () => ({ ...list(), members: [{ participantId: crypto.randomUUID(), kind: 'to' }] }),
    ],
  ])('refuses %s as a member', async (_, body) => {
    const response = await create('checker', body());

    expect(response.statusCode, response.body).toBe(422);
    expect(await read('checker')).toHaveLength(1);
  });

  it('refuses a company that is suspended on the project', async () => {
    const status = (value: string) =>
      run(`update participants set status = $2 where id = $1`, [participant(IDS.client), value]);
    await status('suspended');
    try {
      expect((await create('checker', list([IDS.client]))).statusCode).toBe(422);
    } finally {
      await status('active');
    }
  });

  it('is replaced only from the version that was read', async () => {
    const next = { ...list([IDS.client]), name: 'To the client' };

    expect((await replace('checker', made.id, undefined, next)).statusCode).toBe(428);
    expect((await replace('checker', made.id, 7, next)).statusCode).toBe(409);
    const response = await replace('checker', made.id, 1, next);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      name: 'To the client',
      rowVersion: 2,
      members: [{ organisationId: IDS.client }],
    });
  });

  it('is gone from the lists once retired, and audited at each change', async () => {
    expect((await retire('checker', made.id, 1)).statusCode).toBe(409);
    expect((await retire('checker', made.id, 2)).statusCode).toBe(204);

    expect(await read('checker')).toEqual([]);
    expect((await replace('checker', made.id, 3, list())).statusCode).toBe(404);
    const { rows } = await run(
      `select action from audit_event where record_id = $1 order by occurred_at`,
      [made.id],
    );
    expect(rows).toEqual([
      { action: 'distribution_list.created' },
      { action: 'distribution_list.changed' },
      { action: 'distribution_list.retired' },
    ]);
  });
});

describe('a member of a list', () => {
  it('is of the company that owns the list, whoever writes it', async () => {
    // Past row security, as the owner of the database: the key itself must refuse it.
    await expect(
      run(
        `insert into distribution_list_members
           (list_id, tenant_id, project_id, owner_org_id, participant_id, kind)
         select id, tenant_id, project_id, gen_random_uuid(), gen_random_uuid(), 'to'
           from distribution_lists limit 1`,
        [],
      ),
    ).rejects.toThrow('distribution_list_members_list_fk');
  });
});
