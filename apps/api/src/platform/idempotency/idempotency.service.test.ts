import { PROBLEM_CODES } from '@pm/contracts';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { FakeIdempotencyStore, fakeDatabaseOver } from '../../../test/support/fake-idempotency.js';
import {
  IdempotencyInProgressError,
  IdempotencyKeyReusedError,
  IdempotentResponseNotStorableError,
} from './idempotency.errors.js';
import { DEFAULT_IDEMPOTENCY_OPTIONS } from './idempotency.options.js';
import { IdempotencyService, type IdempotentRequest } from './idempotency.service.js';
import type { StoredResponse } from './idempotency.store.js';

const FINGERPRINT_A = 'a'.repeat(64);
const FINGERPRINT_B = 'b'.repeat(64);
const REQUEST: IdempotentRequest = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  key: 'k'.repeat(12),
  fingerprint: FINGERPRINT_A,
};
const CREATED: StoredResponse = {
  status: 201,
  headers: { Location: '/api/v1/things/1', ETag: '"1"', 'X-Internal': 'drop-me' },
  body: { id: '1', rowVersion: 1 },
};

let store: FakeIdempotencyStore;
let logger: { info: Mock; warn: Mock };
let service: IdempotencyService;

beforeEach(() => {
  store = new FakeIdempotencyStore();
  logger = { info: vi.fn(), warn: vi.fn() };
  service = new IdempotencyService(
    fakeDatabaseOver(store),
    logger,
    store,
    DEFAULT_IDEMPOTENCY_OPTIONS,
  );
});

