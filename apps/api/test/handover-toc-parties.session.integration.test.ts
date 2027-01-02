/**
 * Who inspects, recommends and certifies, and what is left when one of them can act no more.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { HandoverAttestation, TocDetail } from '@pm/contracts';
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
  get,
  mainContract,
  sign,
  supervisionConsultant,
  TOCS,
  TODAY,
} from './support/handover-toc.js';
import type { Person } from './support/seats.js';

useHandoverProject('director', {
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

let resident: Person;
let certifier: Person;
let attestationId = '';

beforeAll(async () => {
  resident = await engineer();
  certifier = await engineer();
  await mainContract('fidic_red');
  for (const kind of ['quality_records', 'package_not_required', 'authority_outputs']) {
    const attested = await ok<HandoverAttestation>(
      201,
      who.director,
      'POST',
      `${BASE}/handover-attestations`,
      { body: { kind, reason: 'Checked on site.' } },
    );
    attestationId = attested.id;
  }
}, 120_000);

const requested = async (): Promise<string> => {
  const { id } = await ok<TocDetail>(201, who.contractor, 'POST', TOCS, { body: {} });
  await ok(200, who.contractor, 'POST', `${TOCS}/${id}/requests`);
  return id;
};

const withdraw = (id: string) =>
  ok<TocDetail>(200, who.contractor, 'POST', `${TOCS}/${id}/withdrawals`);

const dateIt = async (person: Person, id: string) => {
  expect((await dated(person, await get(person, id), TODAY)).statusCode).toBe(200);
};

const setStatus = (person: Person, status: 'active' | 'removed') =>
  run(`update participants set status = $2 where id = $1`, [person.participantId, status]);

/** Gives the company a second appointment on the contractor's side, while `work` runs. */
async function alsoContractor(person: Person, work: () => Promise<void>): Promise<void> {
  const id = randomUUID();
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     select $1, tenant_id, project_id, organisation_id, 'enabling_contractor', 'active',
       'user' from participants where id = $2`,
    [id, person.participantId],
  );
  try {
    await work();
  } finally {
    await run(`delete from participants where id = $1`, [id]);
  }
}

describe('who inspects', () => {
  it('is the lead design manager where no supervision consultant is appointed', async () => {
    const id = await requested();
    expect((await get(who.lead, id)).step?.stepKey).toBe('inspect');

    await decided(who.lead, id);

    // Under inspection it can still be taken back.
    expect((await get(who.contractor, id)).actions).toContain('withdraw');
    expect((await withdraw(id)).status).toBe('withdrawn');
    expect((await get(who.lead, id)).step).toBeNull();
  });

  it('is the supervision consultant’s resident engineer once one is appointed', async () => {
    const supervision = await supervisionConsultant();
    const id = await requested();

    expect((await get(supervision.engineer, id)).step?.stepKey).toBe('inspect');
    for (const person of [supervision.manager, resident, who.lead]) {
      expect((await get(person, id)).step).toBeNull();
    }

    await decided(supervision.engineer, id);
    await dateIt(supervision.engineer, id);
    // The Engineer joined the contractor's side: nobody of it could certify.
    await alsoContractor(who.lead, async () => {
      const attempt = await decide(supervision.engineer, id, { signed: true });
      expect(attempt.json(), attempt.body).toMatchObject({ code: 'TOC_NO_DECIDER' });
    });
    await decided(supervision.engineer, id, { signed: true });
    await refused(422, 'TOC_NOT_WITHDRAWABLE', who.contractor, 'POST', `${TOCS}/${id}/withdrawals`);

    // The Engineer leaves after the recommendation.
    await setStatus(who.lead, 'removed');
    expect((await get(who.contractor, id)).actions).toContain('withdraw');
    await withdraw(id);
    await setStatus(who.lead, 'active');

    // So does the consultant that recommended.
    const next = await requested();
    await decided(supervision.engineer, next);
    await dateIt(supervision.engineer, next);
    await decided(supervision.engineer, next, { signed: true });
    await setStatus(supervision.engineer, 'removed');
    expect((await withdraw(next)).status).toBe('withdrawn');
  });

  it('stops the lead design manager once a supervision consultant is appointed', async () => {
    const id = await requested();
    const opened = await get(who.lead, id);
    expect(opened.step?.stepKey).toBe('inspect');
    const supervision = await supervisionConsultant();

    expect((await get(who.lead, id)).step).toBeNull();
    const attempt = await call(
      who.lead,
      'POST',
      `${BASE}/workflow/steps/${opened.step?.stepId ?? ''}/decisions`,
      {
        body: { outcome: 'revise_and_resubmit', comment: 'Mine.' },
        version: opened.step?.rowVersion ?? 0,
      },
    );
    expect(attempt.json(), attempt.body).toMatchObject({ code: 'FORBIDDEN' });

    await setStatus(supervision.engineer, 'removed');
    await withdraw(id);
  });

  it('takes no date from the lead design manager once one is appointed', async () => {
    const id = await requested();
    await decided(who.lead, id);
    const supervision = await supervisionConsultant();

    const seen = await get(who.lead, id);
    expect(seen.actions).not.toContain('record_completion');
    expect((await dated(who.lead, seen, TODAY)).statusCode).toBe(403);
    await dateIt(resident, id);

    await setStatus(supervision.engineer, 'removed');
    await withdraw(id);
  });

  it('records no decision of a company that joined the contractor’s side', async () => {
    const id = await requested();

    // A return opens no further step, so only the refusal of the decider stands in the way.
    await alsoContractor(who.lead, async () => {
      const attempt = await decide(resident, id, { outcome: 'revise_and_resubmit' });
      expect(attempt.json(), attempt.body).toMatchObject({ code: 'FORBIDDEN' });
    });

    expect((await get(resident, id)).status).toBe('requested');
    await withdraw(id);
  });
});

describe('a second round', () => {
  let id = '';
  let third: Person;

  it('offers the recommendation only where another person can still certify', async () => {
    id = await requested();
    await decided(resident, id);
    await dateIt(resident, id);
    await decided(resident, id, { signed: true });
    await decided(certifier, id, { outcome: 'revise_and_resubmit', signed: true });
    await ok(200, who.contractor, 'POST', `${TOCS}/${id}/requests`);
    await decided(resident, id);
    await dateIt(resident, id);

    // The resident engineer recommended before and never certifies: only the certifier can.
    expect((await get(certifier, id)).step).toBeNull();
    const offered = await get(resident, id);
    expect(offered.step?.stepKey).toBe('recommend');
    const record = { ...(await get(certifier, id)), step: offered.step };
    const signature = await sign(certifier, record, 'approved');
    const attempt = await call(
      certifier,
      'POST',
      `${BASE}/workflow/steps/${offered.step?.stepId ?? ''}/decisions`,
      { body: { outcome: 'approved', signature }, version: offered.step?.rowVersion ?? 0 },
    );
    expect(attempt.json(), attempt.body).toMatchObject({ code: 'TOC_NO_DECIDER' });

    await decided(resident, id, { signed: true });
  });

  it('is certified once when two certifiers decide at the same time', async () => {
    // Seated after the step opened, so the approval goes round once more to include them.
    third = await engineer();
    await decided(certifier, id, { outcome: 'revise_and_resubmit', signed: true });
    await ok(200, who.contractor, 'POST', `${TOCS}/${id}/requests`);
    await decided(resident, id);
    await dateIt(resident, id);
    await decided(resident, id, { signed: true });

    const answers = await Promise.all(
      [certifier, third].map((person) => decide(person, id, { signed: true })),
    );

    expect(answers.map((one) => one.statusCode).filter((code) => code === 200)).toHaveLength(1);
    expect((await get(certifier, id)).status).toBe('certified');
  });

  it('keeps what was attested once the works are taken over', async () => {
    await refused(
      422,
      'HANDOVER_ATTESTATION_FINAL',
      who.director,
      'POST',
      `${BASE}/handover-attestations/${attestationId}/revoke`,
    );
    const list = await ok<{ mayAttest: boolean }>(
      200,
      who.director,
      'GET',
      `${BASE}/handover-attestations`,
    );
    expect(list.mayAttest).toBe(false);
    await refused(
      422,
      'HANDOVER_ATTESTATION_FINAL',
      who.director,
      'POST',
      `${BASE}/handover-attestations`,
      { body: { kind: 'quality_records', reason: 'Once more.' } },
    );
  });
});
