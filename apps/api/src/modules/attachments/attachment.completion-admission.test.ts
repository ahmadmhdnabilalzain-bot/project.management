import { describe, expect, it, vi } from 'vitest';
import {
  REQUEST,
  setup,
  uploaded,
  type ServiceContext,
} from '../../../test/support/attachment-service-context.js';
import {
  callerA1,
  FixedRuntime,
  zeroesSha256,
} from '../../../test/support/attachments-fixtures.js';
import type { AttachmentRecord } from './attachment.model.js';

const SMALL = REQUEST.sizeBytes;
const LARGE = 9 * 1_048_576;
const AN_HOUR_MS = 3_600_000;

/** A clock the test can move, to let a completion lease run out. */
class MovableRuntime extends FixedRuntime {
  offsetMs = 0;

  override now(): Date {
    return new Date(super.now().getTime() + this.offsetMs);
  }
}

/** Holds the next hash computation until the test lets it go. */
function holdNextDigest(context: ServiceContext) {
  const real = context.memory.digest.bind(context.memory);
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started: () => void = () => undefined;
  const hashing = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.spyOn(context.memory, 'digest').mockImplementationOnce(async (input) => {
    started();
    await released;
    return real(input);
  });
  return { hashing, release };
}

async function uploadedFile(context: ServiceContext, sizeBytes = SMALL) {
  const attachment = await uploaded(context, { sizeBytes });
  context.memory.simulateUpload(attachment.storageKey, sizeBytes, 'application/pdf');
  return attachment;
}

const complete = (context: ServiceContext, attachment: AttachmentRecord) =>
  context.service.completeUpload(callerA1, attachment.id, zeroesSha256(attachment.sizeBytes));

describe('one completion of an attachment at a time', () => {
  it('refuses a second one with 429 and a time to retry, without copying anything', async () => {
    const context = setup();
    const attachment = await uploadedFile(context);
    const held = holdNextDigest(context);
    const first = complete(context, attachment);
    await held.hashing;
    const copy = vi.spyOn(context.memory, 'copy');

    const second = await complete(context, attachment).catch((error: unknown) => error);
    held.release();

    expect(second).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 10 });
    expect(copy).not.toHaveBeenCalled();
    expect((await first).status).toBe('quarantined');
    expect((await complete(context, attachment)).status).toBe('quarantined');
  });

  it('frees the attachment at once when a completion fails', async () => {
    const context = setup();
    const attachment = await uploadedFile(context);
    vi.spyOn(context.memory, 'digest').mockRejectedValueOnce(new Error('broken'));
    await expect(complete(context, attachment)).rejects.toThrow('broken');

    expect((await complete(context, attachment)).status).toBe('quarantined');
  });

  it('takes over from a process that died holding the lease, once it has run out', async () => {
    const runtime = new MovableRuntime();
    const context = setup({ runtime });
    const attachment = await uploadedFile(context);
    vi.spyOn(context.repository, 'releaseCompletion').mockResolvedValueOnce();
    vi.spyOn(context.memory, 'digest').mockRejectedValueOnce(new Error('process died'));
    await expect(complete(context, attachment)).rejects.toThrow('process died');
    await expect(complete(context, attachment)).rejects.toMatchObject({ status: 429 });

    runtime.offsetMs = AN_HOUR_MS;

    expect((await complete(context, attachment)).status).toBe('quarantined');
  });

  it('does not let an attempt that outlived its lease record its copy', async () => {
    const runtime = new MovableRuntime();
    const context = setup({ runtime });
    const attachment = await uploadedFile(context);
    const held = holdNextDigest(context);
    const slow = complete(context, attachment).catch((error: unknown) => error);
    await held.hashing;

    runtime.offsetMs = AN_HOUR_MS;
    held.release();

    expect(await slow).toMatchObject({ code: 'ATTACHMENT_STATE_CHANGED' });
    expect(context.memory.keys()).toEqual([attachment.storageKey]);
    expect(context.repository.rows.get(attachment.id)?.status).toBe('pending_upload');
  });

  it('keeps the outcome when the lease cannot be released, and says so in the log', async () => {
    const context = setup();
    const attachment = await uploadedFile(context);
    vi.spyOn(context.repository, 'releaseCompletion').mockRejectedValueOnce(new Error('db gone'));

    expect((await complete(context, attachment)).status).toBe('quarantined');
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentId: attachment.id }),
      'Could not release a completion lease; it will run out by itself',
    );
  });
});

describe('the cap on large files being hashed in one process', () => {
  const capOfOne = () => setup({ env: { ATTACHMENT_MAX_CONCURRENT_COMPLETIONS: '1' } });

  it('refuses one more large file with 503 and a time to retry, leaving it untouched', async () => {
    const context = capOfOne();
    const busy = await uploadedFile(context, LARGE);
    const waiting = await uploadedFile(context, LARGE);
    const held = holdNextDigest(context);
    const first = complete(context, busy);
    await held.hashing;

    const refused = await complete(context, waiting).catch((error: unknown) => error);
    held.release();

    expect(refused).toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      retryAfterSeconds: 10,
    });
    expect(context.repository.rows.get(waiting.id)).toMatchObject({ rowVersion: 1 });
    await first;
    expect((await complete(context, waiting)).status).toBe('quarantined');
  });

  it('does not count small files', async () => {
    const context = capOfOne();
    const large = await uploadedFile(context, LARGE);
    const small = await uploadedFile(context);
    const held = holdNextDigest(context);
    const first = complete(context, large);
    await held.hashing;

    expect((await complete(context, small)).status).toBe('quarantined');

    held.release();
    await first;
  });

  it('gives the place back when a large completion fails', async () => {
    const context = capOfOne();
    const failing = await uploadedFile(context, LARGE);
    const next = await uploadedFile(context, LARGE);
    vi.spyOn(context.memory, 'digest').mockRejectedValueOnce(new Error('broken'));
    await expect(complete(context, failing)).rejects.toThrow('broken');

    expect((await complete(context, next)).status).toBe('quarantined');
  });
});
