import { PROBLEM_CODES } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeIdempotencyStore,
  fakeDatabaseOver,
} from '../../../../test/support/fake-idempotency.js';
import { createStub } from '../../../../test/support/create-stub.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import type { DecisionSigning } from '../../signatures/services/decision-signing.js';
import type { DecidableStep } from './step-decision.service.js';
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

const calls: string[] = [];
const decide = vi.fn(() => {
  calls.push('decide');
  return Promise.resolve(decidedStep);
});
const decidable = createStub<DecidableStep>({
  instanceId: 'instance',
  definition: createStub<DecidableStep['definition']>({ signatureMinAcr: undefined }),
  permission: 'submittal:approve',
  actingForUserId: null,
});
const assertMayDecide = vi.fn(() => Promise.resolve(decidable));
const assertMaySign = vi.fn(() => Promise.resolve(decidable));
const request = createStub<PrincipalRequest>({ ip: '203.0.113.77' });
const committed = {
  id: '77777777-7777-4777-8777-777777777777',
  evidenceSha256: 'a'.repeat(64),
  signedAt: new Date(),
  recordType: 'submittal',
  recordId: STEP,
  challengeId: STEP,
};
const authenticate = vi.fn<DecisionSigning['authenticate']>();
const signing = createStub<DecisionSigning>({
  prepare: vi.fn(() => Promise.resolve()),
  authenticate,
  commit: vi.fn(() => {
    calls.push('commit');
    return Promise.resolve(committed);
  }),
  recordAudit: vi.fn(() => {
    calls.push('audit');
    return Promise.resolve();
  }),
});
const engine = {
  lockForDecision: vi.fn(() => {
    calls.push('lock');
    return Promise.resolve();
  }),
};
let database: ReturnType<typeof fakeDatabaseOver>;
let commands: StepDecisionCommands;

beforeEach(() => {
  vi.clearAllMocks();
  authenticate.mockImplementation(() => {
    calls.push('authenticate');
    return Promise.resolve(
      createStub<Awaited<ReturnType<DecisionSigning['authenticate']>>>({ sidHash: 'f'.repeat(64) }),
    );
  });
  const store = new FakeIdempotencyStore();
  database = fakeDatabaseOver(store);
  const idempotency = new IdempotencyService(database, { info: vi.fn(), warn: vi.fn() }, store);
  calls.length = 0;
  commands = new StepDecisionCommands({
    decisions: {
      assertMayDecide,
      assertMaySign,
      assertDraftsSeen: () => Promise.resolve(),
      decide,
    },
    engine,
    signing,
    idempotency,
    logger: { info: vi.fn() },
  });
});

const send = (body: unknown = { outcome: 'approved' }, sent: RequestHeaders = headers) =>
  commands.decide({
    principal,
    scope,
    projectId: PROJECT,
    stepId: STEP,
    headers: sent,
    body,
    request,
  });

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
        request,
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

  it.each(['formData', 'note'])('refuses a body that carries %s', async (field) => {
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

const signature = {
  challengeId: '88888888-8888-4888-8888-888888888888',
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'desktop',
    browserFamily: 'chromium',
    osFamily: 'linux',
    installId: 'install-1',
    deviceTime: '2027-06-03T05:00:00.000Z',
  },
};

describe('a signed step decision command', () => {
  it('checks the sign-in, locks, signs, decides and writes the audit event last', async () => {
    await send({ outcome: 'approved', signature });

    expect(calls).toEqual(['authenticate', 'lock', 'commit', 'decide', 'audit']);
    expect(decide).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ signatureEventId: committed.id }),
    );
  });

  it('signs once when the same request is sent again', async () => {
    await send({ outcome: 'approved', signature });
    calls.length = 0;

    const replay = await send({ outcome: 'approved', signature });

    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(calls).toEqual([]);
  });

  it('asks for pm-mfa when the template step names no level', async () => {
    await send({ outcome: 'approved', signature });

    expect(authenticate).toHaveBeenCalledWith(request, 'pm-mfa');
  });

  it('asks for the level the template step names', async () => {
    assertMaySign.mockResolvedValueOnce({
      ...decidable,
      definition: { ...decidable.definition, signatureMinAcr: 'pm-password' },
    });

    await send({ outcome: 'approved', signature });

    expect(authenticate).toHaveBeenCalledWith(request, 'pm-password');
  });

  it('neither asks for a sign-in nor signs a decision without a signature', async () => {
    await send();

    expect(calls).toEqual(['decide']);
  });
});
