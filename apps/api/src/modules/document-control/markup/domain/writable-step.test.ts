import { describe, expect, it } from 'vitest';
import type { ReviewStepRecord } from '../../submittals/domain/review-view.js';
import { writableStep } from './writable-step.js';

const step: ReviewStepRecord = {
  stepId: 'step',
  instanceId: 'instance',
  stepKey: 'consultantReview',
  stageIndex: 1,
  status: 'open',
  organisationId: 'consultant',
  organisationName: 'Consultant',
  outcome: null,
  codeLetter: null,
  openedAt: null,
  dueAt: null,
  decidedAt: null,
  rowVersion: 1,
  candidateUserIds: ['resident'],
  submitterId: 'engineer',
  submitterIds: ['engineer'],
  outcomePermissions: new Map(),
  signatureRequired: true,
  signatureMinAcr: 'pm-password',
  permission: 'submittal:review',
  questionsLeft: 0,
  awaitingSince: null,
  submitterOrganisationId: 'contractor',
  clarifications: [],
  comment: null,
};
const resident = { userId: 'resident', orgId: 'consultant', may: () => true };

describe('who may draw on a revision', () => {
  it('is a candidate of the open step, of its company', () => {
    expect(writableStep([step], [], resident)).toBe(step);
  });

  it.each([
    ['the step is decided', { ...step, status: 'decided' as const }, [], resident],
    ['another company', step, [], { ...resident, orgId: 'client' }],
    ['not offered the step', step, [], { ...resident, userId: 'other' }],
    ['they sent it', { ...step, submitterIds: ['resident'] }, [], resident],
    ['they prepared it', step, ['resident'], resident],
    ['no permission here', step, [], { ...resident, may: () => false }],
    ['a step this module does not know', { ...step, stepKey: 'other' }, [], resident],
  ])('is nobody when %s', (_name, given, contributors, writer) => {
    expect(writableStep([given], contributors, writer)).toBeUndefined();
  });

  it('asks for the permission of the step', () => {
    const asked: string[] = [];
    const may = (permission: string) => asked.push(permission) > 0;
    writableStep([{ ...step, stepKey: 'contractorCheck' }], [], { ...resident, may });
    expect(asked).toEqual(['submittal:check']);
  });
});
