/**
 * The approval chain of a variation as signed-in people use it: the consultant assesses, the owner
 * approves, and neither an amount nor a way round the owner appears on the way. The engine, the
 * decision route and the database are the real ones. Only the signature is stood in for: signing a
 * variation needs evidence tables that do not exist yet, which the first test of the owner's step
 * shows is refused, not waved through.
 */
import { randomUUID } from 'node:crypto';
import type { Variation, VariationDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { DecisionSigning } from '../src/modules/signatures/services/decision-signing.js';
import { StepSignatureVerifier } from '../src/modules/signatures/services/step-signature-verifier.js';
import { WORKFLOW_SIGNATURE_VERIFIER } from '../src/modules/platform/workflow/workflow.tokens.js';
import type { Person } from './support/seats.js';
import {
  AMOUNT,
  BASE,
  browserOf,
  command,
  database,
  draft,
  PROJECT,
  TENANT,
  VARIATIONS,
  price,
  priceUrl,
  call,
  read,
  run,
  submitted,
  useVariationWorld,
  WALLED,
  who,
} from './support/variation-session.js';
import { TemplateRepository } from '../src/modules/platform/workflow/index.js';
import {
  DEFAULT_VARIATION_CHAIN,
  VARIATION_TEMPLATE_KEY,
} from '../src/modules/variations/approval/variation.chain.js';
import { ORIGIN } from './support/auth-session-harness.js';

/** Stands in for the signing of a variation; `signed` is off until a test turns it on. */
const signing = { accepts: false };

useVariationWorld((builder) => {
  builder
    .overrideProvider(DecisionSigning)
    .useValue({
      prepare: () => Promise.resolve(),
      authenticate: () => Promise.resolve({ sidHash: 'test' }),
      commit: () => Promise.resolve({ id: randomUUID() }),
      recordAudit: () => Promise.resolve(),
    })
    .overrideProvider(WORKFLOW_SIGNATURE_VERIFIER)
    // Refused by the real verifier unless a test says that a signature is on record.
    .useValue({
      verify: (...args: Parameters<StepSignatureVerifier['verify']>) =>
        signing.accepts ? Promise.resolve() : new StepSignatureVerifier().verify(...args),
    });
});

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

interface Decision {
  readonly outcome: string;
  readonly comment?: string;
  readonly signed?: boolean;
}

/** Decides the step the person's own read offers. */
async function decide(person: Person, id: string, { outcome, comment, signed }: Decision) {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error('No open step for this person.');
  const browser = await browserOf(person);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      'if-match': `"${String(openStep.rowVersion)}"`,
    },
    undefined,
    {
      outcome,
      ...(comment === undefined ? {} : { comment }),
      ...(signed === true ? { signature: SIGNATURE } : {}),
    },
  );
}

async function assessed(): Promise<VariationDetail> {
  const sent = await submitted();
  const answer = await decide(who.consultantQs, sent.id, { outcome: 'approved' });
  expect(answer.statusCode, answer.body).toBe(200);
  return read(who.surveyor, sent.id);
}

const statusOf = async (id: string) => (await read(who.surveyor, id)).status;

describe('a submitted variation', () => {
  it('waits for the consultant, who alone is offered the step', async () => {
    const sent = await submitted();
    expect(sent).toMatchObject({ status: 'under_assessment', ownerApprovalRequired: true });
    expect((await read(who.consultantQs, sent.id)).openStep).not.toBeNull();
    for (const person of [who.surveyor, who.manager, who.director, who.certifier, who.rival]) {
      expect((await read(person, sent.id)).openStep).toBeNull();
    }
  });

  it('is decided by nobody else, through the decision route itself', async () => {
    const sent = await submitted();
    const { openStep } = await read(who.consultantQs, sent.id);
    for (const person of [who.surveyor, who.director, who.certifier, who.rival]) {
      const browser = await browserOf(person);
      const answer = await browser.request(
        'POST',
        `${BASE}/workflow/steps/${openStep?.stepId ?? ''}/decisions`,
        {
          'x-pm-csrf': '1',
          origin: ORIGIN,
          'idempotency-key': `"${randomUUID()}"`,
          'if-match': `"${String(openStep?.rowVersion ?? 0)}"`,
        },
        undefined,
        { outcome: 'approved' },
      );
      expect([403, 404], answer.body).toContain(answer.statusCode);
      expect(answer.body).not.toContain(String(AMOUNT));
    }
    expect(await statusOf(sent.id)).toBe('under_assessment');
  });

  it('says who may open the price, so that a screen asks for nobody else', async () => {
    const sent = await submitted();
    for (const name of WALLED) {
      expect((await read(who[name], sent.id)).mayReadPrice, name).toBe(false);
    }
    expect((await read(who.surveyor, sent.id)).mayReadPrice).toBe(true);
    expect((await read(who.director, sent.id)).mayReadPrice).toBe(true);
  });

  it('moves to the owner when the consultant agrees, without showing a price', async () => {
    const sent = await assessed();
    expect(sent.status).toBe('awaiting_owner');
    expect((await read(who.director, sent.id)).openStep).not.toBeNull();
    for (const name of WALLED) {
      const seen = await read(who[name], sent.id);
      expect(JSON.stringify(seen)).not.toContain(String(AMOUNT));
      expect(seen.openStep).toBeNull();
    }
    // The owner reads the price it is asked to approve.
    const priced = await call(who.director, 'GET', priceUrl(sent.id));
    expect(priced.json()).toMatchObject({ quotedMinor: AMOUNT });
    const events = await run(`select payload::text as body from outbox_event`);
    expect(JSON.stringify(events.rows)).not.toContain(String(AMOUNT));
  });

  it('keeps a price out of a reviewer’s comment', async () => {
    const sent = await submitted();
    const answer = await decide(who.consultantQs, sent.id, {
      outcome: 'revise_and_resubmit',
      comment: 'Reduce it to AED 4,500.',
    });
    expect(answer.statusCode, answer.body).toBe(422);
    expect(await statusOf(sent.id)).toBe('under_assessment');
  });
});

