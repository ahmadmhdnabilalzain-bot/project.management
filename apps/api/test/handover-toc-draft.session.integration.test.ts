/**
 * Who is offered a new certificate: the list says so (`mayCreate`), by the same rule that decides
 * the request, so the screen never offers what is then refused.
 */
import type { TocDetail, TocList } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  ok,
  PROJECT,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import { mainContract, TOCS } from './support/handover-toc.js';
import { type Person, seatsOn } from './support/seats.js';

useHandoverProject();

const OK = 200;
const CREATED = 201;
const FORBIDDEN = 403;
const SET_UP_MS = 120_000;

let limited: Person;

beforeAll(async () => {
  await mainContract('fidic_red');
  limited = await seatsOn(run, TENANT).colleague(PROJECT, who.contractor, 'project_manager');
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": ["ARC"], "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [limited.userId],
  );
}, SET_UP_MS);

const offered = async (person: Person): Promise<boolean> =>
  (await ok<TocList>(OK, person, 'GET', TOCS)).mayCreate;

const draft = async (person: Person): Promise<number> =>
  (await call(person, 'POST', TOCS, { body: {} })).statusCode;

describe('the offer of a new certificate', () => {
  it('is not made to a person limited to one trade, who is also refused', async () => {
    expect(await offered(limited)).toBe(false);
    expect(await draft(limited)).toBe(FORBIDDEN);
  });

  it('is not made to a company that takes nothing over', async () => {
    expect(await offered(who.lead)).toBe(false);
    expect(await offered(who.rival)).toBe(false);
  });

  it('is made to the contractor until a certificate stands, and again once it is withdrawn', async () => {
    expect(await offered(who.contractor)).toBe(true);
    const { id } = await ok<TocDetail>(CREATED, who.contractor, 'POST', TOCS, { body: {} });
    expect(await offered(who.contractor)).toBe(false);
    await ok(OK, who.contractor, 'POST', `${TOCS}/${id}/withdrawals`);
    expect(await offered(who.contractor)).toBe(true);
  });
});
