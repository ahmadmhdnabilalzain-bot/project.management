/**
 * Who sees a draft, who opens a permit's files, and what is weighed again when times change: the
 * corners of a permit that a review of the module found open.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { describePermits } from '../src/modules/hse/index.js';
import {
  aCommandWaits,
  act,
  active,
  adviser,
  appDatabase,
  asked,
  asTime,
  authoriser,
  colleague,
  company,
  decide,
  endNow,
  gasLimits,
  member,
  file,
  get,
  holder,
  holding,
  HOUR,
  issuer,
  newPlace,
  ok,
  prepared,
  PROJECT,
  read,
  refused,
  rival,
  run,
  send,
  submit,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';

usePermitWorld();

const standby = () => member(holder, 'standby');

const limits = () => gasLimits();

const listed = async (person: Parameters<typeof get>[0]) => {
  const response = await get(person, '/permits');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ items: { id: string }[] }>().items.map((item) => item.id);
};

describe('a draft that was never sent', () => {
  it('stays with its company when its time has passed and it is marked expired', async () => {
    const id = await asked();
    await asTime(`update ptw_permits set status = 'expired', valid_from = now() - interval '9 hours',
                    valid_to = now() - interval '1 second' where id = '${id}'`);
    for (const other of [rival, adviser]) {
      expect((await get(other, `/permits/${id}`)).statusCode).toBe(404);
      expect(await listed(other)).not.toContain(id);
    }
    expect(await listed(holder)).toContain(id);
  });

  it('takes no file once its time has passed, before the sweep has run', async () => {
    const id = await asked();
    await asTime(`update ptw_permits set valid_from = now() - interval '9 hours',
                    valid_to = now() - interval '1 second' where id = '${id}'`);
    const upload = await send(holder, 'POST', '/attachments', {
      recordType: 'ptw',
      recordId: id,
      filename: 'late.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
    });
    await refused(Promise.resolve(upload), 422, 'ATTACHMENT_RECORD_CLOSED');
  });
});

describe('a role limited to one trade', () => {
  it('opens the files of a permit it reads', async () => {
    const id = await prepared();
    await ok(submit(id));
    const engineer = await company('lead_consultant', 'resident_engineer');
    await run(
      `update project_member_roles set abac_conditions =
         '{"disciplines":["civil"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [engineer.userId],
    );
    expect((await read(engineer, id)).id).toBe(id);
    const { rows } = await run('select id from attachments where record_id = $1', [id]);
    const [attached] = rows as { id: string }[];
    const opened = await get(engineer, `/attachments/${attached?.id ?? ''}`);
    expect(opened.statusCode, opened.body).toBe(200);
  });
});

describe('who is offered the open step', () => {
  it('is not the issuer for the authoriser’s step, even when they also authorise', async () => {
    const both = await colleague(holder, 'permit_issuer');
    const id = await asked({ type: 'confined_space' });
    const files = { rams: await file(id), rescue_plan: await file(id) };
    await ok(act(holder, id, '', { files }, 'PATCH'));
    await ok(act(holder, id, '/team', { members: [standby()] }, 'PUT'));
    // Holds the authoriser role as well as the issuer's.
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key,
         abac_conditions)
       select tenant_id, project_member_id, 'permit_authoriser', abac_conditions
         from project_member_roles where project_member_id in
           (select id from project_members where user_id = $1)`,
      [both.userId],
    );
    await limits();
    for (const [kind, value] of [
      ['oxygen', 20.9],
      ['flammable', 0],
      ['hydrogen_sulphide', 0],
      ['carbon_monoxide', 0],
    ] as const) {
      await ok(act(holder, id, '/readings', { kind, value }));
    }
    await ok(submit(id));
    expect((await read(both, id)).openStep).not.toBeNull();
    await ok(decide(both, id));
    expect((await read(both, id)).openStep).toBeNull();
    expect((await read(authoriser, id)).openStep).not.toBeNull();
  });
});

describe('an overlap with a renewal that is asked for', () => {
  it('is shown, accepted and then lets the renewal through', async () => {
    const place = await newPlace();
    const first = await active({ place, hours: 8 });
    await asTime(
      `update ptw_permits set valid_from = now() - interval '1 hour' where id = '${first}'`,
    );
    // Incompatible work that starts after the first permit's end.
    await limits();
    const second = await asked({ place, type: 'confined_space', startsIn: 10 * HOUR, hours: 2 });
    const files = { rams: await file(second), rescue_plan: await file(second) };
    await ok(act(holder, second, '', { files }, 'PATCH'));
    await ok(act(holder, second, '/team', { members: [standby()] }, 'PUT'));
    for (const [kind, value] of [
      ['oxygen', 20.9],
      ['flammable', 0],
      ['hydrogen_sulphide', 0],
      ['carbon_monoxide', 0],
    ] as const) {
      await ok(act(holder, second, '/readings', { kind, value }));
    }
    await ok(submit(second));
    expect((await read(issuer, first)).conflicts).toEqual([]);

    const renewal = {
      validTo: new Date(Date.now() + 20 * HOUR).toISOString(),
      conditionsConfirmed: true,
    };
    await ok(act(holder, first, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(act(holder, first, '/renewal-request', renewal));
    expect((await read(issuer, first)).conflicts).toMatchObject([
      { permitId: second, acknowledged: false },
    ]);
    await refused(act(issuer, first, '/renew', renewal), 422, 'PTW_CONFLICT_ACK_REQUIRED');
    const accepted = { conflictingPermitId: second, reason: 'Hot work ends before the entry.' };
    await ok(act(issuer, first, '/conflict-acks', accepted));
    await ok(act(issuer, first, '/renew', renewal));
  });

  it('accepts an overlap only after the work on the place that is under way', async () => {
    const id = await prepared();
    await ok(submit(id));
    const commit = await holding(
      `select pg_advisory_xact_lock(hashtextextended('ptw.places:${PROJECT}', 0))`,
    );
    const answer = act(issuer, id, '/conflict-acks', {
      conflictingPermitId: randomUUID(),
      reason: 'Screens between them.',
    });
    try {
      await aCommandWaits();
    } finally {
      await commit();
    }
    await refused(answer, 422, 'conflictingPermitId');
  });
});

describe('two writes of the project’s limits at once', () => {
  it('are judged one after the other', async () => {
    await limits();
    const commit = await holding(
      `select pg_advisory_xact_lock(hashtextextended('hse.limits:${PROJECT}', 0))`,
    );
    const written = send(adviser, 'PUT', '/hse-limits', {
      limits: [{ key: 'gas.oxygen.min', value: 19.5, sourceNote: 'Project HSE plan, rev 2.' }],
    });
    try {
      await aCommandWaits();
    } finally {
      await commit();
    }
    await ok(written);
  });
});

describe('a renewal that is asked for', () => {
  it('has an overlap weighed again that was accepted before it was asked', async () => {
    const place = await newPlace();
    const first = await active({ place, hours: 8 });
    await asTime(
      `update ptw_permits set valid_from = now() - interval '1 hour' where id = '${first}'`,
    );
    await limits();
    const second = await asked({ place, type: 'confined_space', startsIn: HOUR, hours: 2 });
    const files = { rams: await file(second), rescue_plan: await file(second) };
    await ok(act(holder, second, '', { files }, 'PATCH'));
    await ok(act(holder, second, '/team', { members: [standby()] }, 'PUT'));
    for (const [kind, value] of [
      ['oxygen', 20.9],
      ['flammable', 0],
      ['hydrogen_sulphide', 0],
      ['carbon_monoxide', 0],
    ] as const) {
      await ok(act(holder, second, '/readings', { kind, value }));
    }
    await ok(submit(second));
    const accepted = { conflictingPermitId: second, reason: 'The tank is sealed until noon.' };
    await ok(act(issuer, first, '/conflict-acks', accepted));
    expect((await read(issuer, first)).conflicts).toMatchObject([{ acknowledged: true }]);
    await ok(act(holder, first, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(
      act(holder, first, '/renewal-request', {
        validTo: new Date(Date.now() + 20 * HOUR).toISOString(),
        conditionsConfirmed: true,
      }),
    );
    expect((await read(issuer, first)).conflicts).toMatchObject([{ acknowledged: false }]);
  });
});

describe('the time a permit was sent or renewed', () => {
  /** Runs a command against a held place lock, and says when the lock was let go. */
  async function heldBack(command: () => ReturnType<typeof act>): Promise<Date> {
    const commit = await holding(
      `select pg_advisory_xact_lock(hashtextextended('ptw.places:${PROJECT}', 0))`,
    );
    const answer = command();
    let released: Date;
    try {
      await aCommandWaits();
    } finally {
      released = new Date();
      await commit();
    }
    await ok(answer);
    return released;
  }

  it('is read after the wait for the place, so that an overlap accepted before it is void', async () => {
    const id = await prepared({ hours: 8 });
    const released = await heldBack(() => submit(id));
    const sent = await run(
      `select at from ptw_status_history where permit_id = $1 and to_status = 'pending_checks'`,
      [id],
    );
    expect((sent.rows[0] as { at: Date }).at.getTime()).toBeGreaterThanOrEqual(released.getTime());

    await ok(decide(issuer, id));
    await ok(act(holder, id, '/accept'));
    await asTime(
      `update ptw_permits set valid_from = now() - interval '1 hour' where id = '${id}'`,
    );
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    const renewal = {
      validTo: new Date(Date.now() + 20 * HOUR).toISOString(),
      conditionsConfirmed: true,
    };
    await ok(act(holder, id, '/renewal-request', renewal));
    const renewedAfter = await heldBack(() => act(issuer, id, '/renew', renewal));
    const renewed = await run('select renewed_at from ptw_renewals where permit_id = $1', [id]);
    expect((renewed.rows[0] as { renewed_at: Date }).renewed_at.getTime()).toBeGreaterThanOrEqual(
      renewedAfter.getTime(),
    );
  });
});

describe('a permit in a notification', () => {
  it('is shown as expired once its time has passed, before the sweep has written it down', async () => {
    const id = await active();
    await endNow(id);
    const describer = describePermits(appDatabase(), { warn: () => undefined });
    const shown = await describer(
      {
        tenantId: TENANT,
        userId: holder.userId,
        organisationId: holder.organisationId,
        locale: 'en',
      },
      [{ id, projectId: PROJECT }] as never,
    );
    expect(shown.get(id)).toMatchObject({ status: 'expired' });
  });
});
