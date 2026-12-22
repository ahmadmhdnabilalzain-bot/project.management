/**
 * The guards of the register's writes: who is refused and how, the version a change is made from,
 * numbering beside typed references, what a typed text may hold, and the locks.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertAppointmentCanEnd } from '../src/modules/contracts/contract-appointment.js';
import { atCommit } from '../src/modules/contracts/contract-errors.js';
import { contract } from '../src/modules/contracts/persistence/schema.js';
import { BASE, type Seat, startContractApp, USER } from './support/contract-app.js';
import { PARTY, PROJECT, scopeOf, seedContract, TENANT } from './support/contract-fixtures.js';

const value = { currency: 'AED', contractSumMinor: 5000, contractSumAedMinor: 5000 };

let world: Awaited<ReturnType<typeof startContractApp>>;
let main: string;
let subcontractId: string;

const body = (extra: object = {}) => ({
  kind: 'subcontract',
  parentContractId: main,
  parties: [
    { participantId: PARTY.mainContractor, role: 'employer' },
    { participantId: PARTY.domestic, role: 'contractor' },
  ],
  ...extra,
});
const create = (extra: object = {}) =>
  world.call('mainContractor', 'POST', BASE, { payload: body(extra) });
const created = async (extra: object = {}) => {
  const response = await create(extra);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; reference: string; title: string | null }>();
};
const versionOf = async (contractId: string) =>
  (await world.call('developer', 'GET', `${BASE}/${contractId}`)).json<{ rowVersion: number }>()
    .rowVersion;
const auditCount = async (action: string) =>
  (await world.rows('select 1 from audit_event where action = $1', [action])).length;
const limitsUrl = () => `${BASE}/${main}/authority/${PARTY.pmc}`;
const limit = { role: 'pmc', delegationRef: null, approvalLimitMinor: 7000 };

beforeAll(async () => {
  world = await startContractApp();
  await world.setStage('construction');
  main = await seedContract(world.database, {
    kind: 'main',
    employer: PARTY.developer,
    contractor: PARTY.mainContractor,
    roles: [[PARTY.pmc, 'pmc']],
    sum: 9000n,
  });
  subcontractId = (await created({ commercial: value })).id;
}, 180_000);

afterAll(async () => {
  await world.stop();
});

describe('automatic numbers beside typed ones', () => {
  const next = (reference: string, ahead: number) =>
    reference.replace(/\d+$/, (digits) =>
      String(Number(digits) + ahead).padStart(digits.length, '0'),
    );

  it('passes over the numbers somebody typed', async () => {
    const { reference } = await created();
    await created({ reference: next(reference, 1) });
    await created({ reference: next(reference, 2).toLowerCase() });
    expect((await created()).reference).toBe(next(reference, 3));
    expect((await created()).reference).toBe(next(reference, 4));
  });

  it('keeps a typed reference off the register the other modules number from', async () => {
    await created({ reference: 'BLK-LHT-0001' });
    const taken = await world.rows(
      `select 1 from record_number_issue where number = 'BLK-LHT-0001'`,
    );
    expect(taken).toHaveLength(0);
  });

  it('refuses a typed reference another contract has, in any letter case', async () => {
    const { id, reference } = await created({ reference: 'MEP-Lot-1' });
    for (const taken of [reference, reference.toUpperCase()]) {
      const response = await create({ reference: taken });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'CONTRACT_REFERENCE_TAKEN' });
    }
    const renamed = await world.call('mainContractor', 'PATCH', `${BASE}/${subcontractId}`, {
      payload: { reference: 'mep-lot-1' },
      ifMatch: await versionOf(subcontractId),
    });
    expect(renamed.json()).toMatchObject({ code: 'CONTRACT_REFERENCE_TAKEN' });
    // Its own reference in another case is a correction, not a clash.
    const recased = await world.call('mainContractor', 'PATCH', `${BASE}/${id}`, {
      payload: { reference: 'MEP-LOT-1' },
      ifMatch: 1,
    });
    expect(recased.statusCode, recased.body).toBe(200);
  });
});

describe('typed and automatic numbers written at the same moment', () => {
  // Each pair races an automatic number against the same number typed in lower case.
  it('never leave two references that differ only in case, nor refuse an automatic one', async () => {
    const { reference } = await created();
    const digits = /\d+$/.exec(reference)?.[0] ?? '';
    const prefix = reference.slice(0, -digits.length);
    const typed = (ahead: number) =>
      `${prefix}${String(Number(digits) + ahead).padStart(digits.length, '0')}`.toLowerCase();
    for (let pair = 0; pair < 12; pair += 1) {
      const [automatic, byHand] = await Promise.all([
        create(),
        create({ reference: typed(pair * 2 + 1) }),
      ]);
      expect(automatic.statusCode, automatic.body).toBe(201);
      expect([201, 422], byHand.body).toContain(byHand.statusCode);
    }
    const twins = await world.rows(
      'select upper(reference) from contract group by upper(reference) having count(*) > 1',
    );
    expect(twins).toHaveLength(0);
  }, 60_000);
});

describe('a replay after the role is lost', () => {
  it('is refused, for a contract and for a party', async () => {
    const keys = { contract: randomUUID(), party: randomUUID() };
    const post = () =>
      world.call('mainContractor', 'POST', BASE, { payload: body(), key: keys.contract });
    const first = await post();
    expect(first.statusCode, first.body).toBe(201);
    const url = `${BASE}/${first.json<{ id: string }>().id}/parties`;
    const payload = { participantId: PARTY.mainContractor, role: 'administrator' };
    const give = () => world.call('mainContractor', 'POST', url, { payload, key: keys.party });
    expect((await give()).statusCode).toBe(201);
    world.withoutRole.add('mainContractor');
    try {
      for (const replay of [await post(), await give()]) {
        expect(replay.statusCode, replay.body).toBe(403);
      }
    } finally {
      world.withoutRole.delete('mainContractor');
    }
  });
});

describe('a contract without both contracting parties', () => {
  const lacking = {
    kind: 'main',
    parties: [
      { participantId: PARTY.developer, role: 'employer' },
      { participantId: PARTY.pmc, role: 'pmc' },
    ],
  };

  it('is refused before anything is written', async () => {
    const response = await world.call('developer', 'POST', BASE, { payload: lacking });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'CONTRACT_PARTIES_REQUIRED' });
  });

  it('and the refusal the database raises at COMMIT reads the same', async () => {
    const attempt = atCommit(() =>
      world.database.withScope(scopeOf(PARTY.mainContractor), (tx) =>
        tx.insert(contract).values({
          tenantId: TENANT,
          projectId: PROJECT,
          kind: 'subcontract',
          parentContractId: main,
          reference: randomUUID(),
          createdByParticipantId: PARTY.mainContractor,
        }),
      ),
    );
    await expect(attempt).rejects.toMatchObject({
      code: 'CONTRACT_PARTIES_REQUIRED',
      status: 422,
    });
  });
});

describe('typed text', () => {
  it.each([
    ['a NUL', 'A\u0000B'],
    ['a line break', 'A\nB'],
    ['a zero-width space', 'A\u200bB'],
    ['a direction mark', 'A\u202eB'],
    ['a no-break space', 'A\u00a0B'],
  ])('refuses %s in a reference', async (_name, reference) => {
    const response = await create({ reference });
    expect(response.statusCode, response.body).toBe(400);
  });

  it('refuses a NUL in a title and in a cursor', async () => {
    expect((await create({ title: 'A\u0000B' })).statusCode).toBe(400);
    const cursor = Buffer.from('A\u0000').toString('base64url');
    const listed = await world.call('developer', 'GET', `${BASE}?cursor=${cursor}`);
    expect(listed.statusCode, listed.body).toBe(400);
  });

  it('stores a reference composed and trimmed', async () => {
    const { reference } = await created({ reference: '  Cafe\u0301 7  ' });
    expect(reference).toBe('Caf\u00e9 7');
  });

  it('pages past the longest reference it allows', async () => {
    await created({ reference: '\u0639'.repeat(60) });
    let cursor: string | null = null;
    let seen = 0;
    do {
      const url = `${BASE}?limit=1${cursor === null ? '' : `&cursor=${cursor}`}`;
      const response = await world.call('developer', 'GET', url);
      expect(response.statusCode, response.body).toBe(200);
      cursor = response.json<{ nextCursor: string | null }>().nextCursor;
      seen += 1;
    } while (cursor !== null);
    const all = await world.rows('select 1 from contract');
    expect(seen).toBe(all.length);
  });
});

describe('where a new record is, and its version', () => {
  it('answers 201 with Location and ETag', async () => {
    const response = await create();
    const { id } = response.json<{ id: string }>();
    expect(response.headers.location).toBe(`${BASE}/${id}`);
    const followed = await world.call('developer', 'GET', String(response.headers.location));
    expect(followed.statusCode, followed.body).toBe(200);
    expect(response.headers.etag).toBe('"1"');
    const payload = { participantId: PARTY.mainContractor, role: 'administrator' };
    const added = await world.call('mainContractor', 'POST', `${BASE}/${id}/parties`, { payload });
    expect(added.headers.location).toBe(
      `${BASE}/${id}/parties/${PARTY.mainContractor}/roles/administrator`,
    );
    expect(added.headers.etag).toBe('"2"');
  });
});

describe('who sees a header and may not change it', () => {
  const seats: readonly Seat[] = ['representative', 'leadConsultant', 'quantitySurveyor'];

  it.each(seats)('%s is told 403, not 404', async (seat) => {
    const url = `${BASE}/${subcontractId}`;
    expect((await world.call(seat, 'GET', url)).statusCode).toBe(200);
    const writes = [
      world.call(seat, 'POST', BASE, { payload: body() }),
      world.call(seat, 'PATCH', url, { payload: { title: 'x' }, ifMatch: 1 }),
      world.call(seat, 'POST', `${url}/parties`, {
        payload: { participantId: PARTY.mainContractor, role: 'administrator' },
      }),
      world.call(seat, 'DELETE', `${url}/parties/${PARTY.mainContractor}/roles/administrator`, {
        ifMatch: 1,
      }),
    ];
    for (const response of await Promise.all(writes)) {
      expect(response.statusCode, response.body).toBe(403);
      expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('is told 404 for a contract that does not exist when it may write', async () => {
    const response = await world.call('mainContractor', 'PATCH', `${BASE}/${PARTY.developer}`, {
      payload: { title: 'x' },
      ifMatch: 1,
    });
    expect(response.statusCode).toBe(404);
  });

  it('cannot write a value or a limit with view_value alone', async () => {
    const url = `${BASE}/${subcontractId}/commercial`;
    expect((await world.call('quantitySurveyor', 'GET', url)).statusCode).toBe(200);
    const writes = [
      world.call('quantitySurveyor', 'PUT', url, {
        payload: { ...value, contractSumMinor: 1 },
        ifMatch: 1,
      }),
      world.call('quantitySurveyor', 'PUT', `${BASE}/${subcontractId}/authority/${PARTY.pmc}`, {
        payload: limit,
        ifMatch: await versionOf(subcontractId),
      }),
    ];
    for (const response of await Promise.all(writes)) {
      expect(response.statusCode, response.body).toBe(403);
      expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect((await world.call('mainContractor', 'GET', url)).json()).toMatchObject(value);
  });
});

describe('the version a change is made from', () => {
  it('guards the header', async () => {
    const stale = await world.call('mainContractor', 'PATCH', `${BASE}/${subcontractId}`, {
      payload: { title: 'Stale' },
      ifMatch: (await versionOf(subcontractId)) + 1,
    });
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('guards the removal of a party', async () => {
    const { id } = await created();
    const url = `${BASE}/${id}/parties`;
    const payload = { participantId: PARTY.mainContractor, role: 'administrator' };
    await world.call('mainContractor', 'POST', url, { payload });
    const role = `${url}/${PARTY.mainContractor}/roles/administrator`;
    expect((await world.call('mainContractor', 'DELETE', role)).statusCode).toBe(428);
    const stale = await world.call('mainContractor', 'DELETE', role, { ifMatch: 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    const removed = await world.call('mainContractor', 'DELETE', role, { ifMatch: 2 });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.headers.etag).toBe('"3"');
    const events = await world.rows<{ change: string }>(
      `select payload->>'change' as change from outbox_event
        where event_type = 'contract.party_changed.v1' and payload->>'contract_id' = $1
        order by aggregate_version`,
      [id],
    );
    expect(events.map((event) => event.change)).toEqual(['added', 'removed']);
    expect(await auditCount('contract_party.removed')).toBeGreaterThan(0);
  });

  it('guards the approval limits, whose reads are audited and never cached', async () => {
    const before = await auditCount('contract_authority.read');
    const read = await world.call('developer', 'GET', limitsUrl());
    expect(read.statusCode, read.body).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(await auditCount('contract_authority.read')).toBe(before + 1);
    const version = await versionOf(main);
    expect(read.headers.etag).toBe(`"${String(version)}"`);
    const put = (ifMatch?: number) =>
      world.call('developer', 'PUT', limitsUrl(), {
        payload: limit,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    expect((await put()).statusCode).toBe(428);
    expect((await put(version + 1)).statusCode).toBe(409);
    const set = await put(version);
    expect(set.statusCode, set.body).toBe(200);
    expect(set.headers['cache-control']).toBe('no-store');
    expect(set.headers.etag).toBe(`"${String(version + 1)}"`);
    expect((await put(version)).statusCode).toBe(409);
  });

  it('waits for the stage, for values and limits too', async () => {
    const version = await versionOf(main);
    await world.setStage('design');
    const writes = [
      world.call('developer', 'PUT', `${BASE}/${main}/commercial`, { payload: value, ifMatch: 1 }),
      world.call('developer', 'PUT', limitsUrl(), { payload: limit, ifMatch: version }),
    ];
    for (const response of await Promise.all(writes)) {
      expect(response.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
    }
    await world.setStage('construction');
  });
});

/** Each side of the appointment lock, held on a second connection while the other side tries. */
describe('the appointment lock', () => {
  const key = `hashtextextended('contract-appointment:' || $1, 0)`;
  const waiting = () =>
    expect
      .poll(
        async () =>
          (await world.rows(`select 1 from pg_locks where locktype = 'advisory' and not granted`))
            .length,
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);

  async function whileHeld<T>(mode: string, participantId: string, work: () => Promise<T>) {
    const holder = await world.postgres.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query(`select ${mode}(${key})`, [participantId]);
      const blocked = work();
      await waiting();
      await holder.query('commit');
      return await blocked;
    } finally {
      holder.release();
    }
  }

  it('makes giving a role wait for an appointment that is ending', async () => {
    const { id } = await created();
    const response = await whileHeld('pg_advisory_xact_lock', PARTY.mainContractor, () =>
      world
        .call('mainContractor', 'POST', `${BASE}/${id}/parties`, {
          payload: { participantId: PARTY.mainContractor, role: 'administrator' },
        })
        .then((answer) => answer),
    );
    expect(response.statusCode, response.body).toBe(201);
  });

  it('makes ending an appointment wait for a role being given', async () => {
    await whileHeld('pg_advisory_xact_lock_shared', PARTY.mepContractor, () =>
      world.database.withScope(scopeOf(PARTY.developer), async (tx) => {
        await tx.execute(sql`select 1`);
        await assertAppointmentCanEnd(tx, {
          projectId: PROJECT,
          participantId: PARTY.mepContractor,
          actorUserId: USER.developer,
        });
      }),
    );
  });
});
