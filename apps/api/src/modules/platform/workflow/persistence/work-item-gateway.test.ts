import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { WorkItemAccessError, WorkItemGateway } from './work-item-gateway.js';

const failingWith = (error: Error): TenantTransaction =>
  ({ execute: () => Promise.reject(error) }) as unknown as TenantTransaction;

const refusal = Object.assign(new Error('query failed'), { cause: { code: 'WF001' } });

describe('the work-item gateway', () => {
  it('answers 403 NO_ACCESS, keeping the step for the server, when the appointment no longer counts', async () => {
    const closing = new WorkItemGateway().close(failingWith(refusal), 'step-1', 'closed');
    await expect(closing).rejects.toBeInstanceOf(WorkItemAccessError);
    await expect(closing).rejects.toMatchObject({
      code: 'NO_ACCESS',
      status: 403,
      stepId: 'step-1',
      message: 'You can no longer act on this step.',
      cause: refusal,
    });
  });

  it('passes every other database error on unchanged', async () => {
    const other = Object.assign(new Error('query failed'), { cause: { code: '42501' } });
    await expect(new WorkItemGateway().close(failingWith(other), 'step-1', 'closed')).rejects.toBe(
      other,
    );
  });
});
