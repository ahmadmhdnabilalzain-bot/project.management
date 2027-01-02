/**
 * No draft revision can follow an approval yet (M02-5a brings the review actions it waits for), so
 * there is never one that could not be thrown away. The slice that opens this must bring the
 * discard of design 02 §3.3 with it, and this test then turns into its story.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  command,
  decided,
  fixture,
  read,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

beforeAll(async () => {
  await startStory();
  // An approval without a signature, so that the story reaches "approved" by decisions alone.
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: userOf('manager'),
    }),
  );
});
afterAll(stopStory);

describe('after an approval', () => {
  it('offers no new revision and refuses one, so no draft can be left behind', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });
    expect((await read('manager', id)).actions).toEqual([]);

    const refused = await command('engineer', id, 'revisions');

    expect(refused.statusCode, refused.body).toBe(422);
    expect((await read('engineer', id)).state).toBe('approved');
  });
});
