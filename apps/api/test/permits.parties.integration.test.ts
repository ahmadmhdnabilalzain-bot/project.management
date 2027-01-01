/** What each party sees of a permit and what each is refused (M08-1a), with real sessions. */
import { permitDetailSchema, type PermitDetail } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  act,
  adviser,
  asked,
  colleague,
  company,
  developer,
  get,
  holder,
  issuer,
  member,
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

  it('lets only the main contractor, for the whole project, set the gas limits', async () => {
    const limits = [{ key: 'gas.flammable.max', value: 100, sourceNote: 'Loosened.' }];
    const narrowed = await colleague(holder, 'permit_authoriser');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [narrowed.userId, { disciplines: 'all', locations: [`/B-none`] }],
    );
    const other = await company('enabling_contractor', 'permit_authoriser');
    // A role limited to some places may be told there is no such thing: both are refusals.
    for (const person of [narrowed, other]) {
      const got = await send(person, 'PUT', '/hse-limits', { limits });
      expect([403, 404], got.body).toContain(got.statusCode);
    }
    const { rows } = await run('select value from project_hse_limits where value = 100');
    expect(rows).toEqual([]);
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
});
