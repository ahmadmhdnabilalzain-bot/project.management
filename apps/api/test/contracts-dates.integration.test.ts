/**
 * The contract-date ledger (AC-CON-14): who records and corrects a completion date, what every
 * participant reads, and what the database holds whatever the writer does.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContractDatesView } from '@pm/contracts';
import { ContractDates } from '../src/modules/contracts/contract-dates.service.js';
import { BASE, type Seat, startContractApp, USER } from './support/contract-app.js';
import { PARTY, PROJECT, scopeOf, seedContract, TENANT } from './support/contract-fixtures.js';

const PROJECT_DATES = `/api/v1/projects/${PROJECT}/contract-dates`;
const reason = 'Commencement letter of the employer';

let world: Awaited<ReturnType<typeof startContractApp>>;
let main: string;

const datesUrl = (id: string) => `${BASE}/${id}/dates`;
const newMain = () =>
  seedContract(world.database, {
    kind: 'main',
    employer: PARTY.developer,
    contractor: PARTY.mainContractor,
    roles: [[PARTY.pmc, 'pmc']],
  });
const versionOf = async (id: string) =>
  (await world.call('developer', 'GET', `${BASE}/${id}`)).json<{ rowVersion: number }>().rowVersion;
const read = async (id: string, seat: Seat = 'developer') =>
  (await world.call(seat, 'GET', datesUrl(id))).json<ContractDatesView>();
const initial = (dateAfter = '2027-06-30') => ({ kind: 'initial', dateAfter, reason });
const correction = (dateAfter: string, correctsSeq = 1) => ({
  kind: 'correction',
  dateAfter,
  reason,
  correctsSeq,
});
const append = async (
  id: string,
  payload: object,
  options: { seat?: Seat; ifMatch?: number; key?: string } = {},
) => {
  const { seat = 'developer', ifMatch = await versionOf(id), key } = options;
  return world.call(seat, 'POST', datesUrl(id), {
    payload,
    ifMatch,
    ...(key === undefined ? {} : { key }),
  });
};
const recorded = async () => {
  const id = await newMain();
  const response = await append(id, initial());
  expect(response.statusCode, response.body).toBe(201);
  return id;
};
const code = (response: Awaited<ReturnType<typeof append>>) =>
  response.json<{ code: string }>().code;

const extend = (id: string, daysAccepted: number) =>
  world.database.withScope({ ...scopeOf(PARTY.developer), partyOrgId: PARTY.developer }, (tx) =>
    world.app.get(ContractDates).appendAccepted(
      tx,
      {
        principal: {
          userId: USER.developer,
          tenantId: TENANT,
          orgId: PARTY.developer,
          partyType: 'developer',
          assignments: [],
        },
        projectId: PROJECT,
        participantId: PARTY.developer,
      },
      id,
      { eotClaimId: randomUUID(), daysAccepted, reason: 'Extension of time accepted' },
    ),
  );

beforeAll(async () => {
  world = await startContractApp();
  await world.setStage('construction');
  main = await newMain();
}, 180_000);

afterAll(async () => {
  await world.stop();
});

describe('recording and correcting the completion date', () => {
  it('reads as not set for the primary main contract before anything is recorded', async () => {
    const response = await world.call('leadConsultant', 'GET', PROJECT_DATES);
    expect(response.json()).toEqual({
      contractId: main,
      initialCompletionDate: null,
      currentCompletionDate: null,
      adjustments: [],
    });
  });

  it('takes the first date once, with its version and location, and replays it', async () => {
    const key = randomUUID();
    const ifMatch = await versionOf(main);
    const response = await append(main, initial(), { key, ifMatch });
    expect(response.statusCode, response.body).toBe(201);
    expect(response.headers.location).toBe(datesUrl(main));
    expect(response.headers.etag).toBe(`"${String(ifMatch + 1)}"`);
    const replay = await append(main, initial(), { key, ifMatch });
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(response.json());
    const second = await append(main, initial('2027-07-30'));
    expect([second.statusCode, code(second)]).toEqual([422, 'CONTRACT_DATE_ALREADY_SET']);
  });

  it('keeps every entry, a correction naming the one it corrects', async () => {
    const id = await recorded();
    const response = await append(id, correction('2027-07-10'));
    expect(response.statusCode, response.body).toBe(201);
    const view = await read(id);
    expect(view).toMatchObject({
      initialCompletionDate: '2027-06-30',
      currentCompletionDate: '2027-07-10',
    });
    expect(view.adjustments).toMatchObject([
      { seq: 1, kind: 'initial', daysDelta: 0, correctsSeq: null, reason },
      { seq: 2, kind: 'correction', daysDelta: 10, correctsSeq: 1, reason },
    ]);
  });

  it.each([['a correction before any date', correction('2027-07-10'), 'CONTRACT_DATE_NOT_SET']])(
    'refuses %s',
    async (_name, payload, expected) => {
      const response = await append(await newMain(), payload);
      expect([response.statusCode, code(response)]).toEqual([422, expected]);
    },
  );

  it('refuses a correction of an entry the contract does not have', async () => {
    const response = await append(await recorded(), correction('2027-07-10', 7));
    expect([response.statusCode, code(response)]).toEqual([
      422,
      'CONTRACT_DATE_CORRECTION_INVALID',
    ]);
  });

  it('needs the version the caller read', async () => {
    const id = await recorded();
    const stale = await append(id, correction('2027-07-10'), { ifMatch: 1 });
    expect([stale.statusCode, code(stale)]).toEqual([409, 'STALE_VERSION']);
    const bare = await world.call('developer', 'POST', datesUrl(id), {
      payload: correction('2027-07-10'),
    });
    expect(bare.statusCode).toBe(428);
    expect((await read(id)).adjustments).toHaveLength(1);
  });

  it('lets one of two writers from the same version through', async () => {
    const id = await recorded();
    const ifMatch = await versionOf(id);
    const both = await Promise.all(
      ['2027-07-10', '2027-07-20'].map((date) => append(id, correction(date), { ifMatch })),
    );
    expect(both.map((response) => response.statusCode).sort()).toEqual([201, 409]);
  });

  it('refuses an amount in the reason', async () => {
    const id = await recorded();
    const payload = { ...correction('2027-07-10'), reason: 'Penalty of AED 5,000,000 agreed' };
    const response = await append(id, payload);
    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
    expect((await read(id)).adjustments).toHaveLength(1);
  });

  it('records a date on a main contract only', async () => {
    const sub = await seedContract(world.database, {
      kind: 'subcontract',
      parent: main,
      employer: PARTY.mainContractor,
      contractor: PARTY.domestic,
    });
    const response = await append(sub, initial(), { seat: 'mainContractor' });
    expect([response.statusCode, code(response)]).toEqual([422, 'CONTRACT_DATE_NOT_MAIN']);
  });

  it('waits for the contracts stages', async () => {
    const id = await newMain();
    await world.setStage('appointment');
    try {
      const response = await append(id, initial());
      expect([response.statusCode, code(response)]).toEqual([422, 'STAGE_GATE_CLOSED']);
    } finally {
      await world.setStage('construction');
    }
  });
});

describe('who writes and who reads', () => {
  it.each(['representative', 'pmc', 'mainContractor', 'leadConsultant'] as const)(
    'refuses the %s, who reads the date and its reasons',
    async (seat) => {
      const id = await recorded();
      const response = await append(id, correction('2027-07-10'), { seat });
      expect(response.statusCode, response.body).toBe(403);
      expect((await read(id, seat)).adjustments).toMatchObject([{ reason }]);
    },
  );

  it('records the change in the audit log and as an event, without its text', async () => {
    const id = await recorded();
    const events = await world.rows<{ text: string }>(
      `select payload::text as text from outbox_event
        where event_type = 'contract_date.adjusted.v1' and payload->>'contract_id' = $1`,
      [id],
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.text).not.toContain(reason);
    const audit = await world.rows(
      `select 1 from audit_event where action = 'contract_date.appended' and record_id = $1`,
      [id],
    );
    expect(audit).toHaveLength(1);
  });
});

describe('what the database holds', () => {
  it('gives concurrent extensions consecutive entries and one chain of dates', async () => {
    const id = await recorded();
    await Promise.all([extend(id, 10), extend(id, 5)]);
    const { adjustments, currentCompletionDate } = await read(id);
    expect(adjustments.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    expect(currentCompletionDate).toBe('2027-07-15');
  });

  it('refuses an extension where no date is recorded', async () => {
    await expect(extend(await newMain(), 3)).rejects.toMatchObject({
      code: 'CONTRACT_DATE_NOT_SET',
    });
  });

  it.each([
    `update contract_date_entries set reason = 'Rewritten' where contract_id = $1`,
    'delete from contract_date_entries where contract_id = $1',
  ])('never lets an entry change, even by the owner: %s', async (statement) => {
    const id = await recorded();
    await expect(world.rows(statement, [id])).rejects.toThrow(/never changed or deleted/);
  });

  it('takes no new date once the contractor has left the project', async () => {
    const id = await recorded();
    const setStatus = async (status: string) => {
      const client = await world.postgres.adminPool.connect();
      try {
        await client.query('set session_replication_role = replica');
        await client.query('update participants set status = $1 where id = $2', [
          status,
          PARTY.mainContractor,
        ]);
        await client.query('set session_replication_role = origin');
      } finally {
        client.release();
      }
    };
    await setStatus('removed');
    try {
      const response = await append(id, correction('2027-07-10'));
      expect([response.statusCode, code(response)]).toEqual([422, 'CONTRACT_TERMINATED']);
    } finally {
      await setStatus('active');
    }
  });

  const insertAs = (party: string, contractId: string) =>
    world.database.withScope({ ...scopeOf(party), partyOrgId: party }, (tx) =>
      tx.execute(sql`
        insert into contract_date_entries
          (tenant_id, project_id, contract_id, seq, kind, date_after, days_delta, reason,
           entered_by_participant_id)
        values (${TENANT}, ${PROJECT}, ${contractId}, 1, 'initial', '2027-06-30', 0, 'Direct',
                ${party})`),
    );

  it.each([
    ['the contractor of the contract', PARTY.mainContractor],
    ['a company that is not on it', PARTY.leadConsultant],
  ])('refuses a direct write by %s', async (_name, party) => {
    const id = await newMain();
    await expect(insertAs(party, id)).rejects.toMatchObject({ cause: { code: '42501' } });
    expect((await read(id)).adjustments).toEqual([]);
  });

  it('keeps a reference one in any letter case', async () => {
    const [first, second] = [await newMain(), await newMain()];
    await expect(
      world.rows(
        `update contract set reference = (select lower(reference) from contract where id = $1)
          where id = $2`,
        [first, second],
      ),
    ).rejects.toMatchObject({ constraint: 'contract_reference_folded_uq' });
  });
});
