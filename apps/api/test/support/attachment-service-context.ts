import { type Mock, vi } from 'vitest';
import type { UploadSlotRequest } from '../../src/modules/attachments/attachment.service.js';
import { AttachmentService } from '../../src/modules/attachments/attachment.service.js';
import type { AttachmentRuntime } from '../../src/modules/attachments/attachment.ports.js';
import { InMemoryObjectStorage, type ObjectStorage } from '../../src/platform/storage/index.js';
import {
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  StubPolicy,
  testConfig,
} from './attachments-fixtures.js';

export const REQUEST: UploadSlotRequest = {
  recordType: 'rfi',
  recordId: RECORD_ID,
  filename: 'Site plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
};

export interface ServiceContext {
  readonly service: AttachmentService;
  readonly repository: InMemoryAttachmentRepository;
  readonly memory: InMemoryObjectStorage;
  readonly policy: StubPolicy;
  readonly logger: { readonly info: Mock; readonly warn: Mock };
}

export function setup(
  options: {
    env?: Record<string, string>;
    storage?: ObjectStorage;
    runtime?: AttachmentRuntime;
  } = {},
): ServiceContext {
  const repository = new InMemoryAttachmentRepository();
  const memory = new InMemoryObjectStorage();
  const policy = new StubPolicy();
  const logger = { info: vi.fn(), warn: vi.fn() };
  const service = new AttachmentService(
    repository,
    options.storage ?? memory,
    policy,
    options.runtime ?? new FixedRuntime(),
    testConfig(options.env),
    logger,
  );
  return { service, repository, memory, policy, logger };
}

export async function uploaded(
  context: ServiceContext,
  overrides: Partial<UploadSlotRequest> = {},
) {
  const slot = await context.service.requestUpload(callerA1, { ...REQUEST, ...overrides });
  return slot.attachment;
}