describe('a rejection', () => {
  it('of a priced variation is not the consultant’s, who may still send it back', async () => {
    const sent = await submitted();
    expect(sent.hasCost).toBe(true);
    const refusedByUs = await decide(who.consultantQs, sent.id, {
      outcome: 'rejected',
      comment: 'Not needed.',
    });
    expect(refusedByUs.statusCode, refusedByUs.body).toBe(403);
    expect(await statusOf(sent.id)).toBe('under_assessment');
    const returned = await decide(who.consultantQs, sent.id, {
      outcome: 'revise_and_resubmit',
      comment: 'Give the basis of the rate.',
    });
    expect(returned.statusCode, returned.body).toBe(200);
    expect(await statusOf(sent.id)).toBe('returned');
  });

  it('of a variation without a price is the consultant’s to give', async () => {
    const { id } = await draft({ timeEffectDaysClaimed: 5, affectsCompletion: true });
    const sentAnswer = await command(who.surveyor, id, 'submit');
    expect(sentAnswer.statusCode, sentAnswer.body).toBe(200);
    expect(sentAnswer.json()).toMatchObject({ hasCost: false });

    const answer = await decide(who.consultantQs, id, {
      outcome: 'rejected',
      comment: 'Not needed.',
    });

    expect(answer.statusCode, answer.body).toBe(200);
    expect(await statusOf(id)).toBe('rejected');
  });

  it('stays the owner’s once a priced variation was sent back', async () => {
    const sent = await submitted();
    await decide(who.consultantQs, sent.id, {
      outcome: 'revise_and_resubmit',
      comment: 'Give the basis.',
    });
    // The contractor cannot take the price back out of sight: the edit has no such field.
    const edit = await call(who.surveyor, 'PATCH', `${VARIATIONS}/${sent.id}`, {
      body: { hasCost: false },
      version: (await read(who.surveyor, sent.id)).rowVersion,
    });
    expect(edit.statusCode, edit.body).toBe(400);
    expect((await read(who.surveyor, sent.id)).hasCost).toBe(true);
  });

  it('is the owner’s once the consultant has agreed', async () => {
    const sent = await assessed();
    signing.accepts = true;
    const answer = await decide(who.director, sent.id, {
      outcome: 'rejected',
      comment: 'Not this year.',
      signed: true,
    });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await statusOf(sent.id)).toBe('rejected');
  });
});

