import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { AuditWriter } from '../audit/audit-writer.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { RecordGrantError } from './record-grant.errors.js';
import { GRANT_AUDIT_ACTIONS, RecordGrantService } from './record-grant.service.js';

const RECORD = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const ORG = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';

function setup(result: Promise<{ rows: { changed: boolean }[] }>) {
  const order: string[] = [];
  const execute = vi.fn().mockImplementation(() => {
    order.push('execute');
    return result;
  });
  const record = vi.fn().mockImplementation(() => {
    order.push('audit');
    return Promise.resolve({ seq: 1, hash: 'h' });
  });
  const service = new RecordGrantService(createStub<AuditWriter>({ record }));
  const tx = createStub<TenantTransaction>({ execute });
  return { service, tx, execute, record, order };
}

describe('RecordGrantService.grant', () => {
  it('calls the database function, then audits the same call', async () => {
    const { service, tx, record, order } = setup(Promise.resolve({ rows: [{ changed: true }] }));

    const result = await service.grant(
      tx,
      { userId: USER },
      { recordType: 'submittal', recordId: RECORD, orgId: ORG, grantRole: 'reviewer' },
    );

    expect(order).toEqual(['execute', 'audit']);
    expect(result).toEqual({
      recordType: 'submittal',
      recordId: RECORD,
      orgId: ORG,
      grantRole: 'reviewer',
      changed: true,
    });
    expect(record).toHaveBeenCalledWith(tx, {
      actorType: 'user',
      actorId: USER,
      action: GRANT_AUDIT_ACTIONS.grant,
      recordType: 'submittal',
      recordId: RECORD,
      after: { orgId: ORG, grantRole: 'reviewer', changed: true },
    });
  });

  it('audits a call that changed nothing too, with changed false', async () => {
    const { service, tx, record } = setup(Promise.resolve({ rows: [{ changed: false }] }));

    const result = await service.grant(
      tx,
      { userId: USER },
      { recordType: 'submittal', recordId: RECORD, orgId: ORG, grantRole: 'copy' },
    );

    expect(result.changed).toBe(false);
    expect(record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ after: { orgId: ORG, grantRole: 'copy', changed: false } }),
    );
  });

  it.each([
    ['a record type that is not snake_case', { recordType: 'Not-A-Type' }],
    ['a record id that is not a uuid', { recordId: 'not-a-uuid' }],
    ['an organisation id that is not a uuid', { orgId: '42' }],
    ['a grant role outside the vocabulary', { grantRole: 'owner' }],
  ])('refuses %s before touching the database', async (_label, override) => {
    const { service, tx, execute, record } = setup(Promise.resolve({ rows: [] }));

    const attempt = service.grant(tx, { userId: USER }, {
      recordType: 'submittal',
      recordId: RECORD,
      orgId: ORG,
      grantRole: 'copy',
      ...override,
    } as never);

    await expect(attempt).rejects.toMatchObject({ reason: 'INVALID_ARGUMENT', status: 500 });
    expect(execute).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('turns a refusal of the database function into a domain error and writes no audit event', async () => {
    const refusal = Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('pg'), { code: 'GR005' }),
    });
    const { service, tx, record } = setup(Promise.reject(refusal));

    const attempt = service.grant(
      tx,
      { userId: USER },
      { recordType: 'submittal', recordId: RECORD, orgId: ORG, grantRole: 'copy' },
    );

    await expect(attempt).rejects.toBeInstanceOf(RecordGrantError);
    await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(record).not.toHaveBeenCalled();
  });

  it('lets an error that is not a grant refusal propagate unchanged', async () => {
    const outage = new Error('connection lost');
    const { service, tx } = setup(Promise.reject(outage));

    await expect(
      service.grant(
        tx,
        { userId: USER },
        { recordType: 'submittal', recordId: RECORD, orgId: ORG, grantRole: 'copy' },
      ),
    ).rejects.toBe(outage);
  });

  it('propagates a failing audit write, so the caller rolls the grant back', async () => {
    const { service, tx, record } = setup(Promise.resolve({ rows: [{ changed: true }] }));
    record.mockRejectedValueOnce(new Error('audit down'));

    await expect(
      service.grant(
        tx,
        { userId: USER },
        { recordType: 'submittal', recordId: RECORD, orgId: ORG, grantRole: 'copy' },
      ),
    ).rejects.toThrow('audit down');
  });
});

describe('RecordGrantService.revoke', () => {
  it('calls the database function, then audits the removal', async () => {
    const { service, tx, record, order } = setup(Promise.resolve({ rows: [{ changed: true }] }));

    const result = await service.revoke(
      tx,
      { userId: USER },
      { recordType: 'submittal', recordId: RECORD, orgId: ORG },
    );

    expect(order).toEqual(['execute', 'audit']);
    expect(result).toEqual({
      recordType: 'submittal',
      recordId: RECORD,
      orgId: ORG,
      grantRole: null,
      changed: true,
    });
    expect(record).toHaveBeenCalledWith(tx, {
      actorType: 'user',
      actorId: USER,
      action: GRANT_AUDIT_ACTIONS.revoke,
      recordType: 'submittal',
      recordId: RECORD,
      before: { orgId: ORG },
      after: { changed: true },
    });
  });

  it('maps the last-originator refusal to its own problem code', async () => {
    const refusal = Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('pg'), { code: 'GR008' }),
    });
    const { service, tx, record } = setup(Promise.reject(refusal));

    const attempt = service.revoke(
      tx,
      { userId: USER },
      { recordType: 'submittal', recordId: RECORD, orgId: ORG },
    );

    await expect(attempt).rejects.toMatchObject({ code: 'LAST_ORIGINATOR', status: 422 });
    expect(record).not.toHaveBeenCalled();
  });
});
