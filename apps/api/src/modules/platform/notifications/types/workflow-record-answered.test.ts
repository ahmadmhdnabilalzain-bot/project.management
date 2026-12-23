import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../../../platform/events/consumers/handler.js';
import { workflowRecordClosed } from './workflow-record-answered.js';

describe('a closed record', () => {
  it('tells nobody when it was withdrawn', async () => {
    const event = {
      payload: {
        workflow_instance_id: '11111111-1111-4111-8111-111111111111',
        record_ref: { type: 'submittal', id: '22222222-2222-4222-8222-222222222222' },
        template_key: '02.submittal_review',
        outcome: 'withdrawn',
        cycle: 1,
      },
    } as unknown as ConsumedEvent;
    // Nothing is read: the transaction would throw if it were.
    const tx = null as unknown as TenantTransaction;

    expect(await workflowRecordClosed.recipients({ tx, event })).toEqual([]);
  });
});
