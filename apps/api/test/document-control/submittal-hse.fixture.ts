/**
 * The story of a method statement: sent to the consultant and its HSE adviser side by side. Used
 * by the sessions about that pair of reviews.
 */
import { expect } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { seedWorkPackage } from '../support/work-package.js';
import {
  addFile,
  commanded,
  create,
  decide,
  decided,
  type Person,
  read,
  run,
  userOf,
} from './submittal-story.fixture.js';

let activity: string;

/** The activity a method statement is written for; call it once the story has started. */
export async function seedActivity(): Promise<void> {
  const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') };
  activity = await seedWorkPackage(run, owner, { nodeType: 'activity' });
}

export async function draft(fields: object = {}): Promise<string> {
  const id = await create({
    kind: 'method_statement',
    activityNodeId: activity,
    countryOfOrigin: undefined,
    ...fields,
  });
  await addFile(id, 'primary');
  await addFile(id, 'hazard_summary');
  return id;
}

export async function withBoth(): Promise<string> {
  const id = await draft();
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  return id;
}

/** The step of this person's own review, which is the one they are offered a choice on. */
export async function ownStep(who: Person, id: string) {
  const step = (await read(who, id)).reviewSteps.find((each) => each.choices.length > 0);
  if (step === undefined) throw new Error(`${who} has no step to decide.`);
  return step;
}

export async function answers(who: Person, id: string, body: object): Promise<void> {
  const response = await decide(who, id, body, await ownStep(who, id));
  expect(response.statusCode, response.body).toBe(200);
}

export const sentBackWith = (comment: string, resubmissionDueOn?: string) => ({
  outcome: 'revise_and_resubmit',
  comment,
  ...(resubmissionDueOn === undefined ? {} : { resubmissionDueOn }),
});
