import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createNotificationTypeRegistry } from '../domain/notification-type.js';
import type { StoredNotification } from '../persistence/feed.repository.js';
import type { DescribeRecords, RecordPresentation } from '../ports.js';
import { workflowStepAssigned } from '../types/workflow-step-assigned.js';
import { present } from './present.js';

const viewer = { tenantId: 't', userId: 'u', organisationId: 'o', locale: 'en' as const };
const presentation: RecordPresentation = {
  typeLabel: 'Submittal',
  reference: 'S-1',
  projectName: 'Tower',
  title: 'Doors',
  status: 'open',
  dueDate: null,
  deepLink: '/s/1',
};

const row = (): StoredNotification =>
  ({
    id: randomUUID(),
    seq: 1,
    typeKey: 'workflow.step_assigned',
    class: 'assignment',
    urgency: 'normal',
    recordType: 'submittal',
    recordId: randomUUID(),
    params: {},
    reasons: ['assignee'],
    createdAt: new Date(),
    readAt: null,
  }) as unknown as StoredNotification;

function dependencies(describe: DescribeRecords, enabled = true) {
  return {
    types: createNotificationTypeRegistry([workflowStepAssigned]),
    describers: new Map([['submittal', describe]]),
    switches: { isRecordTypeEnabled: () => enabled },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
}

const answering = (extra: object = {}) =>
  vi.fn<DescribeRecords>((_viewer, refs) =>
    Promise.resolve(new Map(refs.map((ref) => [ref.id, { ...presentation, ...extra }]))),
  );

describe('present', () => {
  it('asks a port about at most 100 records at a time', async () => {
    const describe = answering();
    const rows = Array.from({ length: 150 }, row);
    expect(await present(dependencies(describe), viewer, rows)).toHaveLength(150);
    expect(describe.mock.calls.map(([, refs]) => refs.length)).toEqual([100, 50]);
  });

  it('copies only the presentation fields, whatever else a port answers', async () => {
    const leaking = answering({ amount: '125000.00', claimValue: 1 });
    const [item] = await present(dependencies(leaking), viewer, [row()]);
    expect(Object.keys(item?.record ?? {}).sort()).toEqual(
      [...Object.keys(presentation), 'id', 'type'].sort(),
    );
  });

  it('shows nothing of a switched-off module, and does not ask its port', async () => {
    const describe = answering();
    expect(await present(dependencies(describe, false), viewer, [row()])).toEqual([]);
    expect(describe).not.toHaveBeenCalled();
  });
});
