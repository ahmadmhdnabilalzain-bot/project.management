import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { bidders, type Bidders, type Competitor } from './support/tender-bidders.js';
import { tendersUrl } from './support/tender-world.js';

/**
 * A sealed bid, through real sessions (design `tender.md` 4.5): the company that wrote it reads it,
 * nobody else reads it or learns that it exists, and the database's clock decides what is late.
 */
let world: Bidders;
let gulf: Competitor;
let desert: Competitor;

const RATE = '15000';
const METHOD = 'Night shifts behind a hoarding';

beforeAll(async () => {
  world = await bidders();
  [gulf, desert] = [world.gulf, world.desert];
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const refused = async (
  answer: Promise<{ statusCode: number; body: string; json: () => unknown }>,
  status: number,
  code: string,
) => {
  const response = await answer;
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ code });
  return response.body;
};

type Answer = Awaited<ReturnType<Competitor['submit']>>;

/**
 * Starts requests while another transaction holds the tender's lock, and lets go only when each of
 * them waits for it. `whileHeld` runs with all of them queued.
 */
async function queuedOnTheTender(
  start: () => PromiseLike<Answer>[],
  whileHeld = 'select 1',
): Promise<Answer[]> {
  const holder = await world.fixture.adminPool.connect();
  let running: Promise<Answer>[];
  try {
    await holder.query('begin');
    await holder.query('select 1 from tenders where id = $1 for update', [world.tenderId]);
    running = start().map((request) => Promise.resolve(request));
    await expect
      .poll(async () => {
        const [row] = await world.run<{ waiting: number }>(
          `select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return row?.waiting;
      })
      .toBe(running.length);
    await holder.query(whileHeld);
    await holder.query('commit');
  } finally {
    holder.release();
  }
  return Promise.all(running);
}

describe('a company prepares its bid', () => {
  it('has none before the first save', async () => {
    expect((await gulf.read(world.tenderId)).statusCode).toBe(404);
  });

  it('saves a draft and reads it back with the total of its priced lines', async () => {
    const saved = await gulf.save(world.tenderId, 0, { rate: RATE, method: METHOD });

    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({
      version: 1,
      status: 'draft',
      ref: null,
      submittedAt: null,
      receipt: null,
    });

    const read = await gulf.read(world.tenderId);

    expect(read.statusCode, read.body).toBe(200);
    expect(read.json()).toMatchObject({
      bid: {
        version: 1,
        submittedVersion: null,
        technical: { methodStatement: METHOD },
        commercial: { lines: [{ unitRateMinor: RATE }] },
        // Ten square metres at 150 dirhams.
        totalMinor: '150000',
      },
    });
  });

  it('is refused a second save of a version it has already replaced', async () => {
    await refused(gulf.save(world.tenderId, 0, { rate: '1' }), 409, 'STALE_VERSION');
  });

  it('takes one of two saves that both read the same version', async () => {
    // Both have passed the application's own check and wait for the lock: the database decides.
    const both = await queuedOnTheTender(() => [
      gulf.save(world.tenderId, 1, { rate: RATE, method: METHOD }),
      gulf.save(world.tenderId, 1, { rate: RATE, method: METHOD }),
    ]);

    expect(both.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    expect(both.find((answer) => answer.statusCode === 409)?.json()).toMatchObject({
      code: 'STALE_VERSION',
    });
  });

  it('is refused a line and an answer the tender does not ask for', async () => {
    await refused(
      gulf.save(world.tenderId, 2, { rate: RATE, itemId: gulf.userId }),
      422,
      'REFERENCE_INVALID',
    );
  });

  it('acknowledges the invitation before it submits', async () => {
    await refused(gulf.submit(world.tenderId, 2), 422, 'BIDDER_NOT_ELIGIBLE');
  });

  it('is told which lines still need a price or a reason', async () => {
    await gulf.acknowledge(world.tenderId);
    const saved = await gulf.save(world.tenderId, 2, { method: METHOD });
    expect(saved.statusCode, saved.body).toBe(200);

    const body = await refused(gulf.submit(world.tenderId, 3), 422, 'BID_INCOMPLETE');

    expect(body).toContain(`commercial.lines.${await world.lineId()}`);
  });

  it('writes no price where the evaluators of the method read', async () => {
    const saved = await gulf.save(world.tenderId, 3, {
      rate: RATE,
      method: 'We do it for AED 500',
    });
    expect(saved.statusCode, saved.body).toBe(200);

    await refused(gulf.submit(world.tenderId, 4), 422, 'MONEY_IN_TEXT');
  });
});

describe('a company submits its bid', () => {
  let receipt: string;

  /** Random, so that it says nothing of how many submitted before. */
  const REFERENCE = /^BID-TND-TWR-0001-[0-9A-F]{8}$/;
  let reference: string;

  it('gets a reference and a receipt of exactly what is stored', async () => {
    await gulf.save(world.tenderId, 4, { rate: RATE, method: METHOD });

    const submitted = await gulf.submit(world.tenderId, 5);

    expect(submitted.statusCode, submitted.body).toBe(200);
    const bid = submitted.json<{ receipt: string; ref: string }>();
    expect(bid).toMatchObject({ version: 6, status: 'submitted' });
    expect(bid.ref).toMatch(REFERENCE);
    ({ receipt, ref: reference } = bid);
    const stored = await world.run<{ ciphertext: Buffer }>(
      `select ciphertext from bid_envelopes
        where bidder_org_id = $1 and state = 'submitted' order by kind`,
      [gulf.orgId],
    );
    const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
    expect(receipt).toBe(digest(stored.map((row) => digest(row.ciphertext)).join('')));
  });

  it('gets the same receipt when it asks again for the version that stands', async () => {
    const again = await gulf.submit(world.tenderId, 6);

    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ version: 6, receipt });
  });

  it('keeps that submission while it drafts a newer version', async () => {
    const saved = await gulf.save(world.tenderId, 6, { rate: '738291647', method: METHOD });

    expect(saved.json()).toMatchObject({ version: 7, status: 'submitted', receipt });
    expect((await gulf.read(world.tenderId)).json()).toMatchObject({
      bid: { version: 7, submittedVersion: 6, totalMinor: '7382916470' },
    });
  });

  it('is told nothing of the company that submitted before it', async () => {
    await desert.acknowledge(world.tenderId);
    expect((await desert.read(world.tenderId)).statusCode).toBe(404);
    await desert.save(world.tenderId, 0, { rate: '864297531' });

    const submitted = await desert.submit(world.tenderId, 1);

    const theirRef = submitted.json<{ ref: string }>().ref;
    expect(theirRef).toMatch(REFERENCE);
    expect(theirRef).not.toBe(reference);
    // The order of receipt is kept for the opening record, where no bidder reads it.
    expect(submitted.body).not.toContain('serial');
    expect(await world.run(`select bidder_org_id, serial_no from bids order by serial_no`)).toEqual(
      [
        { bidder_org_id: gulf.orgId, serial_no: 1 },
        { bidder_org_id: desert.orgId, serial_no: 2 },
      ],
    );
    const seen = (await desert.read(world.tenderId)).body;
    for (const theirs of [gulf.orgId, RATE, '738291647', METHOD, receipt]) {
      expect(seen).not.toContain(theirs);
    }
  });

  it('is sealed at rest, and no audit entry or log line carries a word of it', async () => {
    const stored = await world.run<{ ciphertext: Buffer }>(`select ciphertext from bid_envelopes`);
    const audit = await world.run(`select * from audit_event where record_type = 'bid'`);
    const written = [
      ...stored.map((row) => row.ciphertext.toString('latin1')),
      JSON.stringify(audit),
      world.logs(),
    ].join('\n');

    expect(audit).toHaveLength(2);
    for (const word of [METHOD, 'unitRateMinor', '864297531', '738291647']) {
      expect(written).not.toContain(word);
    }
  });

  it.each(['consultant', 'developer', 'runner'] as const)(
    'shows the %s on the host side neither the bid nor that one exists',
    async (who) => {
      const { browser } = world.members[who];
      const url = `${tendersUrl()}/${world.tenderId}`;

      for (const part of ['/bid', '/bidding']) {
        expect((await browser.request('GET', `${url}${part}`)).statusCode, part).toBe(404);
      }
      for (const page of [tendersUrl(), url, `${url}/invitations`]) {
        const { body } = await browser.request('GET', page);
        for (const theirs of [receipt, 'BID-TND', METHOD, 'submitted']) {
          expect(body, page).not.toContain(theirs);
        }
      }
    },
  );
});

describe('what evaluators of the method must never read', () => {
  it.each([
    ['technical.keyPeople', { keyPeople: 'Sara, paid AED 500 a day' }],
    ['commercial.qualifications.0', { qualification: 'Add AED 500 for night work' }],
  ])('nor in %s', async (field, words) => {
    const version = (await desert.read(world.tenderId)).json<{ bid: { version: number } }>().bid
      .version;
    await desert.save(world.tenderId, version, { rate: RATE, method: METHOD, ...words });

    const body = await refused(desert.submit(world.tenderId, version + 1), 422, 'MONEY_IN_TEXT');

    expect(body).toContain(field);
  });
});

describe('who works on a company’s bid', () => {
  it('is the administrator alone, for reading as for writing', async () => {
    const { gulfColleague } = world;

    for (const answer of [
      gulfColleague.read(world.tenderId),
      gulfColleague.save(world.tenderId, 7, { rate: '1' }),
      gulfColleague.submit(world.tenderId, 7),
      gulfColleague.withdraw(world.tenderId),
    ]) {
      await refused(answer, 403, 'FORBIDDEN');
    }
  });

  it('is nobody of a company that was not invited', async () => {
    const { uninvited } = world;

    for (const answer of [
      uninvited.read(world.tenderId),
      uninvited.save(world.tenderId, 0, { rate: '1' }),
      uninvited.submit(world.tenderId, 1),
      uninvited.withdraw(world.tenderId),
    ]) {
      expect((await answer).statusCode).toBe(404);
    }
  });
});

describe('a company withdraws its bid', () => {
  let withdrawnRef: string;

  it('and then has nothing submitted to withdraw', async () => {
    const withdrawn = await gulf.withdraw(world.tenderId);

    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect(withdrawn.json()).toMatchObject({ status: 'withdrawn' });
    withdrawnRef = withdrawn.json<{ ref: string }>().ref;
    await refused(gulf.withdraw(world.tenderId), 409, 'CONFLICT');
    expect((await gulf.read(world.tenderId)).json()).toMatchObject({
      bid: { status: 'withdrawn', receipt: null, submittedVersion: null },
    });
  });

  it('and may submit again, under the reference it had', async () => {
    const submitted = await gulf.submit(world.tenderId, 7);

    expect(submitted.statusCode, submitted.body).toBe(200);
    expect(submitted.json()).toMatchObject({
      version: 8,
      status: 'submitted',
      ref: withdrawnRef,
    });
  });
});

describe('what the tender asks of a submission', () => {
  it('includes an answer to every pass-or-fail criterion', async () => {
    await world.alter(
      `update tender_criteria set is_pass_fail = true, weight_pct = 0 where tender_id = $1`,
    );

    // The submission that stands is answered as it was; the next version is held to the rule.
    expect((await gulf.submit(world.tenderId, 8)).statusCode).toBe(200);
    await gulf.save(world.tenderId, 8, { rate: RATE });
    const held = await refused(gulf.submit(world.tenderId, 9), 422, 'BID_INCOMPLETE');
    expect(held).toContain('technical.passFail.');
    await world.alter(
      `update tender_criteria set is_pass_fail = false, weight_pct = 100 where tender_id = $1`,
    );
  });

  it('includes a bid security where one is required', async () => {
    await world.alter(`update tenders set bid_security_required = true where id = $1`);

    await refused(gulf.submit(world.tenderId, 9), 422, 'BID_SECURITY_MISSING');

    await world.alter(`update tenders set bid_security_required = false where id = $1`);
  });
});

describe('the deadline', () => {
  const deadline = (at: string) =>
    world.alter(`update tenders set bid_deadline = ${at} where id = $1`);

  it('is read after the tender’s lock is held, not when the request arrived', async () => {
    await deadline(`clock_timestamp() + interval '2 seconds'`);

    const [answer] = await queuedOnTheTender(
      () => [gulf.submit(world.tenderId, 9)],
      'select pg_sleep(2.5)',
    );

    expect(answer?.statusCode, answer?.body).toBe(422);
    expect(answer?.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
  });

  it('closes saving, submitting and withdrawing, and leaves the company its own bid to read', async () => {
    await deadline(`clock_timestamp() - interval '1 second'`);

    await refused(gulf.save(world.tenderId, 9, { rate: '1' }), 422, 'BID_DEADLINE_PASSED');
    await refused(gulf.submit(world.tenderId, 9), 422, 'BID_DEADLINE_PASSED');
    await refused(gulf.withdraw(world.tenderId), 422, 'BID_DEADLINE_PASSED');
    expect((await gulf.read(world.tenderId)).statusCode).toBe(200);
  });
});
