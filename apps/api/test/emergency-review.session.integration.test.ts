/**
 * What the tree does when the project around it changes, and the guards a happy walk never meets:
 * a company that leaves, a full list, a price in free text and a seat held by two.
 */
import { randomUUID } from 'node:crypto';
import { EMERGENCY_LINES_PER_LIST } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  line,
  list,
  named,
  ok,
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

const code = (response: { body: string }) => (JSON.parse(response.body) as { code: string }).code;

const SERVICE = {
  serviceKind: 'hospital',
  labelEn: 'Harbour hospital',
  labelAr: null,
  publicNumberCode: null,
  phone: PHONE,
  addressEn: null,
  addressAr: null,
  sourceUrl: null,
  sourceCheckedOn: null,
  verification: 'unverified',
};

const participant = (name: string, status: string) =>
  run(`update participants set status = $2 where id = $1`, [who(name).participantId, status]);

const storedStatus = async (label: string): Promise<string> => {
  const { rows } = await run(
    `select status from emergency_entries where project_id = $1 and label_en = $2`,
    [PROJECT, label],
  );
  return (rows[0] as { status: string }).status;
};

beforeAll(async () => {
  await startSite();
  ok(await post('hse', '/emergency-plan'));
}, 240_000);
afterAll(stopSite);

describe('a company that leaves the project', () => {
  const theirs = () => ({ ...named(), participantId: who('resident').participantId });

  beforeAll(async () => {
    ok(await post('hse', '/emergency-entries', line('security', theirs(), 'Night guard')));
    ok(await post('hse', '/emergency-entries', line('security', named(), 'Site office')));
    ok(await post('hse', '/emergency-plan/confirm'));
    await participant('resident', 'removed');
  });
  afterAll(() => participant('resident', 'active'));

  it('takes its lines off the tree, and asks for the plan to be confirmed again', async () => {
    const view = await tree('manager');
    expect(list(view, 'security').map((one) => one.labelEn)).not.toContain('Night guard');
    expect(view.plan?.changedSinceConfirmation).toBe(true);
    expect(await storedStatus('Night guard')).toBe('active');
  });

  it('lets the rest of the list be reordered without meeting the hidden line', async () => {
    const ids = list(await tree(), 'security').map((one) => one.id);
    const reversed = [...ids].reverse();
    const view = ok(
      await post('hse', '/emergency-entries/reorder', {
        emergencyKind: 'security',
        entryIds: reversed,
      }),
    );
    expect(list(view, 'security').map((one) => one.id)).toEqual(reversed);
  });

  it('is refused a new line, and its seats are not offered', async () => {
    const response = await post('hse', '/emergency-entries', line('fire', theirs()));
    expect(code(response)).toBe('REFERENCE_INVALID');
  });

  it('has its lines retired by the next confirmation', async () => {
    const view = ok(await post('hse', '/emergency-plan/confirm'));
    expect(view.plan?.changedSinceConfirmation).toBe(false);
    expect(await storedStatus('Night guard')).toBe('retired');
  });
});

describe('a seat of the chart', () => {
  const seatOf = async (): Promise<string> => {
    const response = await post('manager', '/positions', {
      participantId: who('manager').participantId,
      staffRoleId: ROLE,
    });
    expect(response.statusCode, response.body).toBe(201);
    return (JSON.parse(response.body) as { id: string }).id;
  };
  const hold = (seat: string, name: string, isPrimary: boolean) =>
    run(
      `insert into position_holder (tenant_id, project_id, position_id, holder_kind, contact_name,
         is_primary, valid_from) values ($1, $2, $3, 'contact', $4, $5, current_date)`,
      [TENANT, PROJECT, seat, name, isPrimary],
    );
  const onSeat = (seat: string) => ({
    entryKind: 'position',
    positionId: seat,
    phone: PHONE,
    phoneBasis: 'work',
  });

  it('is answered by its primary holder, whoever was seated first', async () => {
    const seat = await seatOf();
    await hold(seat, 'Deputy Invented', false);
    await hold(seat, 'Primary Invented', true);
    const view = ok(
      await post('hse', '/emergency-entries', line('injury', onSeat(seat), 'Held by two')),
    );
    const held = list(view, 'injury').find((one) => one.labelEn === 'Held by two');
    expect(held?.name).toBe('Primary Invented');
  });

  it('takes its line off the tree when its company leaves', async () => {
    // Nobody of the main contractor may seat another company, so the row is written as it would be.
    const seat = randomUUID();
    await run(
      `insert into project_position (id, tenant_id, project_id, participant_id, staff_role_id)
       values ($1, $2, $3, $4, $5)`,
      [seat, TENANT, PROJECT, who('resident').participantId, ROLE],
    );
    ok(await post('hse', '/emergency-entries', line('collapse', onSeat(seat), 'Their seat')));
    await participant('resident', 'removed');
    const view = await tree();
    await participant('resident', 'active');
    expect(list(view, 'collapse').map((one) => one.labelEn)).not.toContain('Their seat');
    expect(view.choices.seats.map((one) => one.id)).not.toContain(seat);
  });
});

describe('free text', () => {
  it('holds no price in a service or in the reason for taking something off', async () => {
    const refused = await post('hse', '/emergency-external-contacts', {
      ...SERVICE,
      labelEn: 'Clinic, AED 500 a visit',
    });
    expect(code(refused)).toBe('MONEY_IN_TEXT');

    const view = ok(await post('hse', '/emergency-external-contacts', SERVICE));
    const service = view.externals.find((one) => one.labelEn === SERVICE.labelEn);
    const entry = list(view, 'fire')[0];
    const why = { reason: 'Cost us AED 500' };
    for (const url of [
      `/emergency-external-contacts/${service?.id ?? ''}/retire`,
      `/emergency-entries/${entry?.id ?? ''}/retire`,
    ]) {
      const response = await post('hse', url, why);
      expect(code(response), url).toBe('MONEY_IN_TEXT');
    }
  });
});

describe('a call list', () => {
  it(`takes ${String(EMERGENCY_LINES_PER_LIST)} lines and no more`, async () => {
    const before = list(await tree(), 'utility_strike').length;
    for (let i = before; i < EMERGENCY_LINES_PER_LIST; i += 1) {
      ok(
        await post(
          'hse',
          '/emergency-entries',
          line('utility_strike', named(), `Line ${String(i)}`),
        ),
      );
    }
    const response = await post('hse', '/emergency-entries', line('utility_strike', named()));
    expect(response.statusCode, response.body).toBe(422);
    expect(code(response)).toBe('EMERGENCY_LIST_FULL');
  }, 120_000);
});
