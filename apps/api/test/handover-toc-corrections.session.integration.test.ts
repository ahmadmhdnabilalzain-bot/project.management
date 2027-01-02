/**
 * What a certificate still allows after it went wrong: a return and a second round, a contractor
 * named anew, and a completion date that is refused or corrected.
 */
import { randomBytes } from 'node:crypto';
import type { TocDetail } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { tocCompletionCorrectedNotification } from '../src/modules/handover/toc/toc.notifications.js';
import { Database } from '../src/platform/database/database.js';
import {
  app,
  BASE,
  call,
  ok,
  PROJECT,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import {
  dated,
  decided,
  engineer,
  get,
  mainContract,
  nameContractor,
  otherMainContractor,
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

beforeAll(async () => {
  resident = await engineer();
  certifier = await engineer();
  await mainContract('fidic_red');
  for (const kind of ['quality_records', 'package_not_required', 'authority_outputs']) {
    await ok(201, who.director, 'POST', `${BASE}/handover-attestations`, {
      body: { kind, reason: 'Checked on site.' },
    });
  }
}, 120_000);

const request = (id: string) =>
  ok<TocDetail>(200, who.contractor, 'POST', `${TOCS}/${id}/requests`);

/** Inspected, dated and recommended by the resident engineer. */
async function recommend(id: string): Promise<void> {
  await decided(resident, id);
  const inspected = await get(resident, id);
  expect((await dated(resident, inspected, TODAY)).statusCode).toBe(200);
  await decided(resident, id, { signed: true });
}

describe('a certificate that was returned', () => {
  let id = '';

  it('is decided by nobody of the contractor side', async () => {
    id = (await ok<TocDetail>(201, who.contractor, 'POST', TOCS, { body: {} })).id;
    await request(id);
    await recommend(id);
    const { step } = await get(certifier, id);
    for (const person of [who.contractor, who.rival]) {
      expect((await get(person, id)).step).toBeNull();
      const attempt = await call(
        person,
        'POST',
        `${BASE}/workflow/steps/${step?.stepId ?? ''}/decisions`,
        {
          body: { outcome: 'revise_and_resubmit', comment: 'Mine.' },
          version: step?.rowVersion ?? 0,
        },
      );
      expect([403, 404]).toContain(attempt.statusCode);
    }
    expect((await get(certifier, id)).status).toBe('recommended');
  });

  it('goes round again, and who recommended before may inspect it again', async () => {
    await decided(certifier, id, { outcome: 'revise_and_resubmit', signed: true });
    const second = await request(id);

    expect(second).toMatchObject({ roundNo: 2, completionDate: null });
    expect((await get(resident, id)).step?.stepKey).toBe('inspect');
    await decided(resident, id);
    expect((await get(resident, id)).step?.stepKey).toBe('recommend');
  });
});

describe('the date of completion', () => {
  const open = async () => (await run<{ id: string }>(`select id from toc`)).rows[0]?.id ?? '';

  it('is refused before the first record of the project, and the answer says why', async () => {
    const id = await open();
    const early = await dated(resident, await get(resident, id), '2000-01-01');

    expect(early.json()).toMatchObject({
      code: 'TOC_COMPLETION_DATE_INVALID',
      params: { reason: 'before_first_record' },
    });
    expect(early.json<{ detail: string }>().detail).toContain('first record');
  });

  it('is shown as corrected after the recommendation and told to who certifies', async () => {
    const id = await open();
    expect((await dated(resident, await get(resident, id), TODAY)).statusCode).toBe(200);
    await decided(resident, id, { signed: true });
    const recommended = await get(resident, id);
    // The same date again corrects nothing.
    expect((await dated(resident, recommended, TODAY)).statusCode).toBe(200);
    expect((await get(who.director, id)).completionCorrectedAt).toBeNull();

    await run(`update projects set created_at = now() - interval '30 days' where id = $1`, [
      PROJECT,
    ]);
    const before = await get(resident, id);
    const yesterday = new Date(Date.parse(TODAY) - 86_400_000).toISOString().slice(0, 10);
    expect((await dated(resident, before, yesterday)).statusCode).toBe(200);

    expect((await get(who.director, id)).completionCorrectedAt).not.toBeNull();
    const { rows } = await run<{ payload: Record<string, unknown>; actor_id: string }>(
      `select payload, actor_id from outbox_event where aggregate_id = $1
        and event_type = 'toc.completion_corrected.v1'`,
      [id],
    );
    expect(rows).toHaveLength(1);
    const type = tocCompletionCorrectedNotification(app.app.get(Database));
    const told = await type.recipients({
      tx: undefined as never,
      event: {
        envelope: { tenantId: TENANT, projectId: PROJECT, actor: { id: rows[0]?.actor_id } },
        payload: rows[0]?.payload,
      } as never,
    });
    const users = told.map((one) => one.userId);
    expect(users).toContain(certifier.userId);
    expect(users).not.toContain(who.contractor.userId);
    expect(users).not.toContain(resident.userId);
  });
});

describe('a contractor the contract names anew', () => {
  it('withdraws the returned certificate of the one before, and prepares its own', async () => {
    const id = (await run<{ id: string }>(`select id from toc`)).rows[0]?.id ?? '';
    await decided(certifier, id, { outcome: 'revise_and_resubmit', signed: true });
    const next = await otherMainContractor();
    const refusedFor = async (person: Person) =>
      (await call(person, 'POST', `${TOCS}/${id}/withdrawals`)).statusCode;
    // Named in nothing, it moves nobody else's certificate.
    expect(await refusedFor(next)).toBe(403);
    // With nobody named every main contractor takes over, the requester still among them.
    await nameContractor(null);
    expect(await refusedFor(next)).toBe(403);
    await nameContractor(next);

    expect((await get(next, id)).actions).toEqual(['withdraw']);
    expect(await refusedFor(who.rival)).toBe(403);
    await ok(200, next, 'POST', `${TOCS}/${id}/withdrawals`);
    await ok(201, next, 'POST', TOCS, { body: {} });
    await nameContractor(who.contractor);
  });
});
