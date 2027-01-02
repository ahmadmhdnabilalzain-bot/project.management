import { MEDIA_LIMITS, PROBLEM_CODES } from '@pm/contracts';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import { callerA1 } from '../../../test/support/attachments-fixtures.js';
import { ObjectStorageError } from '../../platform/storage/index.js';
import { AttachmentStorageUnavailableError } from './attachment.errors.js';
import { fixture, PLACE } from './media/iso-media.fixture.js';
import { heic, jpeg, LATITUDE, png, webp } from './photo/photo.fixture.js';

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function sent(bytes: Uint8Array, contentType = 'video/mp4') {
  const context = setup();
  const attachment = await uploaded(context, {
    filename: 'slab.mp4',
    contentType,
    sizeBytes: bytes.length,
  });
  context.memory.simulateUpload(attachment.storageKey, bytes, contentType);
  const complete = () => context.service.completeUpload(callerA1, attachment.id, hashOf(bytes));
  const row = () => context.repository.rows.get(attachment.id);
  return { context, attachment, complete, row };
}

describe('a video or voice note on upload', () => {
  it('is stored without the place of recording, under the hash of what is stored', async () => {
    const { context, complete } = await sent(fixture({ placeIn: 'movieUserData' }));
    const transition = vi.spyOn(context.repository, 'transition');

    expect((await complete()).status).toBe('clean');

    const [key, ...others] = context.memory.keys();
    expect(others).toEqual([]);
    const stored = context.memory.read(key ?? '') ?? new Uint8Array();
    expect(Buffer.from(stored).toString('latin1')).not.toContain(PLACE);
    expect(transition).toHaveBeenCalledWith(expect.objectContaining({ sha256: hashOf(stored) }));
  });

  it('is scanned after it was cleaned', async () => {
    const { context, complete } = await sent(fixture({ placeIn: 'movieUserData' }));
    const scanned: string[] = [];
    vi.spyOn(context.scanner, 'scan').mockImplementation(({ key }) => {
      scanned.push(Buffer.from(context.memory.read(key) ?? []).toString('latin1'));
      return Promise.resolve({ outcome: 'clean' });
    });

    await complete();

    expect(scanned).toHaveLength(1);
    expect(scanned[0]).not.toContain(PLACE);
  });

  it.each([
    [
      'too long',
      fixture({ seconds: MEDIA_LIMITS.video.maxSeconds + 1 }),
      PROBLEM_CODES.attachmentMediaTooLong,
    ],
    ['not readable', Buffer.alloc(64, 7), PROBLEM_CODES.attachmentMediaUnreadable],
  ])('is refused when it is %s, and nothing of it is kept', async (_why, bytes, code) => {
    const { context, complete, row } = await sent(bytes);

    await expect(complete()).rejects.toMatchObject({ code });

    expect(row()?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it.each(['readBytes', 'put'] as const)(
    'stays pending and can be confirmed again when %s fails',
    async (operation) => {
      const { context, attachment, complete, row } = await sent(
        fixture({ placeIn: 'movieUserData' }),
      );
      vi.spyOn(context.memory, operation).mockRejectedValueOnce(new ObjectStorageError(operation));

      await expect(complete()).rejects.toBeInstanceOf(AttachmentStorageUnavailableError);

      expect(row()?.status).toBe('pending_upload');
      expect(context.memory.keys()).toEqual([attachment.storageKey]);
      expect((await complete()).status).toBe('clean');
    },
  );
});

describe('a recording sent under another type', () => {
  it.each(['application/pdf', 'image/heic', 'text/plain', 'image/jpeg'])(
    'is refused when it is declared as %s, and nothing of it is kept',
    async (contentType) => {
      const { context, complete, row } = await sent(
        fixture({ placeIn: 'movieUserData' }),
        contentType,
      );

      await expect(complete()).rejects.toMatchObject({
        code: PROBLEM_CODES.uploadContentMismatch,
      });

      expect(row()?.status).toBe('rejected');
      expect(context.memory.keys()).toEqual([]);
    },
  );

  it('stays pending when the look at its start fails', async () => {
    const { context, attachment, complete, row } = await sent(Buffer.from('a note'), 'text/plain');
    vi.spyOn(context.memory, 'readStream').mockImplementationOnce(() => {
      throw new ObjectStorageError('readStream');
    });

    await expect(complete()).rejects.toBeInstanceOf(AttachmentStorageUnavailableError);

    expect(row()?.status).toBe('pending_upload');
    expect(context.memory.keys()).toEqual([attachment.storageKey]);
  });
});

describe('a photo on upload', () => {
  it.each([
    ['image/jpeg', jpeg()],
    ['application/pdf', jpeg()],
    ['image/png', png()],
    ['image/webp', webp()],
    ['image/heic', heic()],
  ])('declared as %s is stored without its position', async (contentType, bytes) => {
    const { context, complete } = await sent(bytes, contentType);
    const transition = vi.spyOn(context.repository, 'transition');

    expect((await complete()).status).toBe('clean');

    const [key, ...others] = context.memory.keys();
    expect(others).toEqual([]);
    const stored = context.memory.read(key ?? '') ?? new Uint8Array();
    expect(Buffer.from(stored).toString('latin1')).not.toContain(LATITUDE);
    expect(transition).toHaveBeenCalledWith(expect.objectContaining({ sha256: hashOf(stored) }));
  });

  it('is refused when it cannot be read, and nothing of it is kept', async () => {
    const { context, complete, row } = await sent(jpeg().subarray(0, 40), 'image/jpeg');

    await expect(complete()).rejects.toMatchObject({
      code: PROBLEM_CODES.attachmentPhotoUnreadable,
    });

    expect(row()?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it('that is large waits even when it is declared as another type', async () => {
    const large = jpeg({ trailer: Buffer.alloc(9 * 1024 * 1024, 1) });
    const { context, complete } = await sent(large, 'application/pdf');
    const second = await uploaded(context, {
      filename: 'second.pdf',
      contentType: 'application/pdf',
      sizeBytes: large.length,
    });
    context.memory.simulateUpload(second.storageKey, large, 'application/pdf');

    const outcomes = await Promise.allSettled([
      complete(),
      context.service.completeUpload(callerA1, second.id, hashOf(large)),
    ]);

    expect(outcomes.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    // The one told to wait keeps its upload and leaves no copy behind.
    expect(context.memory.keys()).toHaveLength(2);
  });

  it('that is large waits like a large recording', async () => {
    const large = jpeg({ trailer: Buffer.alloc(9 * 1024 * 1024, 1) });
    const { context, complete } = await sent(large, 'image/jpeg');
    const second = await uploaded(context, {
      filename: 'second.jpg',
      contentType: 'image/jpeg',
      sizeBytes: large.length,
    });
    context.memory.simulateUpload(second.storageKey, large, 'image/jpeg');

    const outcomes = await Promise.allSettled([
      complete(),
      context.service.completeUpload(callerA1, second.id, hashOf(large)),
    ]);

    expect(outcomes.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
});

describe('large recordings', () => {
  const large = fixture({ leftover: 'x'.repeat(9 * 1024 * 1024) });

  it('are confirmed one at a time', async () => {
    const { context, attachment, complete } = await sent(large);
    const second = await uploaded(context, {
      filename: 'second.mp4',
      contentType: 'video/mp4',
      sizeBytes: large.length,
    });
    context.memory.simulateUpload(second.storageKey, large, 'video/mp4');
    const first = complete();
    const other = context.service.completeUpload(callerA1, second.id, hashOf(large));

    const outcomes = await Promise.allSettled([first, other]);

    expect(outcomes.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcomes.find((one) => one.status === 'rejected')).toMatchObject({
      reason: { code: PROBLEM_CODES.serviceUnavailable },
    });
    expect(attachment.id).not.toBe(second.id);
  });
});

describe('the size limit of a recording', () => {
  it.each([
    ['video', 'video/mp4'],
    ['audio', 'audio/mp4'],
  ] as const)('is enforced when the slot is asked for, for %s', async (kind, contentType) => {
    const context = setup();
    const limit = MEDIA_LIMITS[kind].maxBytes;

    await expect(uploaded(context, { contentType, sizeBytes: limit })).resolves.toBeDefined();
    await expect(uploaded(context, { contentType, sizeBytes: limit + 1 })).rejects.toMatchObject({
      code: PROBLEM_CODES.payloadTooLarge,
    });
  });
});
