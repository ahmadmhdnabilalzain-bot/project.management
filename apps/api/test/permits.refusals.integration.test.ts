/** What a command refuses because of the state, the place or the person (M08-1a). */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  act,
  active,
  adviser,
  asTime,
  asked,
  colleague,
  decide,
  file,
  read,
  developer,
  holder,
  HOUR,
  newPlace,
  issuer,
  ok,
  prepared,
  refused,
  requestBody,
  rival,
  run,
  send,
  submit,
  usePermitWorld,
} from './support/permit-world.js';

usePermitWorld();

const CLOSE = { handbackNote: 'Done.', siteLeftSafe: true };
const STOP = { reason: 'Unsafe.' };

const sent = async () => {
  const id = await prepared();
  await ok(submit(id));
  return id;
};

describe('a command the state does not allow', () => {
  it('neither changes nor sends again a permit that is sent', async () => {
    const id = await sent();
    await refused(submit(id), 422, 'PTW_NOT_EDITABLE');
    await refused(act(holder, id, '', { description: 'Other.' }, 'PATCH'), 422, 'PTW_NOT_EDITABLE');
    await refused(act(holder, id, '/team', { members: [] }, 'PUT'), 422, 'PTW_NOT_EDITABLE');
  });

  it('stops, lifts and closes nothing that is not working', async () => {
    const draft = await prepared();
    await refused(act(holder, draft, '/suspend', STOP), 422, 'PTW_NOT_ACTIVE');
    await refused(act(holder, draft, '/lift-suspension'), 422, 'PTW_NOT_SUSPENDED');
    await refused(act(holder, draft, '/close', CLOSE), 422, 'PTW_NOT_ACTIVE');
  });

  it('accepts an overlap only of a sent permit, by its issuer, for one that does overlap', async () => {
    const id = await prepared();
    const body = { conflictingPermitId: randomUUID(), reason: 'Screens between them.' };
    await refused(act(issuer, id, '/conflict-acks', body), 422, 'PTW_NOT_PENDING_CHECKS');
    await ok(submit(id));
    const both = await colleague(holder, 'permit_issuer');
    await refused(act(issuer, id, '/conflict-acks', body), 422, 'conflictingPermitId');
    await run(`update ptw_permits set holder_user_id = $2 where id = $1`, [id, both.userId]);
    await refused(act(both, id, '/conflict-acks', body), 403);
  });

  it('wants the lead time of the type again when the permit is sent', async () => {
    const id = await asked({ type: 'lifting', startsIn: 72 * HOUR });
    // Time passed: the start is now within the day of notice.
    await asTime(`update ptw_permits set valid_from = now() + interval '1 minute',
                    valid_to = now() + interval '8 hours' where id = '${id}'`);
    await refused(submit(id), 422, 'PTW_LEAD_TIME_NOT_MET');
  });

  it('renews for one day at most, and once a day', async () => {
    const id = await active({ hours: 8 });
    // The running period has begun: a confirmation made now belongs to it.
    await asTime(
      `update ptw_permits set valid_from = now() - interval '1 hour' where id = '${id}'`,
    );
    const renewal = (hours: number) => ({
      validTo: new Date(Date.now() + hours * HOUR).toISOString(),
      conditionsConfirmed: true,
    });
    const request = (hours: number) => act(holder, id, '/renewal-request', renewal(hours));
    await refused(request(40), 422, 'PTW_VALIDITY_EXCEEDED');
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    const next = renewal(10);
    await refused(act(issuer, id, '/renew', next), 422, 'PTW_RENEWAL_NOT_REQUESTED');
    await ok(act(holder, id, '/renewal-request', next));
    // Only the period that was asked for, and not by the person who asked.
    await refused(act(issuer, id, '/renew', renewal(11)), 422, 'PTW_RENEWAL_NOT_REQUESTED');
    await refused(act(holder, id, '/renew', next), 403);
    await ok(act(issuer, id, '/renew', next));
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await refused(request(11), 422, 'PTW_NOT_RENEWAL_DUE');
  });

  it('asks for a new permit after the longest time of its kind, and for two people', async () => {
    const id = await active({ hours: 8 });
    // Six days and twenty hours old: seven days are the longest a permit lasts.
    await asTime(
      `update ptw_permits set valid_from = valid_to - interval '7 days' + interval '4 hours'
        where id = '${id}'`,
    );
    const renewal = (hours: number) => ({
      validTo: new Date(Date.now() + hours * HOUR).toISOString(),
      conditionsConfirmed: true,
    });
    await refused(
      act(holder, id, '/renewal-request', renewal(20)),
      422,
      'PTW_TOTAL_VALIDITY_EXCEEDED',
    );
    const within = renewal(10);
    // Whoever asks does not approve, also with the right to.
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    const officer = await colleague(holder, 'hse_officer');
    await ok(act(officer, id, '/renewal-request', within));
    await refused(act(officer, id, '/renew', within), 403);
    await ok(act(issuer, id, '/renew', within));
  });
});

