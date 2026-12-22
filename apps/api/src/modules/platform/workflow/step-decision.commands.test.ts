import { PROBLEM_CODES } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeIdempotencyStore,
  fakeDatabaseOver,
} from '../../../../test/support/fake-idempotency.js';
import { createStub } from '../../../../test/support/create-stub.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import type { RequestHeaders } from './step-decision.commands.js';
import { StepDecisionCommands } from './step-decision.commands.js';
import type { StepState } from './domain/state.js';

const PROJECT = '33333333-3333-4333-8333-333333333333';
const STEP = '44444444-4444-4444-8444-444444444444';
const principal = createStub<Principal>({
  userId: '22222222-2222-4222-8222-222222222222',
  tenantId: '11111111-1111-4111-8111-111111111111',
  orgId: '55555555-5555-4555-8555-555555555555',
});
const scope = {
  tenantId: principal.tenantId,
  projectId: PROJECT,
  partyOrgId: principal.orgId,
  participantId: '66666666-6666-4666-8666-666666666666',
  principalKeys: ['user:22222222-2222-4222-8222-222222222222'],
};
const actor = {
  userId: principal.userId,
  organisationId: scope.partyOrgId,
  participantId: scope.participantId,
};
const decidedStep = createStub<StepState>({
  id: STEP,
  key: 'review',
  status: 'decided',
  outcome: 'approved',
  decidedAt: new Date('2027-06-03T05:00:00Z'),
  rowVersion: 3,
});
const headers: RequestHeaders = { 'idempotency-key': `"${'k'.repeat(16)}"`, 'if-match': '"2"' };

const decide = vi.fn(() => Promise.resolve(decidedStep));
const assertMayDecide = vi.fn(() => Promise.resolve('instance'));
let database: ReturnType<typeof fakeDatabaseOver>;
let commands: StepDecisionCommands;

beforeEach(() => {
  vi.clearAllMocks();
  const store = new FakeIdempotencyStore();
  database = fakeDatabaseOver(store);
  const idempotency = new IdempotencyService(database, { info: vi.fn(), warn: vi.fn() }, store);
  commands = new StepDecisionCommands({ assertMayDecide, decide }, idempotency, {
    info: vi.fn(),
  });
});

const send = (body: unknown = { outcome: 'approved' }, sent: RequestHeaders = headers) =>
  commands.decide({ principal, scope, projectId: PROJECT, stepId: STEP, headers: sent, body });

describe('the step decision command', () => {
  it('decides with the version from If-Match and answers with the step and its new ETag', async () => {
    const response = await send();

    expect(decide).toHaveBeenCalledWith(expect.anything(), {
      principal,
      actor,
      projectId: PROJECT,
      stepId: STEP,
      outcome: 'approved',
      expectedStepRowVersion: 2,
      signatureEventId: undefined,
    });
    expect(response).toMatchObject({
      status: 200,
      headers: { etag: '"3"' },
      body: {
        id: STEP,
        key: 'review',
        status: 'decided',
        outcome: 'approved',
        decidedAt: '2027-06-03T05:00:00.000Z',
        rowVersion: 3,
      },
    });
  });

  it("runs in the caller's whole seat scope, role keys included", async () => {
    const withScope = vi.spyOn(database, 'withScope');

    await send();

    expect(withScope).toHaveBeenCalledWith(scope, expect.any(Function));
  });

  it('refuses a scope that names no seat, before anything is read', async () => {
    const { participantId: _participant, ...unseated } = scope;

    await expect(
      commands.decide({
        principal,
        scope: unseated,
        projectId: PROJECT,
        stepId: STEP,
        headers,
        body: { outcome: 'approved' },
      }),
    ).rejects.toThrow('seat');
    expect(decide).not.toHaveBeenCalled();
  });

  it('decides once when the same request is sent again', async () => {
    const first = await send();
    const second = await send();

    expect(decide).toHaveBeenCalledOnce();
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replayed']).toBe('true');
  });

  it('refuses a key that was used for another decision', async () => {
    await send();

    await expect(send({ outcome: 'for_information' })).rejects.toMatchObject({
      code: PROBLEM_CODES.idempotencyKeyReused,
    });
  });

  it.each(['comment', 'formData'])('refuses a body that carries %s', async (field) => {
    await expect(send({ outcome: 'approved', [field]: 'x' })).rejects.toMatchObject({
      code: PROBLEM_CODES.validationFailed,
    });
    expect(decide).not.toHaveBeenCalled();
  });

  it.each([
    ['If-Match', { 'idempotency-key': `"${'k'.repeat(16)}"` }, PROBLEM_CODES.preconditionRequired],
    ['Idempotency-Key', { 'if-match': '"2"' }, PROBLEM_CODES.idempotencyKeyRequired],
  ] as const)('refuses a request without %s', async (_name, sent, code) => {
    await expect(send({ outcome: 'approved' }, sent)).rejects.toMatchObject({ code });
    expect(decide).not.toHaveBeenCalled();
  });
});
