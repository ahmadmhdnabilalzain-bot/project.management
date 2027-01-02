/**
 * Certification against the reopening of an accepted item, as two transactions: whichever takes
 * the project's gate lock first, the other waits for it and then sees what it did.
 */
import { randomBytes } from 'node:crypto';
import type { CloseoutItemDetail, TocDetail } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  fixture,
  ITEMS,
  ok,
  read,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import {
  dated,
  decide,
  decided,
  engineer,
  get,
  mainContract,
  TOCS,
  TODAY,
} from './support/handover-toc.js';
import type { Person } from './support/seats.js';

useHandoverProject('director', {
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

let resident: Person;
let certifier: Person;
let id = '';
let itemId = '';

const create = (titleEn: string) =>
  ok<CloseoutItemDetail>(201, who.contractor, 'POST', ITEMS, {
    body: { category: 'other', titleEn },
  });

beforeAll(async () => {
  resident = await engineer();
  certifier = await engineer();
  await mainContract('fidic_red');
  for (const kind of ['quality_records', 'authority_outputs']) {
    await ok(201, who.director, 'POST', `${BASE}/handover-attestations`, {
      body: { kind, reason: 'Checked on site.' },
    });
  }
  itemId = (await create('Keys')).id;
  await run(`update closeout_item set status = 'accepted' where id = $1`, [itemId]);
  // One open optional item, so that certification writes its list of what stays outstanding.
  const open = await create('Spare tiles');
  await run(`update closeout_item set required = false where id = $1`, [open.id]);
  id = (await ok<TocDetail>(201, who.contractor, 'POST', TOCS, { body: {} })).id;
  await ok(200, who.contractor, 'POST', `${TOCS}/${id}/requests`);
  await decided(resident, id);
  expect((await dated(resident, await get(resident, id), TODAY)).statusCode).toBe(200);
  await decided(resident, id, { signed: true });
}, 120_000);

const waiting = async (): Promise<number> =>
  (
    await run<{ n: number }>(
      `select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
    )
  ).rows[0]?.n ?? 0;

const until = async (check: () => Promise<boolean>) => {
  await expect.poll(check, { timeout: 15_000, interval: 50 }).toBe(true);
};

/** Holds `table` so that the first request stops inside its transaction, then starts the second. */
async function inOrder<A, B>(
  table: string,
  first: () => Promise<A>,
  second: () => Promise<B>,
): Promise<[A, B]> {
  const holder = await fixture.adminPool.connect();
  try {
    await holder.query('begin');
    await holder.query(`lock table ${table} in exclusive mode`);
    const one = first();
    await until(
      async () =>
        (await run(`select 1 from pg_locks where not granted and relation = $1::regclass`, [table]))
          .rows.length > 0,
    );
    const two = second();
    await until(async () => (await waiting()) > 0);
    await holder.query('commit');
    return await Promise.all([one, two]);
  } finally {
    await holder.query('rollback').catch(() => undefined);
    holder.release();
  }
}

const reopen = () =>
  call(who.lead, 'POST', `${ITEMS}/${itemId}/reopenings`, { body: { reason: 'Wrong keys.' } });

describe('certification against reopening', () => {
  it('waits for a reopening under way, and then is refused', async () => {
    expect((await get(certifier, id)).step?.stepKey).toBe('issueEngineer');

    const [reopened, certified] = await inOrder('closeout_item_reopening', reopen, () =>
      decide(certifier, id, { signed: true }),
    );

    expect(reopened.statusCode, reopened.body).toBe(201);
    expect(certified.json()).toMatchObject({ code: 'CLOSEOUT_ITEMS_OPEN' });
    expect((await get(certifier, id)).status).toBe('recommended');
  });

  it('signs the list that a reopening under way leaves, or nothing', async () => {
    await run(`update closeout_item set status = 'accepted' where id = $1`, [itemId]);
    const extra = (await create('Manuals')).id;
    await run(`update closeout_item set required = false, status = 'accepted' where id = $1`, [
      extra,
    ]);

    const [reopened, certified] = await inOrder(
      'closeout_item_reopening',
      () =>
        call(who.lead, 'POST', `${ITEMS}/${extra}/reopenings`, { body: { reason: 'Outdated.' } }),
      () => decide(certifier, id, { signed: true }),
    );

    // The list changed after the certifier was shown it: the signature no longer fits.
    expect(reopened.statusCode, reopened.body).toBe(201);
    expect(certified.statusCode, certified.body).toBeGreaterThanOrEqual(400);
    expect((await get(certifier, id)).status).toBe('recommended');
  });

  it('holds a reopening back until it has certified', async () => {
    // The test before left it accepted.

    const [certified, reopened] = await inOrder(
      'toc_outstanding_item',
      () => decide(certifier, id, { signed: true }),
      reopen,
    );

    expect(certified.statusCode, certified.body).toBe(200);
    expect(reopened.statusCode, reopened.body).toBe(201);
    expect((await get(certifier, id)).status).toBe('certified');
    expect((await read(who.director, itemId)).status).toBe('reopened');
  });
});
