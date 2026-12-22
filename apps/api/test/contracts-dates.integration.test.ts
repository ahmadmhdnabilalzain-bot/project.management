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
const correction = (dateAfter: string, correctsSeq = 1, lastSeq = 1) => ({
  kind: 'correction',
  dateAfter,
  reason,
  correctsSeq,
  lastSeq,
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

const extend = (
  id: string,
  daysAccepted: number,
  eotClaimId: string = randomUUID(),
  text = 'Extension of time accepted',
) =>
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
      { eotClaimId, daysAccepted, reason: text },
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
      lastSeq: 0,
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
      initialCompletionDate: '2027-07-10',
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

  it('adds the accepted days again on a corrected first date', async () => {
    const id = await newMain();
    await append(id, initial('2026-06-30'));
    await extend(id, 30);
    await extend(id, 30);
    const response = await append(id, correction('2027-06-30', 1, 3));
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      lastSeq: 4,
      initialCompletionDate: '2027-06-30',
      currentCompletionDate: '2027-08-29',
    });
    const view = await read(id);
    expect(view.adjustments.map((entry) => entry.dateAfter)).toEqual([
      '2026-06-30',
      '2026-07-30',
      '2026-08-29',
      '2027-08-29',
    ]);
    expect(view.adjustments[3]).toMatchObject({ dateStated: '2027-06-30', daysDelta: 365 });
  });

  it('refuses a correction that has not seen an accepted extension', async () => {
    const id = await recorded();
    const ifMatch = await versionOf(id);
    await extend(id, 30);
    const stale = await append(id, correction('2027-07-10'), { ifMatch });
    expect([stale.statusCode, code(stale)]).toEqual([409, 'STALE_VERSION']);
    expect((await read(id)).currentCompletionDate).toBe('2027-07-30');
  });

  it('never loses an extension accepted while a correction is made', async () => {
    const id = await recorded();
    const [response] = await Promise.all([append(id, correction('2027-07-10')), extend(id, 30)]);
    const { currentCompletionDate } = await read(id);
    // Either the correction came first and the days are on top, or it was refused.
    expect(currentCompletionDate).toBe(response.statusCode === 201 ? '2027-08-09' : '2027-07-30');
    expect([201, 409]).toContain(response.statusCode);
  });

  it('takes an extension back with zero days, and no further', async () => {
    const id = await recorded();
    await extend(id, 30);
    const below = await append(id, correction('2027-06-29', 2, 2));
    expect([below.statusCode, code(below)]).toEqual([422, 'CONTRACT_DATE_CORRECTION_INVALID']);
    const back = await append(id, correction('2027-06-30', 2, 2));
    expect(back.statusCode, back.body).toBe(201);
    expect((await read(id)).currentCompletionDate).toBe('2027-06-30');
  });

  it('corrects no correction', async () => {
    const id = await recorded();
    await append(id, correction('2027-07-10'));
    const response = await append(id, correction('2027-07-20', 2, 2));
    expect([response.statusCode, code(response)]).toEqual([
      422,
      'CONTRACT_DATE_CORRECTION_INVALID',
    ]);
  });

  it.each(['0000-01-01', '1999-12-31', '2101-01-01'])('refuses the date %s', async (dateAfter) => {
    const response = await append(await newMain(), initial(dateAfter));
    expect(response.statusCode, response.body).toBe(400);
  });

  it('refuses an extension that leaves the range', async () => {
    const id = await newMain();
    await append(id, initial('2100-12-01'));
    await expect(extend(id, 31)).rejects.toMatchObject({ code: 'CONTRACT_DATE_OUT_OF_RANGE' });
    await expect(extend(id, 0)).rejects.toThrow(RangeError);
    expect((await read(id)).lastSeq).toBe(1);
  });

  it('moves the date once for one claim', async () => {
    const id = await recorded();
    const claim = randomUUID();
    await extend(id, 30, claim);
    await expect(extend(id, 30, claim)).rejects.toMatchObject({
      code: 'CONTRACT_DATE_CLAIM_APPLIED',
    });
    expect((await read(id)).currentCompletionDate).toBe('2027-07-30');
  });

  it('refuses a replay once the role is taken away', async () => {
    const id = await newMain();
    const key = randomUUID();
    const ifMatch = await versionOf(id);
    expect((await append(id, initial(), { key, ifMatch })).statusCode).toBe(201);
    world.withoutRole.add('developer');
    try {
      const replay = await append(id, initial(), { key, ifMatch });
      expect(replay.statusCode, replay.body).toBe(403);
    } finally {
      world.withoutRole.delete('developer');
    }
  });

  it('refuses an amount from a caller of the port', async () => {
    const id = await recorded();
    await expect(extend(id, 3, randomUUID(), 'Penalty of AED 5,000,000')).rejects.toMatchObject({
      status: 422,
    });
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
    const aggregate = await world.rows(
      `select aggregate_type, aggregate_version::int as version from outbox_event
        where event_type = 'contract_date.adjusted.v1' and aggregate_id = $1`,
      [id],
    );
    expect(aggregate).toEqual([{ aggregate_type: 'contract_dates', version: 1 }]);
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

  /** A write past the application: under `party`'s own scope, so row security applies. */
  const insertAs = (
    party: string,
    contractId: string,
    over: { enteredBy?: string; kind?: 'initial' | 'eot_accepted'; seq?: number } = {},
  ) => {
    const { enteredBy = party, kind = 'initial', seq = 1 } = over;
    const extension = kind === 'eot_accepted';
    return world.database.withScope({ ...scopeOf(party), partyOrgId: party }, (tx) =>
      tx.execute(sql`
        insert into contract_date_entries
          (tenant_id, project_id, contract_id, seq, kind, date_before, date_after, days_delta,
           eot_claim_id, reason, entered_by_participant_id)
        values (${TENANT}, ${PROJECT}, ${contractId}, ${seq}, ${kind},
                ${extension ? '2027-06-30' : null}, ${extension ? '2027-07-10' : '2027-06-30'},
                ${extension ? 10 : 0}, ${extension ? randomUUID() : null}, 'Direct', ${enteredBy})`),
    );
  };
  const refusedBy = (sqlState: string) => ({ cause: { code: sqlState } });

  it.each([
    ['the contractor of the contract', PARTY.mainContractor, {}],
    ['a company that is not on it', PARTY.leadConsultant, {}],
    ['the employer under another company', PARTY.developer, { enteredBy: PARTY.mainContractor }],
  ])('refuses a direct write by %s', async (_name, party, over) => {
    const id = await newMain();
    await expect(insertAs(party, id, over)).rejects.toMatchObject(refusedBy('42501'));
    expect((await read(id)).adjustments).toEqual([]);
  });

  it.each([
    ['the contractor', PARTY.mainContractor],
    ['the PMC', PARTY.pmc],
    ['a company outside the contract', PARTY.leadConsultant],
  ])('lets %s grant no extension', async (_name, party) => {
    const id = await recorded();
    await expect(insertAs(party, id, { kind: 'eot_accepted', seq: 2 })).rejects.toMatchObject(
      refusedBy('42501'),
    );
  });

  it('lets the engineer of the contract append an accepted extension', async () => {
    const id = await seedContract(world.database, {
      kind: 'main',
      employer: PARTY.developer,
      contractor: PARTY.mainContractor,
      roles: [[PARTY.leadConsultant, 'engineer']],
    });
    await append(id, initial());
    await insertAs(PARTY.leadConsultant, id, { kind: 'eot_accepted', seq: 2 });
    expect((await read(id)).currentCompletionDate).toBe('2027-07-10');
  });

  it('refuses an entry that does not continue the chain', async () => {
    const id = await recorded();
    await expect(
      insertAs(PARTY.developer, id, { kind: 'eot_accepted', seq: 3 }),
    ).rejects.toMatchObject(refusedBy('40001'));
  });

  /** Written by the owner of the database, past row security: the constraints still hold. */
  const row = {
    contract_kind: 'main',
    seq: 2,
    kind: 'correction',
    date_before: '2027-06-30',
    date_after: '2027-07-10',
    days_delta: 10,
    corrects_seq: 1,
    date_stated: '2027-07-10',
    eot_claim_id: null as string | null,
    reason: 'Direct',
    entered_at: '2000-01-01T00:00:00Z',
  };
  const insertRow = async (id: string, over: Partial<Record<keyof typeof row, unknown>>) => {
    const values = { ...row, ...over };
    const columns = Object.keys(values);
    await world.rows(
      `insert into contract_date_entries
         (tenant_id, project_id, contract_id, entered_by_participant_id, ${columns.join(', ')})
       values ($1, $2, $3, $4, ${columns.map((_column, at) => `$${String(at + 5)}`).join(', ')})`,
      [TENANT, PROJECT, id, PARTY.developer, ...Object.values(values)],
    );
  };

  it.each([
    ['main_only', { contract_kind: 'subcontract' }],
    ['days_match', { days_delta: 9 }],
    ['correction_names_entry', { corrects_seq: null }],
    ['correction_states_date', { date_stated: null }],
    ['dates_in_range', { date_stated: '2101-01-01' }],
    ['eot_has_claim', { kind: 'eot_accepted', corrects_seq: null, date_stated: null }],
    ['reason_not_blank', { reason: '  ' }],
  ])('holds the check %s', async (name, over) => {
    await expect(insertRow(await recorded(), over)).rejects.toMatchObject({
      constraint: `contract_date_entries_${name}`,
    });
  });

  it('stamps the time of entry itself', async () => {
    const id = await recorded();
    await insertRow(id, {});
    const view = await read(id);
    expect(view.adjustments[1]?.decidedAt.startsWith('2000')).toBe(false);
  });

  const setStatus = async (participantId: string, status: string) => {
    const client = await world.postgres.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query('update participants set status = $1 where id = $2', [
        status,
        participantId,
      ]);
      await client.query('set session_replication_role = origin');
    } finally {
      client.release();
    }
  };
  const withStatus = async (participantId: string, status: string, run: () => Promise<void>) => {
    await setStatus(participantId, status);
    try {
      await run();
    } finally {
      await setStatus(participantId, 'active');
    }
  };

  /** The session of a suspended company says so; a removed one gets no session at all. */
  it.each([
    ['suspended', 403, '42501'],
    // To the database, a contract whose employer has gone is over.
    ['removed', 409, '23514'],
  ])('takes nothing from a %s employer', async (status, answer, sqlState) => {
    const id = await recorded();
    const ifMatch = await versionOf(id);
    await withStatus(PARTY.developer, status, async () => {
      if (status === 'suspended') world.suspended.add('developer');
      try {
        const response = await append(id, correction('2027-07-10'), { ifMatch });
        expect(response.statusCode, response.body).toBe(answer);
      } finally {
        world.suspended.delete('developer');
      }
      await expect(
        insertAs(PARTY.developer, id, { kind: 'eot_accepted', seq: 2 }),
      ).rejects.toMatchObject(refusedBy(sqlState));
    });
    expect((await read(id)).adjustments).toHaveLength(1);
  });

  it('does not treat a suspended contractor as the end of the contract', async () => {
    const id = await recorded();
    await withStatus(PARTY.mainContractor, 'suspended', async () => {
      const response = await append(id, correction('2027-07-10'));
      expect(response.statusCode, response.body).toBe(201);
    });
  });

  it('takes no new date once the contractor has left the project', async () => {
    const id = await recorded();
    await withStatus(PARTY.mainContractor, 'removed', async () => {
      const response = await append(id, correction('2027-07-10'));
      expect([response.statusCode, code(response)]).toEqual([422, 'CONTRACT_TERMINATED']);
    });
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
