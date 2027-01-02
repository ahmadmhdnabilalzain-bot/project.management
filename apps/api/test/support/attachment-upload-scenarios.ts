import { UploadPipeline } from '../../src/modules/attachments/upload-pipeline.js';
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AttachmentUploadContentMismatchError,
  AttachmentUploadIncompleteError,
} from '../../src/modules/attachments/attachment.errors.js';
import type { AttachmentCaller } from '../../src/modules/attachments/attachment.model.js';
import { SystemAttachmentRuntime } from '../../src/modules/attachments/attachment.runtime.js';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import { AttachmentService } from '../../src/modules/attachments/attachment.service.js';
import type { ObjectStorage, PresignedRequest } from '../../src/platform/storage/index.js';
import {
  ALL_MODULES_ON,
  callerA1,
  callerFor,
  InMemoryAttachmentRepository,
  principalFor,
  RECORD_ID,
  ScriptedScanner,
  StubPolicy,
  TENANT_B,
  testConfig,
  USER_2,
  NO_CANONICAL_COPIES,
} from './attachments-fixtures.js';

/** A storage provider as the scenarios see it: the port, plus what a client and an operator do. */
export interface UploadBackend {
  readonly storage: ObjectStorage;
  /** The client's PUT to the presigned URL, optionally with headers the server never asked for. */
  put(
    upload: PresignedRequest,
    body: Uint8Array,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Promise<number>;
  /** The header value that names another object as the provider-side source of a PUT. */
  sourceOf(key: string): string;
  keys(prefix: string): Promise<string[]>;
  read(key: string): Promise<Uint8Array | undefined>;
}

const SIZE = 64;
export const sha256 = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex');

function context(backend: UploadBackend) {
  const repository = new InMemoryAttachmentRepository();
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
  const service = new AttachmentService(
    repository,
    backend.storage,
    new StubPolicy(),
    new SystemAttachmentRuntime(),
    testConfig({ DEPLOYMENT_PROFILE: 'local' }),
    new UploadPipeline(
      repository,
      backend.storage,
      new SystemAttachmentRuntime(),
      new AttachmentScanService(
        backend.storage,
        new ScriptedScanner(),
        new AttachmentTransitions(repository, new SystemAttachmentRuntime()),
        new SystemAttachmentRuntime(),
        testConfig({ DEPLOYMENT_PROFILE: 'local' }),
        repository,
        NO_CANONICAL_COPIES,
        logger,
      ),
      logger,
      testConfig({ DEPLOYMENT_PROFILE: 'local' }),
    ),
    logger,
    ALL_MODULES_ON,
  );
  const slot = async (caller: AttachmentCaller = callerA1) => {
    const issued = await service.requestUpload(caller, {
      recordType: 'site_query',
      recordId: RECORD_ID,
      filename: 'Site plan.pdf',
      contentType: 'application/pdf',
      sizeBytes: SIZE,
    });
    return { ...issued, pendingKey: issued.attachment.storageKey };
  };
  const row = (id: string) => repository.rows.get(id);
  const tenantKeys = (caller: AttachmentCaller = callerA1) => backend.keys(`t/${caller.tenantId}/`);
  return { service, repository, logger, slot, row, tenantKeys };
}

/** As if the attempt holding the attachment had outlived its lease. */
function expireLease(run: ReturnType<typeof context>, id: string): void {
  const row = run.repository.rows.get(id);
  if (row !== undefined) {
    run.repository.rows.set(id, { ...row, completionLeaseUntil: new Date(0) });
  }
}

/** Each scenario uses its own tenant prefix listing, so backends may be shared between tests. */
export function uploadScenarios(backend: () => UploadBackend): void {
  const other = callerFor(principalFor('site_engineer', { tenantId: TENANT_B, userId: USER_2 }));

  async function removeAll(): Promise<void> {
    for (const key of await backend().keys('t/')) {
      await backend().storage.delete(key);
    }
  }

  describe('an upload is bound to the bytes its uploader sent', () => {
    it.each([
      ['its own tenant', callerA1],
      ['another tenant', other],
    ])('rejects an upload the provider filled from an object of %s', async (_label, owner) => {
      await removeAll();
      const provider = backend();
      const run = context(provider);
      const victim = await run.slot(owner);
      const secret = randomBytes(SIZE);
      expect(await provider.put(victim.upload, secret)).toBe(200);
      const stored = await run.service.completeUpload(owner, victim.attachment.id, sha256(secret));
      const attacker = await run.slot();
      const own = randomBytes(SIZE);
      await provider.put(attacker.upload, own, {
        'x-amz-copy-source': provider.sourceOf(stored.storageKey),
      });

      const attempt = run.service.completeUpload(callerA1, attacker.attachment.id, sha256(own));

      // A provider that honours the header leaves the other object's bytes behind; one that
      // ignores or refuses it must not be able to make this scenario pass vacuously.
      await expect(attempt).rejects.toBeInstanceOf(AttachmentUploadContentMismatchError);
      expect(run.row(attacker.attachment.id)?.status).toBe('rejected');
      expect((await provider.keys('t/')).filter((key) => key.includes('/stored/'))).toEqual([
        stored.storageKey,
      ]);
    });

    it('refuses a hash that does not match the uploaded bytes, and keeps no copy', async () => {
      await removeAll();
      const run = context(backend());
      const { attachment, upload } = await run.slot();
      await backend().put(upload, randomBytes(SIZE));

      await expect(
        run.service.completeUpload(callerA1, attachment.id, sha256(randomBytes(SIZE))),
      ).rejects.toBeInstanceOf(AttachmentUploadContentMismatchError);

      expect(run.row(attachment.id)?.status).toBe('rejected');
      expect(await run.tenantKeys()).toEqual([]);
    });

    it('refuses an upload stored with a content encoding', async () => {
      await removeAll();
      const run = context(backend());
      const { attachment, upload } = await run.slot();
      const body = randomBytes(SIZE);
      expect(await backend().put(upload, body, { 'content-encoding': 'gzip' })).toBe(200);

      await expect(
        run.service.completeUpload(callerA1, attachment.id, sha256(body)),
      ).rejects.toBeInstanceOf(AttachmentUploadContentMismatchError);

      expect(run.row(attachment.id)?.status).toBe('rejected');
      expect(await run.tenantKeys()).toEqual([]);
    });
  });

  describe('completing is race-free', () => {
    async function uploadedSlot() {
      await removeAll();
      const run = context(backend());
      const slot = await run.slot();
      const body = randomBytes(SIZE);
      await backend().put(slot.upload, body);
      return { run, ...slot, body };
    }

    it('lets one of two overlapping completes through and tells the other to retry', async () => {
      const { run, attachment, body } = await uploadedSlot();
      const complete = () => run.service.completeUpload(callerA1, attachment.id, sha256(body));

      const [first, second] = await Promise.allSettled([complete(), complete()]);
      const retried = await complete();

      expect(first).toEqual({ status: 'fulfilled', value: retried });
      expect(second).toMatchObject({ status: 'rejected', reason: { status: 429 } });
      expect(retried.status).toBe('clean');
      expect(await run.tenantKeys()).toEqual([retried.storageKey]);
    });

    it('returns the winner when the other attempt finished before this one could copy', async () => {
      const { run, attachment, body } = await uploadedSlot();
      const realCopy = backend().storage.copy.bind(backend().storage);
      let winner: Awaited<ReturnType<AttachmentService['completeUpload']>> | undefined;
      const copy = vi.spyOn(backend().storage, 'copy').mockImplementationOnce(async (input) => {
        expireLease(run, attachment.id);
        winner = await run.service.completeUpload(callerA1, attachment.id, sha256(body));
        return realCopy(input);
      });

      const loser = await run.service.completeUpload(callerA1, attachment.id, sha256(body));
      copy.mockRestore();

      expect(loser).toEqual(winner);
      expect(await run.tenantKeys()).toEqual([winner?.storageKey]);
    });

    it('can be retried after the status change failed, leaving no extra object', async () => {
      const { run, attachment, pendingKey, body } = await uploadedSlot();
      vi.spyOn(run.repository, 'transition').mockRejectedValueOnce(new Error('connection lost'));

      await expect(
        run.service.completeUpload(callerA1, attachment.id, sha256(body)),
      ).rejects.toThrow('connection lost');
      expect(await run.tenantKeys()).toEqual([]);
      expect(await backend().keys('pending/')).toContain(pendingKey);
      const retried = await run.service.completeUpload(callerA1, attachment.id, sha256(body));

      expect(retried.status).toBe('clean');
      expect(await run.tenantKeys()).toEqual([retried.storageKey]);
    });

    it('asks for the upload when there is none, and stays pending', async () => {
      await removeAll();
      const run = context(backend());
      const { attachment } = await run.slot();

      await expect(
        run.service.completeUpload(callerA1, attachment.id, sha256(new Uint8Array(SIZE))),
      ).rejects.toBeInstanceOf(AttachmentUploadIncompleteError);
      expect(run.row(attachment.id)?.status).toBe('pending_upload');
    });

    it('does not let a slow second attempt replace the object already checked', async () => {
      const { run, attachment, upload, body } = await uploadedSlot();
      const realHead = backend().storage.head.bind(backend().storage);
      let winner: Awaited<ReturnType<AttachmentService['completeUpload']>> | undefined;
      // The second attempt has read the pending row, then stalls until the first has finished and
      // the still-valid URL has been used again.
      const head = vi.spyOn(backend().storage, 'head').mockImplementationOnce(async (key) => {
        expireLease(run, attachment.id);
        winner = await run.service.completeUpload(callerA1, attachment.id, sha256(body));
        await backend().put(upload, randomBytes(SIZE));
        return realHead(key);
      });

      const slow = await run.service.completeUpload(callerA1, attachment.id, sha256(body));
      head.mockRestore();

      expect(slow).toEqual(winner);
      expect(sha256((await backend().read(slow.storageKey)) ?? new Uint8Array())).toBe(
        sha256(body),
      );
      // The late upload stays on the pending key, which is never served; the slow attempt's own
      // copy is gone.
      expect((await run.tenantKeys()).filter((key) => key.includes('/stored/'))).toEqual([
        slow.storageKey,
      ]);
    });

    it('never changes the served bytes when the URL is used again after completion', async () => {
      const { run, attachment, upload, body } = await uploadedSlot();
      const done = await run.service.completeUpload(callerA1, attachment.id, sha256(body));

      expect(await backend().put(upload, randomBytes(SIZE))).toBe(200);
      await run.service.completeUpload(callerA1, attachment.id, sha256(body));

      expect(sha256((await backend().read(done.storageKey)) ?? new Uint8Array())).toBe(
        sha256(body),
      );
    });

    it('never changes the served bytes when the URL is used again while completing', async () => {
      const { run, attachment, upload, body } = await uploadedSlot();
      const realCopy = backend().storage.copy.bind(backend().storage);
      const copy = vi.spyOn(backend().storage, 'copy').mockImplementationOnce(async (input) => {
        await realCopy(input);
        await backend().put(upload, randomBytes(SIZE));
      });

      const done = await run.service.completeUpload(callerA1, attachment.id, sha256(body));
      copy.mockRestore();

      expect(sha256((await backend().read(done.storageKey)) ?? new Uint8Array())).toBe(
        sha256(body),
      );
      expect(await run.tenantKeys()).toEqual([done.storageKey]);
    });
  });
}
