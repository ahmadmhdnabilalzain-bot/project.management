/** What each party sees of a permit and what each is refused (M08-1a), with real sessions. */
import { permitDetailSchema, type PermitDetail, hseLimitListSchema } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  act,
  adviser,
  asked,
  colleague,
  company,
  authoriser,
  developer,
  get,
  holder,
  issuer,
  member,
  newPlace,
  ok,
  prepared,
  refused,
  requestBody,
  rival,
  run,
  send,
  submit,
  usePermitWorld,
  active,
  read,
} from './support/permit-world.js';

usePermitWorld();

/** The path of a place of the project that exists, to limit a person to it. */
async function placePath(): Promise<string> {
  const id = await newPlace();
  const { rows } = await run('select path from location_nodes where id = $1', [id]);
  return (rows[0] as { path: string }).path;
}

describe('what each party is refused', () => {
  it('keeps a draft to its company and shows a sent permit without its team', async () => {
    const id = await prepared();
    await refused(get(adviser, `/permits/${id}`), 404);
    await refused(get(rival, `/permits/${id}`), 404);
    await refused(get(developer, `/permits/${id}`), 404);
    await ok(submit(id));
    for (const other of [adviser, developer, rival]) {
      const seen = await get(other, `/permits/${id}`);
      expect(seen.statusCode, seen.body).toBe(200);
      expect(permitDetailSchema.parse(seen.json())).toMatchObject({ team: null, openStep: null });
      expect(permitDetailSchema.parse(seen.json()).limited).toBe(other === rival);
      expect(seen.body).not.toContain(issuer.userId);
    }
  });

  it('refuses every write of another company', async () => {
    const id = await prepared();
    for (const other of [adviser, developer, rival]) {
      for (const [method, path, body] of [
        ['PATCH', '', { description: 'Changed by another company.' }],
        ['PUT', '/team', { members: [] }],
        ['POST', '/readings', { kind: 'hot_work_area_cleared' }],
        ['POST', '/submit', { teamInducted: true }],
        ['POST', '/accept', {}],
        ['POST', '/close', { handbackNote: 'Done.', siteLeftSafe: true }],
      ] as const) {
        const got = await act(other, id, path, body, method);
        expect([403, 404], `${method} ${path}: ${got.body}`).toContain(got.statusCode);
      }
    }
    // Who may not ask for a permit: the consultant and the developer.
    for (const other of [adviser, developer]) {
      await refused(send(other, 'POST', '/permits', await requestBody({})), 403);
    }
    // Still a draft: another company's list does not hold it.
    const listed = await get(rival, '/permits');
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.body).not.toContain(id);
  });

  it('lets the host’s safety role set the project’s gas limits, and no contractor', async () => {
    const limits = [{ key: 'gas.flammable.max', value: 100, sourceNote: 'Loosened.' }];
    const other = await company('enabling_contractor', 'permit_authoriser');
    for (const person of [holder, authoriser, other, developer]) {
      await refused(send(person, 'PUT', '/hse-limits', { limits }), 403);
    }
    const { rows } = await run('select value from project_hse_limits where value = 100');
    expect(rows).toEqual([]);
  });

  it('lets a contractor only tighten a limit, and only for its own permits', async () => {
    const limit = (key: string, value: number) => ({ key, value, sourceNote: 'Method.' });
    const project = [limit('gas.flammable.max', 10), limit('gas.oxygen.min', 19.5)];
    await ok(send(adviser, 'PUT', '/hse-limits', { limits: project }));
    const own = (person: typeof holder, ...limits: object[]) =>
      send(person, 'PUT', '/hse-limits/own', { limits });

    for (const looser of [limit('gas.flammable.max', 11), limit('gas.oxygen.min', 19)]) {
      await refused(own(authoriser, looser), 400);
    }
    // The project has none to be stricter than.
    await refused(own(authoriser, limit('gas.carbon_monoxide.max', 20)), 400);
    await ok(own(authoriser, limit('gas.flammable.max', 5), limit('gas.oxygen.min', 20)));
    const narrowed = await colleague(holder, 'permit_authoriser');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [narrowed.userId, { disciplines: 'all', locations: [await placePath()] }],
    );
    // A client side company that was given the role is still not a contractor.
    const client = await company('developer', 'permit_authoriser');
    for (const person of [narrowed, client, developer, adviser]) {
      const got = await own(person, limit('gas.flammable.max', 1));
      expect([403, 404], got.body).toContain(got.statusCode);
    }

    const read = async (person: typeof holder) =>
      hseLimitListSchema.parse((await get(person, '/hse-limits')).json()).items;
    expect(await read(authoriser)).toHaveLength(4);
    expect((await read(rival)).map((one) => one.own)).toEqual([false, false]);
  });

  it('moves a permit only while nothing has been read for its place', async () => {
    const id = await asked();
    const move = async () => act(holder, id, '', { locationNodeId: await newPlace() }, 'PATCH');
    await ok(move());
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await refused(move(), 422, 'PTW_PLACE_HAS_READINGS');
    // What does not move it is still open.
    await ok(act(holder, id, '', { description: 'Welding of the lower rail.' }, 'PATCH'));
  });

  it('takes no team member from another company and no price in words', async () => {
    const id = await asked();
    await refused(
      act(
        holder,
        id,
        '/team',
        { members: [{ ...member(rival, 'fire_watch'), employerOrgId: holder.organisationId }] },
        'PUT',
      ),
      422,
      'employerOrgId',
    );
    // Nor with the company that person really belongs to.
    await refused(
      act(holder, id, '/team', { members: [member(rival, 'fire_watch')] }, 'PUT'),
      422,
      'employerOrgId',
    );
    await refused(act(holder, id, '', { description: 'Welding for AED 500.' }, 'PATCH'), 422);
  });

  it('answers a repeated request with the first answer and a changed one with a refusal', async () => {
    const key = randomUUID();
    const body = await requestBody({});
    const first = await send(holder, 'POST', '/permits', body, undefined, key);
    const again = await send(holder, 'POST', '/permits', body, undefined, key);
    expect(again.json<PermitDetail>().id).toBe(first.json<PermitDetail>().id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    await refused(
      send(holder, 'POST', '/permits', { ...body, description: 'Other.' }, undefined, key),
      422,
    );
  });

  it('judges a reading and the checks by the company’s stricter limit', async () => {
    const project = [
      { key: 'gas.oxygen.min', value: 19.5, sourceNote: 'Plan.' },
      { key: 'gas.oxygen.max', value: 23.5, sourceNote: 'Plan.' },
      { key: 'gas.flammable.max', value: 10, sourceNote: 'Plan.' },
      { key: 'gas.hydrogen_sulphide.max', value: 5, sourceNote: 'Plan.' },
      { key: 'gas.carbon_monoxide.max', value: 25, sourceNote: 'Plan.' },
      { key: 'gas.max_age_minutes', value: 60, sourceNote: 'Plan.' },
    ];
    await ok(send(adviser, 'PUT', '/hse-limits', { limits: project }));
    const id = await asked({ type: 'confined_space' });
    const values = { oxygen: 20.9, flammable: 4, hydrogen_sulphide: 0, carbon_monoxide: 0 };
    const measure = async (kind: string, value: number) => {
      await ok(act(holder, id, '/readings', { kind, value }));
    };
    for (const [kind, value] of Object.entries(values)) await measure(kind, value);
    // Tightened after the gas was measured: the checks judge again.
    const strict = [{ key: 'gas.flammable.max', value: 2, sourceNote: 'Our method.' }];
    await ok(send(authoriser, 'PUT', '/hse-limits/own', { limits: strict }));
    // Judged again at the checks, whatever the stored mark says.
    await refused(submit(id), 422, 'reading_over_limit');
    // And a new reading is marked by the company’s limit as it is taken.
    await measure('flammable', 4);
    const { readings } = await read(holder, id);
    expect(readings.filter((one) => one.kind === 'flammable').at(-1)?.withinLimit).toBe(false);
  });

  it('keeps a contractor from taking over another contractor’s stop', async () => {
    const id = await active();
    await ok(act(holder, id, '/suspend', { reason: 'Unsafe.' }));
    await refused(act(rival, id, '/suspend', { reason: 'Ours now.' }), 422, 'PTW_NOT_ACTIVE');
  });
});
