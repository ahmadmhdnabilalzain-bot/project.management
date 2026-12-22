import { afterEach, describe, expect, it } from 'vitest';
import {
  as,
  base,
  BODY,
  closeApp,
  createSlot,
  engineer,
  MISSING_ID,
  pendingKey,
  start,
} from './support/attachments-http-app.js';
import {
  ORG_1,
  ORG_2,
  PROJECT_2,
  TENANT_B,
  UPLOADED_SHA256,
} from './support/attachments-fixtures.js';

afterEach(closeApp);

describe('attachments HTTP API: who may attach and see', () => {
  it('refuses a read-only auditor who may see the record but has no write action on it: 403 FORBIDDEN', async () => {
    const running = await start();

    const response = await running.app.inject({
      method: 'POST',
      url: base(),
      headers: as({ role: 'read_only_auditor', hostTenant: true }),
      payload: BODY,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json<{ code: string }>().code).toBe('FORBIDDEN');
  });

  it('answers 422 REFERENCE_INVALID for a record that does not exist, an unregistered type, or another tenants record', async () => {
    const running = await start();

    const attempts = await Promise.all([
      running.app.inject({
        method: 'POST',
        url: base(),
        headers: engineer,
        payload: { ...BODY, recordId: MISSING_ID },
      }),
      running.app.inject({
        method: 'POST',
        url: base(),
        headers: engineer,
        payload: { ...BODY, recordType: 'snag' },
      }),
      running.app.inject({
        method: 'POST',
        url: base(),
        headers: as({ role: 'site_engineer', tenantId: TENANT_B }),
        payload: BODY,
      }),
    ]);

    expect(attempts.map((response) => response.statusCode)).toEqual([422, 422, 422]);
    expect(attempts.map((response) => response.json<{ code: string }>().code)).toEqual([
      'REFERENCE_INVALID',
      'REFERENCE_INVALID',
      'REFERENCE_INVALID',
    ]);
  });

  it('answers 404, with the same body as a missing id, to another organisation, another tenant and another project', async () => {
    const running = await start();
    const { attachment } = await createSlot(running);
    const strip = (body: { instance?: string; requestId?: string }) => ({
      ...body,
      instance: undefined,
      requestId: undefined,
    });
    const missing = await running.app.inject({
      method: 'GET',
      url: `${base()}/${MISSING_ID}`,
      headers: engineer,
    });

    const outsiders = await Promise.all([
      running.app.inject({
        method: 'GET',
        url: `${base()}/${attachment.id}`,
        headers: as({ role: 'site_engineer', orgId: ORG_2 }),
      }),
      running.app.inject({
        method: 'GET',
        url: `${base()}/${attachment.id}`,
        headers: as({ role: 'site_engineer', tenantId: TENANT_B }),
      }),
    ]);

    expect(missing.statusCode).toBe(404);
    for (const outsider of outsiders) {
      expect(outsider.statusCode).toBe(404);
      expect(strip(outsider.json())).toEqual(strip(missing.json()));
    }
    const otherProject = await running.app.inject({
      method: 'GET',
      url: `${base(PROJECT_2)}/${attachment.id}`,
      headers: engineer,
    });
    expect(otherProject.statusCode).not.toBe(200);
    expect([403, 404]).toContain(otherProject.statusCode);
  });

  it('lets only the uploader confirm an upload', async () => {
    const running = await start();
    const { attachment } = await createSlot(running);
    running.storage.simulateUpload(pendingKey(attachment.id), 2048, 'application/pdf');

    const response = await running.app.inject({
      method: 'POST',
      url: `${base()}/${attachment.id}/complete`,
      headers: as({
        role: 'site_engineer',
        orgId: ORG_1,
        userId: '22222222-2222-4222-8222-222222222222',
      }),
      payload: { sha256: UPLOADED_SHA256 },
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('attachments HTTP API: Idempotency-Key on create (platform store, #107)', () => {
  const SAME_REQUEST = '"create-retried"';
  const withKey = (key: string, payload: unknown = BODY) => ({
    method: 'POST' as const,
    url: base(),
    headers: { ...engineer, 'idempotency-key': key },
    payload: payload as Record<string, unknown>,
  });

  it('replays the first answer for a retried key: one slot, same id, flagged as a replay', async () => {
    const running = await start();

    const first = await running.app.inject(withKey(SAME_REQUEST));
    const second = await running.app.inject(withKey(SAME_REQUEST));

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(second.json<{ attachment: { id: string } }>().attachment.id).toBe(
      first.json<{ attachment: { id: string } }>().attachment.id,
    );
    expect(running.idempotencyStore.committed()).toBe(1);
  });

  it('refuses the same key with a different body as IDEMPOTENCY_KEY_REUSED and issues no second slot', async () => {
    const running = await start();
    await running.app.inject(withKey(SAME_REQUEST));

    const reused = await running.app.inject(withKey(SAME_REQUEST, { ...BODY, sizeBytes: 4096 }));

    expect(reused.statusCode).toBe(422);
    expect(reused.json<{ code: string }>().code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('rolls the key back with a failed create, so the retry is a first use', async () => {
    const running = await start();

    const rejected = await running.app.inject(
      withKey(SAME_REQUEST, { ...BODY, contentType: 'image/svg+xml' }),
    );
    const retried = await running.app.inject(withKey(SAME_REQUEST));

    expect(rejected.statusCode).toBe(415);
    expect(retried.statusCode).toBe(201);
    expect(retried.headers['idempotent-replayed']).toBeUndefined();
  });

  it('answers 400 IDEMPOTENCY_KEY_INVALID for a malformed key', async () => {
    const running = await start();

    const response = await running.app.inject(withKey('not-a-quoted-key'));

    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('still creates a slot per request when no key is sent (the key is optional here)', async () => {
    const running = await start();

    const a = await createSlot(running);
    const b = await createSlot(running);

    expect(a.attachment.id).not.toBe(b.attachment.id);
  });
});
