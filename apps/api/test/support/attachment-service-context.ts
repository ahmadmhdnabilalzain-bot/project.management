import { UploadPipeline } from '../../src/modules/attachments/upload-pipeline.js';
import type { ModuleSwitches } from '@pm/contracts';
import { type Mock, vi } from 'vitest';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import type { AttachmentRuntime } from '../../src/modules/attachments/attachment.ports.js';
import {
  AttachmentService,
  type UploadSlotRequest,
} from '../../src/modules/attachments/attachment.service.js';
import { InMemoryObjectStorage, type ObjectStorage } from '../../src/platform/storage/index.js';
import {
  ALL_MODULES_ON,
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  RECORD_TYPE,
  ScriptedScanner,
  StubPolicy,
  testConfig,
  zeroesSha256,
  NO_CANONICAL_COPIES,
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
  readonly logger: { readonly debug: Mock; readonly info: Mock; readonly warn: Mock };
}

export function setup(
  options: {
    env?: Record<string, string>;
    storage?: ObjectStorage;
    runtime?: AttachmentRuntime;
    switches?: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  } = {},
): ServiceContext {
  const repository = new InMemoryAttachmentRepository();
  const memory = new InMemoryObjectStorage();
  const storage = options.storage ?? memory;
  const policy = new StubPolicy();
  const scanner = new ScriptedScanner();
  const runtime = options.runtime ?? new FixedRuntime();
  const config = testConfig(options.env);
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
  const transitions = new AttachmentTransitions(repository, runtime);
  const scans = new AttachmentScanService(
    storage,
    scanner,
    transitions,
    runtime,
    config,
    repository,
    NO_CANONICAL_COPIES,
    logger,
  );
  const service = new AttachmentService(
    repository,
    storage,
    policy,
    runtime,
    config,
    new UploadPipeline(repository, storage, runtime, scans, logger, config),
    logger,
    options.switches ?? ALL_MODULES_ON,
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
  return context.service.completeUpload(
    callerA1,
    attachment.id,
    zeroesSha256(attachment.sizeBytes),
  );
}
