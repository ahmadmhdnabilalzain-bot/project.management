/**
 * Where an approved sample is kept, and the filters of the register (M16-3a), over the real
 * application and real sessions.
 */
import type { ApprovedSampleChoices, ApprovedSampleDetail, CustodyLog } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  commanded,
  decided,
  run,
  stopStory,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  addPlace,
  answered,
  entry,
  page,
  read,
  startRegisterStory,
} from './approved-sample-register.fixture.js';
import { codeOf, complete, location, log, started } from './material-samples.fixture.js';

const towerB = randomUUID();

beforeAll(async () => {
  await startRegisterStory();
  await addPlace(towerB, 'TB', 'Tower B');
});
afterAll(stopStory);

const path = (id: string) => `/approved-samples/${id}/custody-events`;

const moved = {
  eventKind: 'moved',
  placeKind: 'sample_room',
  placeText: 'Sample room SR-1, shelf B2',
  holderOrganisationId: IDS.consultant,
};

const record = (who: Person, id: string, changed: object = {}, key?: string) =>
  call(who, 'POST', path(id), {
    body: { ...moved, ...changed },
    ...(key === undefined ? {} : { key }),
  });

async function logOf(who: Person, id: string) {
  const response = await call(who, 'GET', path(id));
  expect(response.statusCode, response.body).toBe(200);
  return response.json<CustodyLog>().data;
}

const newEntry = async (changed: Parameters<typeof answered>[1] = {}) =>
  entry(await answered('approved', changed));

describe('the log of a sample', () => {
  it('starts where the sample was handed in', async () => {
    const { submittalId } = await started();
    await complete(submittalId);
    expect((await log('engineer', submittalId)).statusCode).toBe(201);
    await commanded('engineer', submittalId, 'submit');
    await decided('checker', submittalId, { outcome: 'approved' });
    await decided('resident', submittalId, { outcome: 'approved' });
    const listed = await entry(submittalId);

    expect(listed.custody).toMatchObject({
      state: 'recorded',
      placeText: 'Site office',
      holder: { nameEn: 'Contractor' },
    });
    expect(await logOf('developer', listed.id)).toMatchObject([
      { seq: 1, eventKind: 'recorded', placeKind: 'other' },
    ]);
  });

  it('is empty when nobody said where it was handed in', async () => {
    const listed = await newEntry();

    expect(listed.custody).toBeNull();
    expect(await logOf('engineer', listed.id)).toEqual([]);
  });

  it('is added to by who answers for it, holds it or approved it', async () => {
    const { id } = await newEntry();

    for (const who of ['developer', 'stranger'] as const) {
      const refused = await record(who, id);
      expect(refused.statusCode, `${who}: ${refused.body}`).toBe(403);
    }
    const first = await record('resident', id);
    expect(first.statusCode, first.body).toBe(201);
    const second = await record('engineer', id, { eventKind: 'loaned', placeKind: 'supplier' });
    expect(second.statusCode, second.body).toBe(201);

    expect(second.json<CustodyLog>().data.map((e) => [e.seq, e.eventKind])).toEqual([
      [1, 'moved'],
      [2, 'loaned'],
    ]);
    const now = await read('developer', id);
    expect(now.custody).toMatchObject({ state: 'loaned', holder: { nameEn: 'Consultant' } });
    expect(now.actions).toEqual([]);
    expect((await read('engineer', id)).actions).toContain('custody');
  });

  it('is added to by the sender when the answering company has no login', async () => {
    const { id } = await newEntry({ responsibleOrganisationId: IDS.subcontractor });
    expect((await record('stranger', id)).statusCode).toBe(403);

    const sent = await record('engineer', id);

    expect(sent.statusCode, sent.body).toBe(201);
    expect((await read('engineer', id)).actions).toContain('custody');
  });

  it('is not shown to a suspended company', async () => {
    const { id } = await newEntry();
    const standing = (status: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        IDS.consultant,
        status,
      ]);
    await standing('suspended');
    try {
      const refused = await call('resident', 'GET', path(id));
      expect(refused.statusCode, refused.body).toBe(403);
    } finally {
      await standing('active');
    }
  });

  it('is open to the company that holds the sample, while it holds it', async () => {
    const { id } = await newEntry();
    expect((await record('stranger', id)).statusCode).toBe(403);

    // Any company on the project can be given it, the client included.
    expect((await record('resident', id, { holderOrganisationId: IDS.client })).statusCode).toBe(
      201,
    );
    const back = await record('developer', id, { eventKind: 'returned' });
    expect(back.statusCode, back.body).toBe(403);
  });

  it('takes one entry for one request, however often it is sent', async () => {
    const { id } = await newEntry();
    const key = randomUUID();
    await record('resident', id, {}, key);
    const again = await record('resident', id, {}, key);

    expect(again.statusCode, again.body).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await logOf('resident', id)).toHaveLength(1);
  });

  it('refuses a company that is not on the project, an unknown place and an amount', async () => {
    const { id } = await newEntry();
    const cases = [
      [{ holderOrganisationId: randomUUID() }, 'REFERENCE_INVALID'],
      [{ placeLocationNodeId: randomUUID() }, 'REFERENCE_INVALID'],
      [{ note: 'Bought for AED 45.' }, 'MONEY_IN_TEXT'],
    ] as const;
    for (const [changed, code] of cases) {
      const refused = await record('resident', id, changed);
      expect(codeOf(refused), refused.body).toBe(code);
    }
    const nowhere = await record('resident', id, { placeKind: null, placeText: null });
    expect(nowhere.statusCode, nowhere.body).toBe(400);
    expect(await logOf('resident', id)).toEqual([]);
  });

  it('closes when the sample is gone, also after the approval is withdrawn', async () => {
    const { id, rowVersion } = await newEntry();
    await call('resident', 'POST', `/approved-samples/${id}/withdrawal`, {
      body: { reason: 'The maker no longer produces this range.' },
      version: rowVersion,
    });
    expect((await read('resident', id)).actions).toEqual(['custody']);
    const gone = await record('resident', id, {
      eventKind: 'disposed',
      placeKind: null,
      placeText: null,
    });
    expect(gone.statusCode, gone.body).toBe(201);

    const after = await record('resident', id);
    expect(codeOf(after), after.body).toBe('CUSTODY_CLOSED');
    expect((await read('resident', id)).actions).toEqual([]);
  });

  it('cannot be rewritten, not even by the database owner', async () => {
    const { id } = await newEntry();
    await record('resident', id);

    for (const statement of [
      `update sample_custody_events set place_text = 'x' where approved_sample_id = '${id}'`,
      `delete from sample_custody_events where approved_sample_id = '${id}'`,
    ]) {
      await expect(run(statement, [])).rejects.toThrow('append-only');
    }
  });

  it('is not found for an entry that does not exist', async () => {
    const id = randomUUID();

    expect((await call('resident', 'GET', path(id))).statusCode).toBe(404);
    expect((await record('resident', id)).statusCode).toBe(404);
  });
});

