/**
 * Who can approve a variation with the product's own signing service in place: nobody yet. The
 * consultant only assesses, whatever the contract's stored policy says, and the owner's approval
 * is refused without a signature on record. Also the edges of a review: two answers at once, a
 * PMC as the only consultant, a reviewer limited to a discipline, and a company that leaves.
 */
import { randomUUID } from 'node:crypto';
import type { VariationDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { ORIGIN } from './support/auth-session-harness.js';
import type { Person } from './support/seats.js';
import {
  AMOUNT,
  BASE,
  browserOf,
  call,
  contractId,
  draftBody,
  nameOf,
  priceBody,
  priceUrl,
  read,
  run,
  submitted,
  TENANT,
  useVariationWorld,
  VARIATIONS,
  who,
} from './support/variation-session.js';

useVariationWorld();

const SIGNATURE = {
  challengeId: randomUUID(),
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'desktop',
    browserFamily: 'test',
    osFamily: 'test',
    installId: 'test',
    deviceTime: '2026-12-23T10:00:00.000Z',
  },
};

type Step = NonNullable<VariationDetail['openStep']>;

async function send(person: Person, step: Step, outcome: string, extra: object = {}) {
  const browser = await browserOf(person);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${step.stepId}/decisions`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      'if-match': `"${String(step.rowVersion)}"`,
    },
    undefined,
    { outcome, ...extra },
  );
}

async function offered(person: Person, id: string): Promise<Step> {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error(`No open step for ${nameOf(person)}.`);
  return openStep;
}

const statusOf = async (id: string) => (await read(who.surveyor, id)).status;

describe('approval with the product’s own signing', () => {
  it('moves the consultant’s agreement to the owner, even where a stored policy delegates', async () => {
    // The API refuses to store this; a row that holds it still delegates nothing.
    await run(
      `insert into contract_approval_policies
         (tenant_id, project_id, contract_id, currency, engineer_authority_minor,
          owner_approval_always, set_by_participant_id)
       select tenant_id, project_id, id, 'AED', $2, false, $3 from contract where id = $1`,
      [contractId, AMOUNT * 10, who.finance.participantId],
    );
    const sent = await submitted();
    const answer = await send(
      who.consultantQs,
      await offered(who.consultantQs, sent.id),
      'approved',
    );
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await statusOf(sent.id)).toBe('awaiting_owner');

    const step = await offered(who.director, sent.id);
    const bare = await send(who.director, step, 'approved');
    expect(bare.json(), bare.body).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    // This harness holds no seal key, so signing stops before it reads the signature. The refusal
    // of a forged one is tested with the verifier, in variations.approval.session.
    const forged = await send(who.director, step, 'approved', { signature: SIGNATURE });
    expect(forged.statusCode, forged.body).toBe(503);
    expect(forged.json()).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await statusOf(sent.id)).toBe('awaiting_owner');
    await run(`delete from contract_approval_policies where contract_id = $1`, [contractId]);
  });

  it('takes one of two answers sent at once', async () => {
    const sent = await submitted();
    const step = await offered(who.consultantQs, sent.id);
    const answers = await Promise.all([
      send(who.consultantQs, step, 'approved'),
      send(who.consultantQs, step, 'rejected', { comment: 'Not needed.' }),
    ]);
    const codes = answers.map((answer) => answer.statusCode).sort();
    expect(codes[0], answers.map((answer) => answer.body).join()).toBe(200);
    expect(codes[1]).toBeGreaterThanOrEqual(400);
    expect(codes[1]).toBeLessThan(500);
    expect(['awaiting_owner', 'rejected']).toContain(await statusOf(sent.id));
  });
});

describe('a contract whose only consultant is a PMC', () => {
  it('is assessed by that company, which can decide what it is offered', async () => {
    const made = await call(who.finance, 'POST', `${BASE}/contracts`, {
      body: {
        kind: 'main',
        reference: 'ORD-PMC',
        parties: [
          { participantId: who.finance.participantId, role: 'employer' },
          { participantId: who.surveyor.participantId, role: 'contractor' },
          { participantId: who.certifier.participantId, role: 'pmc' },
        ],
      },
    });
    expect(made.statusCode, made.body).toBe(201);
    const contract = made.json<{ id: string }>().id;
    const created = await call(who.surveyor, 'POST', VARIATIONS, {
      body: draftBody({ contractId: contract }),
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<VariationDetail>();
    const priced = await call(who.surveyor, 'PUT', priceUrl(id, contract), { body: priceBody() });
    expect(priced.statusCode, priced.body).toBe(200);
    const sent = await call(who.surveyor, 'POST', `${VARIATIONS}/${id}/submit`, {
      version: (await read(who.surveyor, id)).rowVersion,
    });
    expect(sent.statusCode, sent.body).toBe(200);

    const answer = await send(who.consultantQs, await offered(who.consultantQs, id), 'approved');
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await statusOf(id)).toBe('awaiting_owner');
  });
});

describe('a reviewer’s limits during a review', () => {
  const limit = (conditions: string) =>
    run(
      `update project_member_roles set abac_conditions = $2
        where project_member_id = (select id from project_members where user_id = $1)`,
      [who.consultantQs.userId, conditions],
    );
  const certifierIs = (status: string, deletedAt: string | null = null) =>
    run(`update participants set status = $2, deleted_at = $3 where id = $1 and tenant_id = $4`, [
      who.certifier.participantId,
      status,
      deletedAt,
      TENANT,
    ]);

  it('hold after the step was offered: a role narrowed to other work decides nothing', async () => {
    const sent = await submitted();
    const step = await offered(who.consultantQs, sent.id);
    await limit('{"disciplines": ["plumbing"], "locations": []}');
    try {
      const answer = await send(who.consultantQs, step, 'approved');
      expect([403, 404], answer.body).toContain(answer.statusCode);
      expect(answer.body).not.toContain(String(AMOUNT));
    } finally {
      await limit('{"disciplines": "all", "locations": "all"}');
    }
    expect(await statusOf(sent.id)).toBe('under_assessment');
  });

  it.each([
    ['suspended', 'suspended', null],
    ['removed', 'active', '2026-12-30T00:00:00Z'],
  ] as const)('ends with a company %s during the review', async (_, status, deletedAt) => {
    const sent = await submitted();
    const step = await offered(who.consultantQs, sent.id);
    await certifierIs(status, deletedAt);
    try {
      const answer = await send(who.consultantQs, step, 'approved');
      expect([401, 403, 404], answer.body).toContain(answer.statusCode);
    } finally {
      await certifierIs('active');
    }
    expect(await statusOf(sent.id)).toBe('under_assessment');
  });
});
