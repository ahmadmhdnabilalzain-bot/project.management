/**
 * Permits to work (M08-1a, design 04-hse-core §3.1), with real sessions: who asks, issues,
 * authorises, takes over, stops, renews and closes a permit.
 */
import { describe, expect, it } from 'vitest';
import {
  act,
  active,
  adviser,
  asked,
  asTime,
  authoriser,
  colleague,
  decide,
  file,
  holder,
  HOUR,
  issuer,
  member,
  newPlace,
  ok,
  prepared,
  read,
  refused,
  send,
  submit,
  usePermitWorld,
  gasLimits,
} from './support/permit-world.js';

usePermitWorld();

describe('a permit to work, from request to closing', () => {
  it('is asked for, checked, issued, taken over, stopped, lifted and closed', async () => {
    const id = await asked();
    expect(await read(holder, id)).toMatchObject({ status: 'requested', usableNow: false });
    // Not sent without its file, its team and its confirmation.
    await refused(submit(id), 422, 'PTW_PREREQUISITE_UNMET');

    await ok(act(holder, id, '', { files: { rams: await file(id) } }, 'PATCH'));
    await ok(act(holder, id, '/team', { members: [member(issuer, 'fire_watch')] }, 'PUT'));
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await refused(act(holder, id, '/submit', { teamInducted: false }), 422);
    await ok(submit(id));
    expect(await read(issuer, id)).toMatchObject({
      status: 'pending_checks',
      openStep: { stepKey: 'issue' },
    });

    // Who sent it does not issue it.
    expect((await read(holder, id)).openStep).toBeNull();
    await ok(decide(issuer, id));
    expect(await read(holder, id)).toMatchObject({ status: 'issued', usableNow: false });
    await refused(act(issuer, id, '/accept'), 403);
    await ok(act(holder, id, '/accept'));
    expect((await read(holder, id)).status).toBe('active');

    // The consultant stops it, and does not lift their own stop; no contractor lifts it.
    await ok(act(adviser, id, '/suspend', { reason: 'Sparks near stored timber.' }));
    expect(await read(holder, id)).toMatchObject({
      status: 'suspended',
      usableNow: false,
      suspendedReason: 'Sparks near stored timber.',
    });
    await refused(act(adviser, id, '/lift-suspension'), 403);
    await refused(act(authoriser, id, '/lift-suspension'), 403);
    const second = await colleague(adviser, 'consultant_hse_adviser');
    // The area was cleared before the stop: it is cleared again first.
    await refused(act(second, id, '/lift-suspension'), 422, 'reading_stale');
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(act(second, id, '/lift-suspension'));
    expect((await read(holder, id)).status).toBe('active');

    await ok(act(holder, id, '/close', { handbackNote: 'Area cleared.', siteLeftSafe: true }));
    const done = await read(holder, id);
    expect(done.status).toBe('closed');
    expect(done.history.map((entry) => entry.to)).toEqual([
      'requested',
      'pending_checks',
      'issued',
      'active',
      'suspended',
      'active',
      'closed',
    ]);
    await refused(act(holder, id, '/suspend', { reason: 'Too late.' }), 422, 'PTW_PAST_VALIDITY');
  });

  it('needs an authoriser who is not the issuer when its type has two roles', async () => {
    const id = await asked({ type: 'confined_space' });
    const files = { rams: await file(id), rescue_plan: await file(id) };
    await ok(act(holder, id, '', { files }, 'PATCH'));
    await ok(act(holder, id, '/team', { members: [member(issuer, 'standby')] }, 'PUT'));
    // The limits are the project's: without them a gas test fails closed.
    await refused(submit(id), 422, 'limit_not_configured');
    const limits = [
      ['gas.oxygen.min', 19.5],
      ['gas.oxygen.max', 23.5],
      ['gas.flammable.max', 10],
      ['gas.hydrogen_sulphide.max', 5],
      ['gas.carbon_monoxide.max', 25],
      ['gas.max_age_minutes', 60],
    ].map(([key, value]) => ({ key, value, sourceNote: 'Project HSE plan, rev 2.' }));
    await refused(send(holder, 'PUT', '/hse-limits', { limits }), 403);
    await refused(send(authoriser, 'PUT', '/hse-limits', { limits }), 403);
    await ok(send(adviser, 'PUT', '/hse-limits', { limits }));
    for (const [kind, value] of [
      ['oxygen', 20.9],
      ['flammable', 0],
      ['hydrogen_sulphide', 0],
      ['carbon_monoxide', 0],
    ] as const) {
      await ok(act(holder, id, '/readings', { kind, value }));
    }
    await ok(submit(id));
    expect((await read(authoriser, id)).openStep).toBeNull();
    await ok(decide(issuer, id));
    // The issuer does not authorise, and the holder takes nothing over before the authoriser.
    expect((await read(issuer, id)).openStep).toBeNull();
    await refused(act(holder, id, '/accept'), 422, 'PTW_NOT_ISSUED');
    await ok(decide(authoriser, id));
    await ok(act(holder, id, '/accept'));
    expect(await read(holder, id)).toMatchObject({ status: 'active', twoRole: true });
  });

  it('comes back from the issuer with a comment and is sent again', async () => {
    const id = await prepared();
    await ok(submit(id));
    await ok(decide(issuer, id, 'revise_and_resubmit', 'Name a second fire watch.'));
    expect(await read(holder, id)).toMatchObject({
      status: 'rejected',
      rejectedReason: 'Name a second fire watch.',
    });
    await ok(submit(id));
    await ok(decide(issuer, id));
    expect((await read(holder, id)).status).toBe('issued');
  });

  it('is renewed once a day, in its last hours, by somebody who does not hold it', async () => {
    const early = await active({ hours: 20 });
    const validTo = new Date(Date.now() + 30 * HOUR).toISOString();
    await refused(
      act(issuer, early, '/renew', { validTo, conditionsConfirmed: true }),
      422,
      'PTW_NOT_RENEWAL_DUE',
    );

    const id = await active({ hours: 8 });
    const next = new Date(Date.now() + 20 * HOUR).toISOString();
    const body = { validTo: next, conditionsConfirmed: true };
    expect((await read(holder, id)).status).toBe('renewal_due');
    await refused(act(holder, id, '/renew', body), 403);
    // The area was cleared before the running period: it is cleared again first.
    await asTime(
      `update ptw_permits set valid_from = now() - interval '1 hour' where id = '${id}'`,
      `update ptw_readings set taken_at = now() - interval '2 hours' where permit_id = '${id}'`,
    );
    await ok(act(holder, id, '/renewal-request', body));
    expect((await read(issuer, id)).renewalRequest).toMatchObject({ validTo: next });
    await refused(act(issuer, id, '/renew', body), 422, 'reading_stale');
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(act(issuer, id, '/renew', body));
    expect(await read(holder, id)).toMatchObject({ validTo: next });
  });

  it('asks the issuer to weigh an overlap with incompatible work', async () => {
    await gasLimits();
    const place = await newPlace();
    const first = await active({ place });
    const second = await asked({ place, type: 'confined_space' });
    const files = { rams: await file(second), rescue_plan: await file(second) };
    await ok(act(holder, second, '', { files }, 'PATCH'));
    await ok(act(holder, second, '/team', { members: [member(issuer, 'standby')] }, 'PUT'));
    for (const [kind, value] of [
      ['oxygen', 20.9],
      ['flammable', 0],
      ['hydrogen_sulphide', 0],
      ['carbon_monoxide', 0],
    ] as const) {
      await ok(act(holder, second, '/readings', { kind, value }));
    }
    await ok(submit(second));
    expect((await read(issuer, second)).conflicts).toMatchObject([
      { permitId: first, acknowledged: false },
    ]);
    await refused(decide(issuer, second), 422, 'PTW_CONFLICT_ACK_REQUIRED');
    await ok(
      act(issuer, second, '/conflict-acks', {
        conflictingPermitId: first,
        reason: 'Hot work stops while the tank is entered.',
      }),
    );
    // Sent again, the overlap is weighed again: the place or the time may have changed.
    await ok(decide(issuer, second, 'revise_and_resubmit', 'Name the entry point.'));
    await ok(submit(second));
    expect((await read(issuer, second)).conflicts).toMatchObject([{ acknowledged: false }]);
    await refused(decide(issuer, second), 422, 'PTW_CONFLICT_ACK_REQUIRED');
    await ok(
      act(issuer, second, '/conflict-acks', {
        conflictingPermitId: first,
        reason: 'The entry point is on the far side.',
      }),
    );
    await ok(decide(issuer, second));
    expect((await read(holder, second)).status).toBe('issued');
  });
});
