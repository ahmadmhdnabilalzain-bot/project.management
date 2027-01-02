/**
 * The product's own review chain for a sample: the consultant's answer goes out signed. The other
 * sample tests run a chain without a signature, so only this one proves it (R-25).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import {
  call,
  commanded,
  decided,
  fixture,
  openStep,
  run,
  startStory,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { codeOf, complete, location, sampleOf, started } from './material-samples.fixture.js';

beforeAll(async () => {
  await startStory();
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [location, IDS.tenantA, IDS.projectA1, userOf('engineer')],
  );
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: DEFAULT_SUBMITTAL_CHAIN,
      publishedBy: randomUUID(),
    }),
  );
});
afterAll(stopStory);

describe('the consultant answer on a sample', () => {
  it('is not taken without a signature', async () => {
    const { submittalId } = await started();
    await complete(submittalId);
    await commanded('engineer', submittalId, 'submit');
    await decided('checker', submittalId, { outcome: 'approved' });
    const open = await openStep('resident', submittalId);

    const unsigned = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: { outcome: 'approved' },
      version: open.rowVersion,
    });

    expect(unsigned.statusCode, unsigned.body).toBe(422);
    expect(codeOf(unsigned)).toBe('SIGNATURE_REQUIRED');
    expect((await sampleOf('resident', submittalId)).log).toEqual([]);
    expect((await openStep('resident', submittalId)).stepId).toBe(open.stepId);
  });
});
