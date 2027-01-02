/** Both writers of an incident take its lock before they read what they decide on. */
import { describe, expect, it } from 'vitest';
import { IncidentActionService } from './incident.action.service.js';
import { handled } from './incident.guard.js';
import { IncidentClassifyService } from './incident.classify.service.js';
import { IncidentNoticeService } from './incident.notice.service.js';

const calls: string[] = [];
const stop = new Error('read');
const deps = {
  incidents: { lock: () => Promise.resolve(void calls.push('lock')) },
  reads: {
    visible: () => {
      calls.push('read');
      return Promise.reject(stop);
    },
  },
};
const command = { caller: {}, id: 'i', incidentId: 'i', noticeId: 'n', expectedRowVersion: 1 };

const service = <Service>(Of: new (given: never) => Service) => new Of(deps as never);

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
    [
      'a step of the follow up',
      () => handled({} as never, deps as never, command.caller as never, 'i', 'incident:close'),
    ],
    [
      'saying an action is done',
      () => service(IncidentActionService).done({} as never, command as never, {}),
    ],
  ])('is taken before the first read when %s', async (_name, act) => {
    calls.length = 0;
    await expect(act()).rejects.toBe(stop);
    expect(calls).toEqual(['lock', 'read']);
  });
});
