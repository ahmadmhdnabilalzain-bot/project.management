import { UploadPipeline } from './upload-pipeline.js';
import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  ALL_MODULES_ON,
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  ScriptedScanner,
  StubPolicy,
  testConfig,
  NO_CANONICAL_COPIES,
} from '../../../test/support/attachments-fixtures.js';
import { createLoggerOptions } from '../../platform/logging/logger-options.js';
import { S3ObjectStorage } from '../../platform/storage/index.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import { AttachmentService } from './attachment.service.js';

/**
 * A presigned URL is a bearer credential (threat model T-18). This drives the real service
 * through the real logger configuration, with real presigned URLs, and checks the log output.
 */
describe('attachment logging', () => {
  it('never writes a presigned URL or its signature to the log', async () => {
    const config = testConfig({ DEPLOYMENT_PROFILE: 'local' });
    if (config.objectStorage === null) {
      throw new Error('test config must define storage');
    }
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const logger = pino({ ...createLoggerOptions(config), level: 'trace' }, sink);
    const repository = new InMemoryAttachmentRepository();
    const storage = new S3ObjectStorage({
      ...config.objectStorage,
      endpoint: 'https://objects.example.test',
    });
    const runtime = new FixedRuntime();
    const transitions = new AttachmentTransitions(repository, runtime);
    const service = new AttachmentService(
      repository,
      storage,
      new StubPolicy(),
      runtime,
      config,
      new UploadPipeline(
        repository,
        storage,
        runtime,
        new AttachmentScanService(
          storage,
          new ScriptedScanner(),
          transitions,
          runtime,
          config,
          repository,
          NO_CANONICAL_COPIES,
          logger,
        ),
        logger,
        config,
      ),
      logger,
      ALL_MODULES_ON,
    );

    const { attachment, upload } = await service.requestUpload(callerA1, {
      recordType: 'rfi',
      recordId: RECORD_ID,
      filename: 'Site plan.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    });
    repository.rows.set(attachment.id, { ...attachment, status: 'clean' });
    const { download } = await service.requestDownload(callerA1, attachment.id);

    const output = lines.join('');
    expect(output).toContain('Attachment upload slot issued');
    expect(output).toContain('Attachment download link issued');
    for (const request of [upload, download]) {
      const url = new URL(request.url);
      const signature = url.searchParams.get('X-Amz-Signature') ?? '';
      expect(signature).toMatch(/^[0-9a-f]{64}$/);
      expect(output).not.toContain(signature);
      expect(output).not.toContain(request.url);
      expect(output).not.toContain('objects.example.test');
      expect(output).not.toContain(url.searchParams.get('X-Amz-Credential') ?? 'unreachable');
    }
  });
});
