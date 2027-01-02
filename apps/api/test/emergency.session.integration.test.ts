/**
 * The emergency contact tree over real sessions: every party reads it, only the contractor's HSE
 * manager and project manager keep it, and what a reader sees follows the organisation chart.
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
  OTHER_PHONE,
  PARTIES,
  patch,
  PHONE,
  post,
  PROJECT,
  ROLE,
  run,
  startSite,
  stopSite,
  TENANT,
  tree,
  who,
} from './support/emergency-site.js';

beforeAll(startSite, 240_000);
afterAll(stopSite);

describe('before a plan exists', () => {
  it('shows every party an empty tree, and says who may keep it', async () => {
    for (const [name] of PARTIES) {
      const view = await tree(name);
      expect(view.plan, name).toBeNull();
      expect(view.mayEdit, name).toBe(name === 'hse' || name === 'manager');
      expect(view.choices.companies.length > 0, name).toBe(view.mayEdit);
    }
  });

  it('is unknown to somebody of another project', async () => {
    const response = await (await as('outsider')).request('GET', `${BASE}/emergency-plan`);
    expect(response.statusCode).toBe(404);
    expect((await post('outsider', '/emergency-plan')).statusCode).toBe(404);
  });

  it.each(['foreman', 'resident', 'representative'])('is not set up by %s', async (name) => {
    expect((await post(name, '/emergency-plan')).statusCode).toBe(403);
  });
});

describe('setting up and confirming', () => {
  it('suggests the public numbers, once, with their source', async () => {
    const key = randomUUID();
    const view = ok(await post('hse', '/emergency-plan', undefined, key));
    expect(view.plan?.status).toBe('draft');
    expect(view.externals.map((one) => [one.phone, one.verification])).toEqual(
      expect.arrayContaining([
        ['999', 'verified'],
        ['998', 'verified'],
        ['997', 'verified'],
      ]),
    );
    expect(view.externals.every((one) => one.sourceCheckedOn === '2026-12-07')).toBe(true);
    expect(list(view, 'fire').map((one) => [one.phone, one.status])).toEqual([
      ['997', 'suggested'],
    ]);
    expect(list(view, 'collapse').map((one) => one.phone)).toEqual(['997', '998']);
    // The same key answers as before; another key is told the plan is there.
    expect((await post('hse', '/emergency-plan', undefined, key)).statusCode).toBe(200);
    expect((await post('manager', '/emergency-plan')).statusCode).toBe(409);
  });

  it('activates the suggested lines and sets the next review', async () => {
    const view = ok(await post('hse', '/emergency-plan/confirm'));
    expect(view.plan).toMatchObject({
      status: 'confirmed',
      changedSinceConfirmation: false,
      overdue: false,
    });
    expect(view.plan?.nextReviewOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(view.entries.every((one) => one.status === 'active')).toBe(true);
  });

  it('flags a change made after the confirmation to every reader', async () => {
    const before = await tree();
    const version = before.plan?.rowVersion ?? 0;
    const body = { siteAddressEn: 'Plot 12', siteAddressAr: null, siteGateNote: 'Gate 2' };
    const view = ok(await patch('manager', '/emergency-plan', version, body));
    expect(view.plan).toMatchObject({ siteGateNote: 'Gate 2', changedSinceConfirmation: true });
    expect((await tree('representative')).plan?.changedSinceConfirmation).toBe(true);
    expect((await patch('manager', '/emergency-plan', version, body)).statusCode).toBe(409);
  });
});

describe('the call lists', () => {
  it('says a confirmed plan changed when a line does', async () => {
    ok(await post('hse', '/emergency-plan/confirm'));
    const added = ok(await post('hse', '/emergency-entries', line('utility_strike', named())));
    expect(added.plan?.changedSinceConfirmation).toBe(true);
    const again = ok(await post('manager', '/emergency-plan/confirm'));
    expect(again.plan?.changedSinceConfirmation).toBe(false);
  });

  it('adds a line at the end and leaves a repeat alone', async () => {
    const key = randomUUID();
    const body = line('fire', named());
    ok(await post('hse', '/emergency-entries', body, key));
    const view = ok(await post('hse', '/emergency-entries', body, key));
    expect(list(view, 'fire').map((one) => one.phone)).toEqual(['997', PHONE]);
    expect(list(view, 'fire')[1]).toMatchObject({
      name: 'Sami Noor',
      verification: 'tenant_entered',
      vacant: false,
    });
  });

  it.each(['foreman', 'resident', 'representative'])('takes no line from %s', async (name) => {
    expect((await post(name, '/emergency-entries', line('fire', named()))).statusCode).toBe(403);
    expect(list(await tree(name), 'fire')).toHaveLength(2);
  });

  it('gives lines added at the same moment places of their own', async () => {
    const adds = Array.from({ length: 5 }, () =>
      post('hse', '/emergency-entries', line('security', named())),
    );
    for (const response of await Promise.all(adds)) ok(response);
    const { rows } = await run(
      `select call_order from emergency_entries
        where emergency_kind = 'security' order by call_order`,
    );
    expect(rows.map((row: { call_order: number }) => row.call_order)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reorders a whole list and refuses a part of one', async () => {
    const ids = list(await tree(), 'fire').map((one) => one.id);
    const reversed = [...ids].reverse();
    const body = { emergencyKind: 'fire', entryIds: reversed };
    const view = ok(await post('hse', '/emergency-entries/reorder', body));
    expect(list(view, 'fire').map((one) => one.id)).toEqual(reversed);
    for (const entryIds of [ids.slice(1), [ids[0], ids[0]], [...ids, randomUUID()]]) {
      const refused = await post('hse', '/emergency-entries/reorder', { ...body, entryIds });
      expect(refused.statusCode).toBe(422);
      expect(refused.json<{ code: string }>().code).toBe('EMERGENCY_REORDER_INCOMPLETE');
    }
  });

  it('follows the holder of a seat, and says when it is empty', async () => {
    const seat = ok(
      await (async () => {
        const made = await post('manager', '/positions', {
          participantId: who('manager').participantId,
          staffRoleId: ROLE,
        });
        expect(made.statusCode, made.body).toBe(201);
        return (await as('hse')).request('GET', `${BASE}/emergency-plan`);
      })(),
    ).choices.seats[0];
    expect(seat).toMatchObject({ titleEn: 'HSE manager', holder: null });
    const target = {
      entryKind: 'position',
      positionId: seat?.id,
      phone: PHONE,
      phoneBasis: 'work',
    };
    let view = ok(await post('hse', '/emergency-entries', line('injury', target, 'HSE manager')));
    expect(list(view, 'injury')[1]).toMatchObject({ name: null, vacant: true });
    await run(
      `insert into position_holder (tenant_id, project_id, position_id, holder_kind, contact_name,
         valid_from) values ($1, $2, $3, 'contact', 'Rana Aziz', current_date)`,
      [TENANT, PROJECT, seat?.id],
    );
    view = await tree('resident');
    expect(list(view, 'injury')[1]).toMatchObject({ name: 'Rana Aziz', vacant: false });
  });

  it('changes a line only with its current version, and retires it with a reason', async () => {
    const entry = list(await tree(), 'fire').find((one) => one.entryKind === 'named_contact');
    if (!entry) throw new Error('No named line.');
    const { emergencyKind: _kind, ...body } = line('fire', named(OTHER_PHONE));
    const url = `/emergency-entries/${entry.id}`;
    expect((await patch('foreman', url, entry.rowVersion, body)).statusCode).toBe(403);
    const view = ok(await patch('hse', url, entry.rowVersion, body));
    expect(view.entries.find((one) => one.id === entry.id)?.phone).toBe(OTHER_PHONE);
    expect((await patch('hse', url, entry.rowVersion, body)).statusCode).toBe(409);
    const retired = ok(await post('hse', `${url}/retire`, { reason: 'Left the site' }));
    expect(retired.entries.some((one) => one.id === entry.id)).toBe(false);
    expect((await post('hse', `${url}/retire`, { reason: 'Again' })).statusCode).toBe(404);
  });

  it('refuses a personal basis, a foreign reference and a price', async () => {
    const cases: [object, number, string][] = [
      [line('fire', { ...named(), phoneBasis: 'personal' }), 400, 'VALIDATION_FAILED'],
      [line('fire', { ...named(), phone: '050 123' }), 400, 'VALIDATION_FAILED'],
      [line('fire', { ...named(), participantId: randomUUID() }), 422, 'REFERENCE_INVALID'],
      [line('fire', { entryKind: 'external', externalId: randomUUID() }), 422, 'REFERENCE_INVALID'],
      [
        { ...line('fire', named()), instructionEn: 'Fine of AED 5,000 applies' },
        422,
        'MONEY_IN_TEXT',
      ],
    ];
    for (const [body, status, code] of cases) {
      const response = await post('hse', '/emergency-entries', body);
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json<{ code: string }>().code).toBe(code);
    }
  });
});
