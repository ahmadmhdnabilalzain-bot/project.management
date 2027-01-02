/**
 * A certificate that does not go through the first time: returned, corrected and sent again, or
 * withdrawn; and under the Silver Book, certified by the employer, who has no Engineer.
 */
import { randomBytes } from 'node:crypto';
import type { TocDetail } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  ok,
  refused,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import {
  dated,
  decide,
  decided,
  engineer,
  otherConsultant,
  get,
  mainContract,
  TOCS,
  TODAY,
} from './support/handover-toc.js';
import type { Person } from './support/seats.js';

useHandoverProject('director', {
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

let resident: Person;
let outsider: Person;

beforeAll(async () => {
  resident = await engineer();
  outsider = await otherConsultant();
  await mainContract('fidic_silver_epc');
  // Nothing is left for the gate to hold: the employer answers for each population.
  for (const kind of ['quality_records', 'package_not_required', 'authority_outputs']) {
    await ok(201, who.director, 'POST', `${BASE}/handover-attestations`, {
      body: { kind, reason: 'Checked on site.' },
    });
  }
}, 120_000);

const create = () => ok<TocDetail>(201, who.contractor, 'POST', TOCS, { body: {} });
const post = (person: Person, id: string, action: 'requests' | 'withdrawals') =>
  ok<TocDetail>(200, person, 'POST', `${TOCS}/${id}/${action}`);

describe('a certificate', () => {
  it('is moved only by the company that requested it, whoever else may prepare one', async () => {
    // The rival's project manager holds `toc:create` and `toc:submit`, and prepared none of this.
    const draft = await create();
    const url = `${TOCS}/${draft.id}`;
    const edit = await call(who.rival, 'PATCH', url, {
      body: { conditions: 'Mine.' },
      version: draft.rowVersion,
    });
    expect(edit.statusCode, edit.body).toBe(403);
    await refused(403, 'FORBIDDEN', who.rival, 'POST', `${url}/requests`);
    await refused(403, 'FORBIDDEN', who.rival, 'POST', `${url}/withdrawals`);
    await post(who.contractor, draft.id, 'withdrawals');
  });

  it('is withdrawn before the inspection begins, and another takes its place', async () => {
    const draft = await create();
    expect((await post(who.contractor, draft.id, 'withdrawals')).status).toBe('withdrawn');

    const sent = await create();
    await post(who.contractor, sent.id, 'requests');
    expect((await post(who.contractor, sent.id, 'withdrawals')).status).toBe('withdrawn');
    expect((await get(resident, sent.id)).step).toBeNull();
    const { rows } = await run<{ n: number }>(
      `select count(*)::int as n from workflow_step where status = 'open'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  let id = '';

  it('is returned, corrected by its requester and sent again', async () => {
    id = (await create()).id;
    await post(who.contractor, id, 'requests');
    await refused(422, 'TOC_NOT_EDITABLE', who.contractor, 'POST', `${TOCS}/${id}/requests`);
    await decided(resident, id, { outcome: 'revise_and_resubmit' });
    const returned = await get(who.contractor, id);
    expect(returned).toMatchObject({ status: 'refused', roundNo: 1 });
    expect(returned.actions).toEqual(['edit', 'request', 'withdraw']);

    const edit = (person: Person, version: number) =>
      call(person, 'PATCH', `${TOCS}/${id}`, { body: { conditions: 'Done.' }, version });
    expect((await edit(who.director, returned.rowVersion)).statusCode).toBe(403);
    expect((await edit(who.contractor, returned.rowVersion - 1)).statusCode).toBe(409);
    expect((await edit(who.contractor, returned.rowVersion)).statusCode).toBe(200);

    expect(await post(who.contractor, id, 'requests')).toMatchObject({
      status: 'requested',
      roundNo: 2,
    });
    // Only the requester takes it back.
    await refused(403, 'FORBIDDEN', who.director, 'POST', `${TOCS}/${id}/withdrawals`);
  });

  it('is certified by the employer under the Silver Book, not by an engineer', async () => {
    await decided(resident, id);
    // Another company's engineer does not date a certificate it is not the consultant of.
    const seen = await get(outsider, id);
    expect((await dated(outsider, seen, TODAY)).statusCode).toBe(403);
    const inspected = await get(resident, id);
    expect(inspected).toMatchObject({
      issuerKind: 'employer',
      issuer: { organisationId: who.director.organisationId },
    });
    expect((await dated(resident, inspected, TODAY)).statusCode).toBe(200);
    await decided(resident, id, { signed: true });

    // Recommended, and both companies still act: it waits for the employer.
    await refused(422, 'TOC_NOT_WITHDRAWABLE', who.contractor, 'POST', `${TOCS}/${id}/withdrawals`);
    expect((await get(resident, id)).step).toBeNull();
    expect((await get(who.director, id)).step?.stepKey).toBe('issueEmployer');
    const certified = await decide(who.director, id, { signed: true });
    expect(certified.statusCode, certified.body).toBe(200);
    expect(await get(who.contractor, id)).toMatchObject({
      status: 'certified',
      certifiedBy: { organisationId: who.director.organisationId },
    });
    const { rows } = await run<{ n: number }>(
      `select count(*)::int as n from grt_signature_event where record_id = $1`,
      [id],
    );
    expect(rows[0]?.n).toBe(2);
  });
});
