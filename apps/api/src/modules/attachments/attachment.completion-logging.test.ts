import { UploadPipeline } from './upload-pipeline.js';
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import {
  ALL_MODULES_ON,
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  ScriptedScanner,
  StubPolicy,
  testConfig,
  UPLOADED_SHA256,
  NO_CANONICAL_COPIES,
} from '../../../test/support/attachments-fixtures.js';
import { InMemoryObjectStorage, ObjectStorageError } from '../../platform/storage/index.js';
import { createLoggerOptions } from '../../platform/logging/logger-options.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import { AttachmentService } from './attachment.service.js';

const objectRef = (key: string): string =>
  createHash('sha256').update(key).digest('hex').slice(0, 12);

/** A key is half of what reaches a file, so warnings name objects without spelling it out. */
describe('warnings about stored objects', () => {
  async function run() {
    const config = testConfig();
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const storage = new InMemoryObjectStorage();
    const repository = new InMemoryAttachmentRepository();
    const service = new AttachmentService(
      repository,
      storage,
      new StubPolicy(),
      new FixedRuntime(),
      config,
      new UploadPipeline(
        repository,
        storage,
        new FixedRuntime(),
        new AttachmentScanService(
          storage,
          new ScriptedScanner(),
          new AttachmentTransitions(repository, new FixedRuntime()),
          new FixedRuntime(),
          config,
          repository,
          NO_CANONICAL_COPIES,
          pino({ ...createLoggerOptions(config), level: 'trace' }, sink),
        ),
        pino({ ...createLoggerOptions(config), level: 'trace' }, sink),
        config,
      ),
      pino({ ...createLoggerOptions(config), level: 'trace' }, sink),
      ALL_MODULES_ON,
    );
    const { attachment } = await service.requestUpload(callerA1, {
      recordType: 'rfi',
      recordId: RECORD_ID,
      filename: 'Site plan.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    });
    storage.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    const complete = () => service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
    return { storage, repository, attachment, complete, output: () => lines.join('') };
  }

  /** Providers and drivers echo the object they failed on, in the message and in fields. */
  const echoing = (name: string, key: string): Error =>
    Object.assign(new Error(`${name} for ${key}`), { name, Key: key, Resource: `/bucket/${key}` });

  it('does not write the key of an object it could not delete', async () => {
    const { storage, attachment, complete, output } = await run();
    const key = attachment.storageKey;
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(
      new ObjectStorageError('delete', { cause: echoing('AccessDenied', key) }),
    );

    await complete();

    expect(output()).not.toContain(key);
    expect(output()).toContain(attachment.id);
    expect(output()).toContain(`"objectRef":"${objectRef(key)}"`);
    expect(output()).toContain('"errorName":"AccessDenied"');
  });

  it('does not write the key of a copy it kept because the outcome is unknown', async () => {
    const { storage, repository, complete, output } = await run();
    let storedKey = '';
    vi.spyOn(repository, 'transition').mockImplementation((change) => {
      storedKey = change.storageKey ?? storedKey;
      return Promise.reject(echoing('ConnectionError', storedKey));
    });

    await expect(complete()).rejects.toThrow('ConnectionError');

    expect(storage.keys()).toContain(storedKey);
    expect(output()).toContain(`"objectRef":"${objectRef(storedKey)}"`);
    expect(output()).not.toContain(storedKey);
    expect(output()).not.toContain(UPLOADED_SHA256);
  });
});