describe('the register’s filters', () => {
  const found = async (query: string) =>
    (await page('developer', query)).data.map((e: Pick<ApprovedSampleDetail, 'id'>) => e.id);

  it('find what holds at a place, and what names it', async () => {
    const atA = await newEntry({ usageLocationNodeIds: [location] });
    const atB = await newEntry({ usageLocationNodeIds: [towerB] });
    const wide = await newEntry({ appliesProjectWide: true, usageLocationNodeIds: [] });

    const holds = await found(`?locationNodeId=${towerB}`);
    expect(holds).toEqual(expect.arrayContaining([atB.id, wide.id]));
    expect(holds).not.toContain(atA.id);
    const names = await found(`?locationNodeId=${towerB}&locationMode=at`);
    expect(names).toContain(atB.id);
    expect(names).not.toContain(wide.id);

    const unknown = await call(
      'developer',
      'GET',
      `/approved-samples?locationNodeId=${randomUUID()}`,
    );
    expect(codeOf(unknown), unknown.body).toBe('REFERENCE_INVALID');
  });

  it('find by text, kind and company, and take a percent sign literally', async () => {
    const odd = await newEntry({
      manufacturer: 'Al Noor 100% Stone',
      responsibleOrganisationId: IDS.subcontractor,
    });

    for (const query of [
      '?q=noor',
      `?q=${encodeURIComponent('100% st')}`,
      `?q=${encodeURIComponent(odd.ref)}`,
      `?responsibleOrganisationId=${IDS.subcontractor}&q=noor`,
      '?categoryCode=tiles&systemCode=architectural_finishes&q=noor',
    ]) {
      expect(await found(query), query).toContain(odd.id);
    }
    for (const query of [
      `?q=${encodeURIComponent('%%')}`,
      '?systemCode=facade&q=noor',
      `?responsibleOrganisationId=${IDS.consultant}`,
    ]) {
      expect(await found(query), query).not.toContain(odd.id);
    }
  });

  it('show current approvals unless another standing is asked for', async () => {
    const { id, rowVersion } = await newEntry();
    await call('resident', 'POST', `/approved-samples/${id}/withdrawal`, {
      body: { reason: 'The maker no longer produces this range.' },
      version: rowVersion,
    });

    expect(await found('')).not.toContain(id);
    expect(await found('?status=withdrawn')).toContain(id);
  });
});

describe('what the register’s screens offer', () => {
  it('is every company and place of the project, to whoever reads the register', async () => {
    for (const who of ['engineer', 'resident', 'developer', 'stranger'] as const) {
      const response = await call(who, 'GET', '/approved-sample-choices');
      expect(response.statusCode, `${who}: ${response.body}`).toBe(200);
      const { companies, locations, truncated } = response.json<ApprovedSampleChoices>();
      expect(companies.map((company) => company.id)).toEqual(
        expect.arrayContaining([IDS.contractor, IDS.consultant, IDS.client]),
      );
      expect(locations.map((place) => place.code)).toEqual(['TA', 'TB']);
      expect(truncated).toBe(false);
    }
  });
});
