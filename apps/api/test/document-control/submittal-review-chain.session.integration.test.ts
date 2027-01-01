import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, run, startStory, stopStory, type Person } from './submittal-story.fixture.js';

/** A project publishes its own review chain (design 02, ER-5); a needed step cannot be left out. */

const OK = 200;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const REFUSED_BY_RULE = 422;

const DUE_DAYS = 10;
const CHAIN = {
  steps: [{ key: 'contractorCheck' }, { key: 'consultantReview', dueDays: DUE_DAYS, questions: 0 }],
};

beforeAll(startStory);
afterAll(stopStory);

const publish = (who: Person, body: object = CHAIN) =>
  call(who, 'POST', '/submittal-review-chain', { body });

const projectVersions = async () =>
  (
    await run(
      `select version, definition from workflow_template_version
        where template_key = '02.submittal_review' and scope_project_id is not null
        order by version`,
      [],
    )
  ).rows as { version: number; definition: unknown }[];

describe("a project's review chain", () => {
  it("is published by nobody without the permission, nor by another contractor's manager", async () => {
    const answers = await Promise.all(
      (['engineer', 'checker', 'resident', 'developer', 'stranger'] as const).map((who) =>
        publish(who),
      ),
    );

    expect(answers.map((answer) => answer.statusCode)).toEqual(
      Array.from({ length: answers.length }, () => FORBIDDEN),
    );
    expect(await projectVersions()).toEqual([]);
  });

  it('is refused without a step the module needs, and with a step it does not know', async () => {
    const short = await publish('manager', { steps: [{ key: 'contractorCheck' }] });
    const unknown = await publish('manager', { steps: [{ key: 'clientApproval' }] });

    expect(short.statusCode, short.body).toBe(REFUSED_BY_RULE);
    expect(short.json()).toMatchObject({ code: 'TEMPLATE_INVALID' });
    expect(unknown.statusCode, unknown.body).toBe(BAD_REQUEST);
    expect(await projectVersions()).toEqual([]);
  });

  it('is published with the days and questions asked for', async () => {
    const published = await publish('manager');

    expect(published.statusCode, published.body).toBe(OK);
    const [stored, ...rest] = await projectVersions();
    expect(rest).toEqual([]);
    expect(published.json()).toEqual({
      templateKey: '02.submittal_review',
      version: stored?.version,
    });
    expect(stored?.definition).toMatchObject({
      stages: [
        { step: { key: 'contractorCheck' } },
        { step: { key: 'consultantReview', sla: { due: { amount: DUE_DAYS } } } },
      ],
    });
    expect(JSON.stringify(stored?.definition)).not.toContain('clarification');
  });
});
