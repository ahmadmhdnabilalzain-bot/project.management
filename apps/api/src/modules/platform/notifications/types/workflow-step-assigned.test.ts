import { describe, expect, it } from 'vitest';
import { workflowStepAssigned } from './workflow-step-assigned.js';

/** Who is told that a step is waiting, when its people change. */
describe('workflow.step_assigned', () => {
  const holders = [
    { userId: '11111111-1111-4111-8111-111111111111', organisationId: 'org' },
    { userId: '22222222-2222-4222-8222-222222222222', organisationId: 'org' },
  ];
  const told = (extra: object) =>
    workflowStepAssigned.recipients({
      tx: { execute: () => Promise.resolve({ rows: holders }) },
      event: {
        payload: {
          workflow_instance_id: '33333333-3333-4333-8333-333333333333',
          record_ref: { type: 'submittal', id: '44444444-4444-4444-8444-444444444444' },
          template_key: '02.submittal_review',
          step_id: '55555555-5555-4555-8555-555555555555',
          step_key: 'consultantReview',
          cycle: 1,
          due_at: null,
          ...extra,
        },
      },
    } as never);

  it('tells every holder of a step that has just opened', async () => {
    expect(await told({})).toEqual(holders);
  });

  it('tells only who is new to a reassigned step, not who keeps it', async () => {
    expect(await told({ new_user_ids: [holders[1]?.userId] })).toEqual([holders[1]]);
  });
});
