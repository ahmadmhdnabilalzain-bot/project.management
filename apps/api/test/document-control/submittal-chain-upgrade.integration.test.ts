/**
 * A tenant that holds an older product default of the review chain: its next submit runs on the new
 * one, an open review stays where it started, and a chain the tenant published itself is kept.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBMITTAL_CHAIN,
  SUBMITTAL_TEMPLATE_KEY,
} from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  draft,
  fixture,
  send,
  startSubmitFixtureWithoutChain,
  users,
} from './submittal-submit.fixture.js';

beforeAll(startSubmitFixtureWithoutChain);

afterAll(async () => {
  await fixture.stop();
});

/** The default as an earlier release had it: the consultant step took fewer outcomes. */
const olderDefault = () => {
  const [check, review] = DEFAULT_SUBMITTAL_CHAIN.stages;
  return {
    stages: [check, { step: { ...review.step, outcomes: review.step.outcomes.slice(0, 2) } }],
  };
};

const templates = new TemplateRepository();

const publish = (definition: unknown, publishedBy: string | null) =>
  fixture.asParty(IDS.contractor, (tx) =>
    templates.publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: SUBMITTAL_TEMPLATE_KEY,
      definition,
      publishedBy,
    }),
  );

const latest = () =>
  fixture.asParty(IDS.contractor, (tx) => templates.load(tx, SUBMITTAL_TEMPLATE_KEY));

const versionOfInstance = async (submittalId: string): Promise<number> => {
  const { rows } = await fixture.postgres.adminPool.query<{ template_version: number }>(
    `select template_version from grt_workflow_instance where record_id = $1`,
    [submittalId],
  );
  return rows[0]?.template_version ?? 0;
};

async function sent(): Promise<string> {
  const { submittalId } = await draft();
  await send(submittalId);
  return submittalId;
}

// The two tests build on each other: a published version is never removed.
describe('the review chain of a tenant at a submit', () => {
  let first: string;

  it('keeps a chain the tenant published itself', async () => {
    await publish(olderDefault(), users.engineer);

    first = await sent();

    expect((await latest()).version).toBe(1);
    expect(await versionOfInstance(first)).toBe(1);
  });

  it('replaces an older product default, for new submits only', async () => {
    await publish(olderDefault(), null);

    const next = await sent();
    const after = await sent();

    const current = await latest();
    expect(current.version).toBe(3);
    expect(current.publishedBy).toBeNull();
    expect(current.definition.stages[1]).toMatchObject({
      step: { outcomes: DEFAULT_SUBMITTAL_CHAIN.stages[1].step.outcomes },
    });
    expect(await versionOfInstance(next)).toBe(3);
    expect(await versionOfInstance(after)).toBe(3);
    expect(await versionOfInstance(first)).toBe(1);
  });

  it('never goes back: a newer product chain survives an older release', async () => {
    // What a later release left behind before this one was put back.
    const newer = { ...olderDefault(), revision: DEFAULT_SUBMITTAL_CHAIN.revision + 1 };
    const published = await publish(newer, null);

    const next = await sent();

    expect((await latest()).version).toBe(published.version);
    expect(await versionOfInstance(next)).toBe(published.version);
  });
});