describe('the owner’s step', () => {
  it('is refused without a signature, and with one that is not on record', async () => {
    const sent = await assessed();
    signing.accepts = false;
    const bare = await decide(who.director, sent.id, { outcome: 'approved' });
    expect(bare.json(), bare.body).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    const forged = await decide(who.director, sent.id, { outcome: 'approved', signed: true });
    expect(forged.statusCode, forged.body).toBe(422);
    expect(forged.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(await statusOf(sent.id)).toBe('awaiting_owner');
  });

  it('approves, once signed, and the approved variation is changed no more', async () => {
    const sent = await assessed();
    signing.accepts = true;
    const answer = await decide(who.director, sent.id, { outcome: 'approved', signed: true });
    expect(answer.statusCode, answer.body).toBe(200);
    const done = await read(who.surveyor, sent.id);
    expect(done).toMatchObject({ status: 'approved', actions: [], openStep: null });
    expect(done.decidedAt).not.toBeNull();
    const withdrawn = await command(who.surveyor, sent.id, 'withdraw');
    expect(withdrawn.json()).toMatchObject({ code: 'VARIATION_ALREADY_DECIDED' });
  });

  it('sends it back, and the next round keeps the number and both figures', async () => {
    const sent = await assessed();
    signing.accepts = true;
    const back = await decide(who.director, sent.id, {
      outcome: 'revise_and_resubmit',
      comment: 'Show the quantities.',
      signed: true,
    });
    expect(back.statusCode, back.body).toBe(200);
    const returned = await read(who.surveyor, sent.id);
    expect(returned).toMatchObject({ status: 'returned', actions: ['edit', 'submit', 'withdraw'] });

    await price(sent.id, AMOUNT - 1, 1);
    const again = await command(who.surveyor, sent.id, 'submit');
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<Variation>()).toMatchObject({ ref: sent.ref, status: 'under_assessment' });
    const entries = await call(
      who.director,
      'GET',
      priceUrl(sent.id).replace('commercial', 'cost-entries'),
    );
    expect(entries.json()).toMatchObject({
      items: [
        { cycleNo: 1, kind: 'quotation', amountMinor: AMOUNT },
        { cycleNo: 2, kind: 'revised_quotation', amountMinor: AMOUNT - 1 },
      ],
    });
  });
});

describe('a tenant that holds the chain of revision 1', () => {
  it('sends a returned variation again under the chain with two people', async () => {
    const sent = await submitted();
    await decide(who.consultantQs, sent.id, {
      outcome: 'revise_and_resubmit',
      comment: 'Give the basis.',
    });
    // The chain as it was before the owner step barred the assessor, now the latest published one.
    const { stages, ...rest } = DEFAULT_VARIATION_CHAIN;
    const old = {
      ...rest,
      revision: 1,
      stages: stages.map(({ step }) => ({
        step: { ...step, constraints: { actorNot: ['instance.submitter'] } },
      })),
    };
    const scope = {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: who.surveyor.participantId,
    };
    await database.withScope(scope, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: TENANT,
        templateKey: VARIATION_TEMPLATE_KEY,
        definition: old,
        publishedBy: null,
      }),
    );

    const again = await command(who.surveyor, sent.id, 'submit');

    expect(again.statusCode, again.body).toBe(200);
    const { rows } = await run(
      `select definition->>'revision' as revision from workflow_template_version
        where template_key = '05.variation' order by version desc limit 1`,
    );
    expect(rows).toEqual([{ revision: String(DEFAULT_VARIATION_CHAIN.revision) }]);
  });
});

describe('taking it back', () => {
  it('recalls before anyone decided, and the next submission starts afresh', async () => {
    const sent = await submitted();
    const recalled = await command(who.surveyor, sent.id, 'recall');
    expect(recalled.statusCode, recalled.body).toBe(200);
    expect(recalled.json<Variation>()).toMatchObject({ status: 'draft', ref: sent.ref });
    expect((await read(who.consultantQs, sent.id)).openStep).toBeNull();
    const again = await command(who.surveyor, sent.id, 'submit');
    expect(again.json<Variation>()).toMatchObject({ status: 'under_assessment' });
  });

  it('cannot recall once the consultant decided, and can still withdraw', async () => {
    const sent = await assessed();
    const recalled = await command(who.surveyor, sent.id, 'recall');
    expect(recalled.json()).toMatchObject({ code: 'VARIATION_ALREADY_DECIDED' });
    const withdrawn = await command(who.surveyor, sent.id, 'withdraw');
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect((await read(who.director, sent.id)).openStep).toBeNull();
  });

  it('tells a reviewer holding the old step that it is gone, not that it never was', async () => {
    const sent = await submitted();
    const { openStep } = await read(who.consultantQs, sent.id);
    await command(who.surveyor, sent.id, 'recall');
    const browser = await browserOf(who.consultantQs);
    const late = await browser.request(
      'POST',
      `${BASE}/workflow/steps/${openStep?.stepId ?? ''}/decisions`,
      {
        'x-pm-csrf': '1',
        origin: ORIGIN,
        'idempotency-key': `"${randomUUID()}"`,
        'if-match': `"${String(openStep?.rowVersion ?? 0)}"`,
      },
      undefined,
      { outcome: 'approved' },
    );
    expect(late.statusCode, late.body).toBe(409);
  });

  it('is nobody else’s to take back', async () => {
    const sent = await submitted();
    for (const person of [who.director, who.certifier, who.consultantQs, who.rival]) {
      const answer = await command(person, sent.id, 'recall');
      expect(answer.statusCode, answer.body).toBe(403);
    }
  });
});
