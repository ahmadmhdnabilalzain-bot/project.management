import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import { callerA1, zeroesSha256 } from '../../../test/support/attachments-fixtures.js';
import { LARGE_FILE_BYTES } from './attachment.completion-admission.js';
import {
  AttachmentCompletionBusyError,
  AttachmentCompletionCapacityError,
} from './attachment.errors.js';
import type { ScanVerdict } from './scan/virus-scanner.js';

/** A scanner that holds every scan open until `finish` is called. */
function holdScans(context: ReturnType<typeof setup>) {
  const waiting: ((verdict: ScanVerdict) => void)[] = [];
  const scan = vi
    .spyOn(context.scanner, 'scan')
    .mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
  const finish = (): void => {
    waiting.splice(0).forEach((resolve) => {
      resolve({ outcome: 'clean' });
    });
  };
  return { scan, finish };
}

async function ready(context: ReturnType<typeof setup>, sizeBytes: number) {
  const attachment = await uploaded(context, { sizeBytes });
  context.memory.simulateUpload(attachment.storageKey, sizeBytes, 'application/pdf');
  const complete = () =>
    context.service.completeUpload(callerA1, attachment.id, zeroesSha256(sizeBytes));
  return { complete };
}

describe('admission of scans', () => {
  it('runs one scan of a file at a time: a repeated confirm is told to wait', async () => {
    const context = setup();
    const { scan, finish } = holdScans(context);
    const { complete } = await ready(context, 2048);
    const first = complete();
    await vi.waitFor(() => {
      expect(scan).toHaveBeenCalledTimes(1);
    });

    const second = complete();
    second.catch(() => undefined);

    await expect(second).rejects.toBeInstanceOf(AttachmentCompletionBusyError);
    expect(scan).toHaveBeenCalledTimes(1);
    finish();
    await expect(first).resolves.toMatchObject({ status: 'clean' });
  });

  it('counts a large file against the process limit while it is scanned', async () => {
    const context = setup({ env: { ATTACHMENT_MAX_CONCURRENT_COMPLETIONS: '1' } });
    const { scan, finish } = holdScans(context);
    const large = LARGE_FILE_BYTES + 1;
    const one = await ready(context, large);
    const other = await ready(context, large);
    const first = one.complete();
    await vi.waitFor(() => {
      expect(scan).toHaveBeenCalledTimes(1);
    });

    const second = other.complete();
    second.catch(() => undefined);

    await expect(second).rejects.toBeInstanceOf(AttachmentCompletionCapacityError);
    finish();
    await first;
  });
});
