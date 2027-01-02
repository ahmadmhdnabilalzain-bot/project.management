/**
 * The poster and what the tree leaves behind, over real sessions: who may print, that an empty
 * sheet is refused, that no name or number stays in the store of repeated requests, and that a
 * seat of a company that left is no longer one a line may call.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  BASE,
  line,
  list,
  named,
  ok,
  PHONE,
  post,
  ROLE,
  run,
  startSite,
  stopSite,
  tree,
  who,
} from './support/emergency-site.js';

const print = async (name: string) =>
  (await as(name)).request('GET', `${BASE}/emergency-plan/poster`);
const codeOf = ({ body }: { body: string }) => (JSON.parse(body) as { code: string }).code;

beforeAll(async () => {
  await startSite();
}, 240_000);
afterAll(async () => {
  await stopSite();
});

describe('printing the poster', () => {
  it('is not found before there is a plan', async () => {
    const response = await print('hse');
    expect(response.statusCode, response.body).toBe(404);
  });

  it('is refused while the numbers are only suggested', async () => {
    ok(await post('hse', '/emergency-plan'));
    const response = await print('hse');
    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('EMERGENCY_PLAN_EMPTY');
  });

  it('is answered to every party once a line stands, and written down', async () => {
    ok(await post('hse', '/emergency-entries', line('fire', named())));
    for (const name of ['hse', 'manager', 'foreman', 'resident', 'representative']) {
      const response = await print(name);
      expect(response.statusCode, `${name}: ${response.body}`).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
    }
    const { rows } = await run(
      `select count(*)::int as printed from audit_event where action = 'emergency.poster_printed'`,
    );
    expect(rows).toEqual([{ printed: 5 }]);
  });

  it('is unknown to somebody of another project', async () => {
    const response = await print('outsider');
    expect(response.statusCode, response.body).toBe(404);
  });
});

describe('a repeated request', () => {
  it('writes once, answers with the tree, and stores no name and no number', async () => {
    const key = randomUUID();
    const body = line('security', named(), 'Guard');
    const first = ok(await post('hse', '/emergency-entries', body, key));
    const again = ok(await post('hse', '/emergency-entries', body, key));
    const guards = (view: typeof first) =>
      list(view, 'security').filter((one) => one.labelEn === 'Guard');
    expect(guards(first)).toHaveLength(1);
    expect(guards(again)).toEqual(guards(first));
    const { rows } = await run(`select * from idempotency_key`);
    expect(rows.length).toBeGreaterThan(0);
    const kept = JSON.stringify(rows);
    expect(kept).not.toContain(PHONE);
    expect(kept).not.toContain('Sami Noor');
  });
});

describe('the seats a line may call', () => {
  const seatLine = (positionId: string) =>
    line('injury', { entryKind: 'position', positionId, phone: PHONE, phoneBasis: 'work' });

  const refused = async (positionId: string) => {
    const response = await post('hse', '/emergency-entries', seatLine(positionId));
    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('REFERENCE_INVALID');
  };

  it('are offered to nobody who only reads', async () => {
    const made = await post('manager', '/positions', {
      participantId: who('manager').participantId,
      staffRoleId: ROLE,
    });
    expect(made.statusCode, made.body).toBe(201);
    expect((await tree('hse')).choices.seats).toHaveLength(1);
    for (const name of ['foreman', 'resident', 'representative']) {
      expect((await tree(name)).choices, name).toEqual({ seats: [], companies: [] });
    }
  });

  it('do not include one nobody knows, or one of a company that left', async () => {
    const seat = (await tree('hse')).choices.seats[0];
    if (!seat) throw new Error('No seat.');
    await refused(randomUUID());
    await run(`update participants set status = 'removed' where id = $1`, [
      who('manager').participantId,
    ]);
    await refused(seat.id);
  });
});
