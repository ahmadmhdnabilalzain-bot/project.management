/** What the decision stories share: a complete draft, and the steps that send it to the client. */
import type { DecisionDetail } from '@pm/contracts';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { expect } from 'vitest';
import { DECISION_APPROVAL_SIGNATURES } from '../../src/modules/client-decisions/decision.signing.js';
import { call } from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

export const DECISIONS = '/client-decisions';

export const COMPLETE_DECISION = {
  titleEn: 'Lobby floor finish',
  category: 'finish_selection',
  lang: 'en',
  addressedOrganisationId: IDS.client,
  dueDate: '2099-03-01',
  dueReasonCode: 'no_programme_link',
  description: 'Two stones are equal in the specification.',
  effectAreas: ['programme'],
  lateEffectText: 'The stone is ordered late.',
  lateEffectLang: 'en',
};

/**
 * Signing a decision is not built, so the API refuses every approval. Stories about what follows
 * an answer stand a given signature in; `decision-signature` runs without it.
 */
export const withSignedApprovals = (builder: TestingModuleBuilder): void => {
  builder
    .overrideProvider(DECISION_APPROVAL_SIGNATURES)
    .useValue({ assertSigned: () => Promise.resolve() });
};

export const readDecision = async (who: string, id: string) =>
  (await call(who, 'GET', `${DECISIONS}/${id}`)).json<DecisionDetail>();

export async function decisionStep(
  who: string,
  id: string,
  verb: string,
  body?: Record<string, unknown>,
) {
  const { rowVersion } = await readDecision(who, id);
  return call(who, 'POST', `${DECISIONS}/${id}/${verb}`, {
    ...(body === undefined ? {} : { body }),
    version: rowVersion,
  });
}

export async function createdDecision(who: string, overrides: Record<string, unknown> = {}) {
  const response = await call(who, 'POST', DECISIONS, {
    body: { ...COMPLETE_DECISION, ...overrides },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
}

export async function addOption(who: string, id: string, labelEn: string) {
  const response = await call(who, 'POST', `${DECISIONS}/${id}/options`, {
    body: { labelEn, lang: 'en' },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
}

/** A choice with two options, sent by the company that raised it. */
export async function sentDecision(who: string, overrides: Record<string, unknown> = {}) {
  const { id } = await createdDecision(who, overrides);
  await addOption(who, id, 'Marble');
  await addOption(who, id, 'Granite');
  const response = await decisionStep(who, id, 'submit');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DecisionDetail>();
}
