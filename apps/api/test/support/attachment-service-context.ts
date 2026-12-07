import { type Mock, vi } from 'vitest';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import { NoIdempotencyStore } from '../../src/modules/attachments/attachment.ports.js';
import {
  AttachmentService,
  type UploadSlotRequest,
} from '../../src/modules/attachments/attachment.service.js';
import { InMemoryObjectStorage, type ObjectStorage } from '../../src/platform/storage/index.js';
import {
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  RECORD_TYPE,
  ScriptedScanner,
  StubPolicy,
  testConfig,
} from './attachments-fixtures.js';

export const REQUEST: UploadSlotRequest = {
  recordType: RECORD_TYPE,
  recordId: RECORD_ID,
  filename: 'Site plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
};

export interface ServiceContext {
  readonly service: AttachmentService;
  readonly scans: AttachmentScanService;
  readonly transitions: AttachmentTransitions;
  readonly repository: InMemoryAttachmentRepository;
  readonly memory: InMemoryObjectStorage;
  readonly scanner: ScriptedScanner;
  readonly policy: StubPolicy;
  readonly logger: { readonly info: Mock; readonly warn: Mock };
}

export function setup(
  options: { env?: Record<string, string>; storage?: ObjectStorage } = {},
): ServiceContext {
  const repository = new InMemoryAttachmentRepository();
  const memory = new InMemoryObjectStorage();
  const storage = options.storage ?? memory;
  const policy = new StubPolicy();
  const scanner = new ScriptedScanner();
  const runtime = new FixedRuntime();
  const config = testConfig(options.env);
  const logger = { info: vi.fn(), warn: vi.fn() };
  const transitions = new AttachmentTransitions(repository, runtime);
  const scans = new AttachmentScanService(storage, scanner, transitions, runtime, config, logger);
  const service = new AttachmentService(
    repository,
    storage,
    policy,
    runtime,
    config,
    transitions,
    scans,
    new NoIdempotencyStore(),
    logger,
  );
  return { service, scans, transitions, repository, memory, scanner, policy, logger };
}

export async function uploaded(
  context: ServiceContext,
  overrides: Partial<UploadSlotRequest> = {},
) {
  const slot = await context.service.requestUpload(callerA1, { ...REQUEST, ...overrides });
  return slot.attachment;
}

/** Uploads the object the slot names and confirms it, which also runs the (scripted) scan. */
export async function uploadedAndConfirmed(
  context: ServiceContext,
  overrides: Partial<UploadSlotRequest> = {},
) {
  const attachment = await uploaded(context, overrides);
  context.memory.simulateUpload(
    attachment.storageKey,
    attachment.sizeBytes,
    attachment.declaredContentType,
  );
  return context.service.completeUpload(callerA1, attachment.id);
}