describe('a command the person or the company may not give', () => {
  it('refuses another company the commands of the holder on a sent permit', async () => {
    const id = await active();
    for (const [method, path, body] of [
      ['PATCH', '', { description: 'Changed by another company.' }],
      ['POST', '/readings', { kind: 'hot_work_area_cleared' }],
      ['POST', '/accept', {}],
      ['POST', '/close', CLOSE],
    ] as const) {
      await refused(act(rival, id, path, body, method), 403);
    }
  });

  it('refuses the client side a stop', async () => {
    const id = await active();
    await refused(act(developer, id, '/suspend', STOP), 403);
    expect(adviser.organisationId).not.toBe(developer.organisationId);
  });

  it('refuses a place or an activity the project does not have', async () => {
    const body = await requestBody({});
    await refused(
      send(holder, 'POST', '/permits', { ...body, locationNodeId: randomUUID() }),
      422,
      'locationNodeId',
    );
    await refused(
      send(holder, 'POST', '/permits', { ...body, wbsNodeId: randomUUID() }),
      422,
      'wbsNodeId',
    );
  });
});

describe('a right that does not reach this permit', () => {
  const reaches = (userId: string, role: string, locations: readonly string[]) =>
    run(
      `update project_member_roles set abac_conditions = $3 where role_key = $2 and
         project_member_id in (select id from project_members where user_id = $1)`,
      [userId, role, { disciplines: 'all', locations }],
    );

  it('stops no work: the permit is seen, but the right is for other places', async () => {
    const id = await active();
    const elsewhere = await colleague(adviser, 'consultant_hse_adviser');
    await reaches(elsewhere.userId, 'consultant_hse_adviser', [await newPlace()]);
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'inspector', '{"disciplines":"all","locations":"all"}'
         from project_members where user_id = $1`,
      [elsewhere.userId],
    );
    await refused(act(elsewhere, id, '/suspend', STOP), 403);
  });

  it('asks for nothing outside the person’s places', async () => {
    const narrowed = await colleague(holder, 'hse_officer');
    const [mine, theirs] = [await requestBody({}), await requestBody({})];
    // Conditions are stored as the ids of the places.
    await reaches(narrowed.userId, 'hse_officer', [mine.locationNodeId]);
    await refused(send(narrowed, 'POST', '/permits', theirs), 403);
  });

  it('is refused before anything it names is looked at', async () => {
    const body = { ...(await requestBody({})), locationNodeId: randomUUID() };
    await refused(send(adviser, 'POST', '/permits', body), 403);
  });
});

describe('what a request may not ask for', () => {
  const asks = async (changes: object) => ({ ...(await requestBody({})), ...changes });
  const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

  it('is longer than a day, already over, or short of its notice', async () => {
    const post = async (changes: object, code: string) =>
      refused(send(holder, 'POST', '/permits', await asks(changes)), 422, code);
    await post({ validFrom: at(1), validTo: at(30) }, 'PTW_VALIDITY_EXCEEDED');
    await post({ validFrom: at(-9), validTo: at(-1) }, 'PTW_PAST_VALIDITY');
    await post({ type: 'lifting', validFrom: at(0), validTo: at(8) }, 'PTW_LEAD_TIME_NOT_MET');
  });

  it('comes from somebody without the right to ask', async () => {
    await refused(send(adviser, 'POST', '/permits', await requestBody({})), 403);
    await refused(send(developer, 'POST', '/permits', await requestBody({})), 403);
  });

  it('names a file that is not this permit’s own', async () => {
    const id = await asked();
    const other = await file(await asked());
    await refused(act(holder, id, '', { files: { rams: other } }, 'PATCH'), 422, 'files.rams');
  });
});

describe('a decision the approval step does not take', () => {
  const issueStep = async (id: string) => {
    const { openStep } = await read(issuer, id);
    if (openStep === null) throw new Error('No open step for the issuer.');
    return openStep;
  };

  it('is any answer but approval or return', async () => {
    const id = await sent();
    await refused(decide(issuer, id, 'rejected', 'No.'), 422, 'OUTCOME_NOT_ALLOWED');
    expect((await read(issuer, id)).status).toBe('pending_checks');
  });

  it('is one on a permit that has moved on under the step', async () => {
    const id = await sent();
    await issueStep(id);
    await asTime(`update ptw_permits set status = 'issued' where id = '${id}'`);
    await refused(decide(issuer, id), 422, 'PTW_NOT_PENDING_CHECKS');
  });
});
