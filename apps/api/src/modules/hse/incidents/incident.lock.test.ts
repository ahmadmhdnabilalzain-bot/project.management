/** Both writers of an incident take its lock before they read what they decide on. */
import { describe, expect, it } from 'vitest';
import { IncidentClassifyService } from './incident.classify.service.js';
import { IncidentNoticeService } from './incident.notice.service.js';

const calls: string[] = [];
const stop = new Error('read');
const deps = {
  notices: { lock: () => Promise.resolve(void calls.push('lock')) },
  reads: {
    visible: () => {
      calls.push('read');
      return Promise.reject(stop);
    },
  },
};
const command = { caller: {}, id: 'i', incidentId: 'i', noticeId: 'n', expectedRowVersion: 1 };

describe('the lock of an incident', () => {
  it.each([
    [
      'classifying',
      () =>
        new IncidentClassifyService(deps as never).classify(
          {} as never,
          command as never,
          {} as never,
        ),
    ],
    [
      'answering a notice',
      () =>
        new IncidentNoticeService(deps as never).markNotRequired(
          {} as never,
          command as never,
          {} as never,
        ),
    ],
  ])('is taken before the first read when %s', async (_name, act) => {
    calls.length = 0;
    await expect(act()).rejects.toBe(stop);
    expect(calls).toEqual(['lock', 'read']);
  });
});
