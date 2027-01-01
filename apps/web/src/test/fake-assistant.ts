import {
  askAssistantRoute,
  type AssistantStatusResponse,
  type AssistantTurnResponse,
  getAssistantStatusRoute,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal, TEST_PROJECT } from './fake-api';

/** Synthetic answers only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const RECORD_PATH = `/projects/${TEST_PROJECT.projectId}/blockers/${id('0b10c')}`;

export function turn(changes: Partial<AssistantTurnResponse> = {}): AssistantTurnResponse {
  return {
    turnId: id('07011'),
    conversationId: id('0c001'),
    question: 'Which blockers are open?',
    askedAt: '2027-01-01T08:00:00.000Z',
    status: 'done',
    answer: {
      asOf: '2027-01-01T08:00:00.000Z',
      parts: [
        {
          kind: 'records',
          records: [
            {
              recordType: 'blocker',
              recordId: id('0b10c'),
              ref: 'BLK-0001',
              title: 'Ceiling not ready',
              status: 'open',
              facts: [{ label: { en: 'Needed by', ar: 'مطلوب بحلول' }, value: '2027-02-01' }],
              path: RECORD_PATH,
            },
          ],
        },
        {
          kind: 'notice',
          code: 'truncated',
          text: { en: 'Only the first are listed.', ar: 'عُرضت الأولى فقط.' },
        },
      ],
    },
    ...changes,
  };
}

export interface FakeAssistant {
  readonly status?: Partial<AssistantStatusResponse>;
  /** One answer for each question asked, in order; an `Error` is a refusal. */
  readonly turns?: readonly (AssistantTurnResponse | Error)[];
}

export const assistantRefusal = (status: number, code: string) =>
  refusal(status, code, askAssistantRoute.operationId);

export function fakeAssistant(server: FakeAssistant = {}) {
  const turns = [...(server.turns ?? [turn()])];
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}) => {
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    if (route.operationId === getAssistantStatusRoute.operationId) {
      return answer(200, { available: true, reason: 'ok', retentionDays: 30, ...server.status });
    }
    if (route.operationId === askAssistantRoute.operationId) {
      const next = turns.shift() ?? turn();
      return next instanceof Error ? Promise.reject(next) : answer(201, next);
    }
    return Promise.reject(new Error(`No fake for ${route.operationId}.`));
  });
  return { client: { call } as unknown as ApiClient, call };
}
