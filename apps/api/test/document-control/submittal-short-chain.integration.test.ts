/**
 * A chain that lacks a step the module reads (published before publishing checked it) answers
 * TEMPLATE_INVALID when a record is sent, never a server error, and sends nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  draft,
  fixture,
  send,
  startSubmitFixtureWithoutChain,
  users,
} from './submittal-submit.fixture.js';

beforeAll(async () => {
  await startSubmitFixtureWithoutChain();
  const [check] = DEFAULT_SUBMITTAL_CHAIN.stages;
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: { stages: [check] },
      publishedBy: Object.values(users)[0] ?? null,
    }),
  );
});

afterAll(async () => {
  await fixture.stop();
});

describe('sending a submittal on a chain without the consultant step', () => {
  it('is refused as TEMPLATE_INVALID and leaves the draft as it was', async () => {
    const { submittalId } = await draft();

    await expect(send(submittalId)).rejects.toMatchObject({ rule: 'TEMPLATE_INVALID' });

    const { rows } = await fixture.postgres.adminPool.query<{ state: string; ref: string | null }>(
      `select r.state, s.ref from submittals s
         join submittal_revisions r on r.submittal_id = s.id where s.id = $1`,
      [submittalId],
    );
    expect(rows).toEqual([{ state: 'draft', ref: null }]);
  });
});