describe('IdempotencyService.execute', () => {
  const scope = { tenantId: REQUEST.tenantId, projectId: '33333333-3333-4333-8333-333333333333' };

  it('runs in the request scope when the caller gives one, so party-scoped rows are reachable', async () => {
    const database = fakeDatabaseOver(store);
    const withScope = vi.spyOn(database, 'withScope');
    const withTenant = vi.spyOn(database, 'withTenant');
    const scoped = new IdempotencyService(database, logger, store, DEFAULT_IDEMPOTENCY_OPTIONS);

    await scoped.execute({ ...REQUEST, scope }, () => Promise.resolve(CREATED));

    expect(withScope).toHaveBeenCalledWith(scope, expect.any(Function));
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('refuses a scope for another project than the request names', async () => {
    const work = vi.fn(() => Promise.resolve(CREATED));

    await expect(
      service.execute({ ...REQUEST, projectId: REQUEST.tenantId, scope }, work),
    ).rejects.toThrow('project');
    expect(work).not.toHaveBeenCalled();
  });

  it('refuses a scope for another tenant than the key belongs to', async () => {
    const work = vi.fn(() => Promise.resolve(CREATED));

    await expect(
      service.execute({ ...REQUEST, scope: { ...scope, tenantId: scope.projectId } }, work),
    ).rejects.toThrow('tenant');
    expect(work).not.toHaveBeenCalled();
  });

  it('opens a withScope transaction (tenant and project) when the request names a project, else withTenant', async () => {
    const database = fakeDatabaseOver(store);
    const withTenant = vi.spyOn(database, 'withTenant');
    const withScope = vi.spyOn(database, 'withScope');
    const scoped = new IdempotencyService(database, logger, store, DEFAULT_IDEMPOTENCY_OPTIONS);
    const projectId = '33333333-3333-4333-8333-333333333333';

    await scoped.execute({ ...REQUEST, projectId }, () => Promise.resolve(CREATED));
    await scoped.execute({ ...REQUEST, key: 'other-key-1' }, () => Promise.resolve(CREATED));

    expect(withScope).toHaveBeenCalledOnce();
    expect(withScope).toHaveBeenCalledWith(
      { tenantId: REQUEST.tenantId, projectId },
      expect.any(Function),
    );
    expect(withTenant).toHaveBeenCalledOnce();
  });

  it('never answers for another company with a key its first company used', async () => {
    const work = vi.fn(() => Promise.resolve(CREATED));
    await service.execute({ ...REQUEST, scope: { ...scope, partyOrgId: 'org-a' } }, work);

    await expect(
      service.execute({ ...REQUEST, scope: { ...scope, partyOrgId: 'org-b' } }, work),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(work).toHaveBeenCalledOnce();
  });

  it('runs the work once for a first use and stores the 2xx response with allow-listed headers only', async () => {
    const work = vi.fn(() => Promise.resolve(CREATED));

    const result = await service.execute(REQUEST, work);

    expect(work).toHaveBeenCalledOnce();
    expect(result.replayed).toBe(false);
    expect(result.response.headers).toEqual({ location: '/api/v1/things/1', etag: '"1"' });
    expect(store.committed()).toBe(1);
  });

  it('replays the stored response without running the work or any state check', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    const second = vi.fn(() => Promise.resolve(CREATED));

    const result = await service.execute(REQUEST, second);

    expect(second).not.toHaveBeenCalled();
    expect(result).toMatchObject({ replayed: true, response: { status: 201, body: CREATED.body } });
    expect(result.response.headers).toMatchObject({ location: '/api/v1/things/1' });
  });

  it('asks the authorisation before reading the key, so a refusal hides the stored answer', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    store.calls.length = 0;
    const refuse = () => Promise.reject(new Error('no longer allowed'));

    await expect(service.execute(REQUEST, () => Promise.resolve(CREATED), refuse)).rejects.toThrow(
      'no longer allowed',
    );
    expect(store.calls).toEqual([]);
  });

  it('claims the key before the work and records the response after it', async () => {
    await service.execute(REQUEST, () => {
      store.calls.push('work');
      return Promise.resolve(CREATED);
    });

    expect(store.calls.filter((step) => ['claim', 'work', 'record'].includes(step))).toEqual([
      'claim',
      'work',
      'record',
    ]);
  });

  it('answers 422 IDEMPOTENCY_KEY_REUSED for the same key with a different fingerprint, and runs nothing', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    const work = vi.fn(() => Promise.resolve(CREATED));

    const attempt = service.execute({ ...REQUEST, fingerprint: FINGERPRINT_B }, work);

    await expect(attempt).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    await expect(attempt).rejects.toMatchObject({
      code: PROBLEM_CODES.idempotencyKeyReused,
      status: 422,
    });
    expect(work).not.toHaveBeenCalled();
  });

  it('keeps keys of different users and tenants apart', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    const otherUser = vi.fn(() => Promise.resolve(CREATED));
    const otherTenant = vi.fn(() => Promise.resolve(CREATED));

    await service.execute(
      { ...REQUEST, userId: '33333333-3333-4333-8333-333333333333' },
      otherUser,
    );
    await service.execute(
      { ...REQUEST, tenantId: '44444444-4444-4444-8444-444444444444' },
      otherTenant,
    );

    expect(otherUser).toHaveBeenCalledOnce();
    expect(otherTenant).toHaveBeenCalledOnce();
    expect(store.committed()).toBe(3);
  });

  it('leaves no key behind when the work fails, so the retry is a first use', async () => {
    const failure = new Error('rule violated');

    await expect(service.execute(REQUEST, () => Promise.reject(failure))).rejects.toBe(failure);
    expect(store.committed()).toBe(0);
    expect(store.rows.size).toBe(0);

    const retry = vi.fn(() => Promise.resolve(CREATED));
    await service.execute(REQUEST, retry);
    expect(retry).toHaveBeenCalledOnce();
  });

  it.each([200, 201, 202, 204, 299])('stores a %i response', async (status) => {
    await service.execute(REQUEST, () => Promise.resolve({ ...CREATED, status }));
    expect(store.committed()).toBe(1);
  });

  it.each([100, 301, 400, 404, 409, 422, 500])(
    'refuses to store a %i response and rolls the work back',
    async (status) => {
      await expect(
        service.execute(REQUEST, () => Promise.resolve({ ...CREATED, status })),
      ).rejects.toBeInstanceOf(IdempotentResponseNotStorableError);
      expect(store.rows.size).toBe(0);
    },
  );

  it('refuses a response body above the limit and rolls back', async () => {
    const big: StoredResponse = {
      status: 200,
      headers: {},
      body: { blob: 'x'.repeat(DEFAULT_IDEMPOTENCY_OPTIONS.maxBodyBytes) },
    };

    await expect(service.execute(REQUEST, () => Promise.resolve(big))).rejects.toThrow(
      /limit is 65536/,
    );
    expect(store.rows.size).toBe(0);
  });

  it('stores a response without a body', async () => {
    await service.execute(REQUEST, () => Promise.resolve({ status: 204, headers: {}, body: null }));
    const replay = await service.execute(REQUEST, () => Promise.reject(new Error('must not run')));
    expect(replay).toMatchObject({ replayed: true, response: { status: 204, body: null } });
  });

  it('answers 409 IDEMPOTENCY_IN_PROGRESS with Retry-After when the lock wait times out in the claim', async () => {
    store.failNextClaimWithLockTimeout = true;

    const attempt = service.execute(REQUEST, () => Promise.resolve(CREATED));

    await expect(attempt).rejects.toBeInstanceOf(IdempotencyInProgressError);
    await expect(attempt).rejects.toMatchObject({
      code: PROBLEM_CODES.idempotencyInProgress,
      status: 409,
      retryAfterSeconds: DEFAULT_IDEMPOTENCY_OPTIONS.retryAfterSeconds,
    });
  });

  it('does not turn a lock timeout inside the work into IDEMPOTENCY_IN_PROGRESS', async () => {
    const businessLockFailure = Object.assign(new Error('lock timeout in business code'), {
      code: '55P03',
    });

    await expect(service.execute(REQUEST, () => Promise.reject(businessLockFailure))).rejects.toBe(
      businessLockFailure,
    );
  });

  it('bounds only the claim with the lock timeout and restores the previous setting before the work', async () => {
    store.lockTimeout = '45s';
    let duringWork = '';

    await service.execute(REQUEST, () => {
      duringWork = store.lockTimeout;
      return Promise.resolve(CREATED);
    });

    expect(store.calls).toContain('setLockTimeout:2000ms');
    expect(duringWork).toBe('45s');
  });

  it('restores the lock timeout before replaying and before refusing a reused key', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    store.lockTimeout = '0';
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    expect(store.lockTimeout).toBe('0');

    await expect(
      service.execute({ ...REQUEST, fingerprint: FINGERPRINT_B }, () => Promise.resolve(CREATED)),
    ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    expect(store.lockTimeout).toBe('0');
  });

  it('claims again once when the owner row vanished between the lost claim and the read', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    store.hideRowsFromFindOnce = true;
    const work = vi.fn(() => Promise.resolve(CREATED));

    const result = await service.execute(REQUEST, work);

    expect(result.replayed).toBe(false);
    expect(work).toHaveBeenCalledOnce();
  });

  it('never logs the whole key or fingerprint', async () => {
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    await service.execute(REQUEST, () => Promise.resolve(CREATED));
    await expect(
      service.execute({ ...REQUEST, fingerprint: FINGERPRINT_B }, () => Promise.resolve(CREATED)),
    ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    store.failNextClaimWithLockTimeout = true;
    await expect(
      service.execute({ ...REQUEST, key: 'z'.repeat(12) }, () => Promise.resolve(CREATED)),
    ).rejects.toBeInstanceOf(IdempotencyInProgressError);

    const logged = JSON.stringify([...logger.info.mock.calls, ...logger.warn.mock.calls]);
    expect(logged).not.toContain(REQUEST.key);
    expect(logged).not.toContain('z'.repeat(12));
    expect(logged).not.toContain(FINGERPRINT_A);
    expect(logged).not.toContain(FINGERPRINT_B);
    expect(logged).toContain(REQUEST.tenantId);
  });
});

describe('IdempotencyService.execute transaction scope', () => {
  it('scopes the transaction to the project when the request names one', async () => {
    const database = fakeDatabaseOver(store);
    const scoped = new IdempotencyService(database, logger, store);
    const request = { tenantId: 't', userId: 'u', key: 'key-scope-01', fingerprint: 'f' };
    const work = () => Promise.resolve(CREATED);

    await scoped.execute(request, work);
    await scoped.execute({ ...request, key: 'key-scope-02', projectId: 'p' }, work);

    expect(database.scopes).toEqual([{ tenantId: 't', projectId: 'p' }]);
  });
});
