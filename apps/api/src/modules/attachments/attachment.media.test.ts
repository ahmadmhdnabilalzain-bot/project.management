import { MEDIA_LIMITS, PROBLEM_CODES } from '@pm/contracts';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import { callerA1 } from '../../../test/support/attachments-fixtures.js';
import { ObjectStorageError } from '../../platform/storage/index.js';
import { AttachmentStorageUnavailableError } from './attachment.errors.js';
import { fixture, PLACE } from './media/iso-media.fixture.js';
import { audioPacket, opusHead, opusTags, page, voiceNote } from './media/ogg-opus.fixture.js';

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function sent(bytes: Uint8Array, contentType = 'video/mp4') {
  const context = setup();
  const attachment = await uploaded(context, {
    filename: 'slab.mp4',
    contentType,
    sizeBytes: bytes.length,
  });
  // The client sends the type the slot was signed for.
  context.memory.simulateUpload(attachment.storageKey, bytes, attachment.declaredContentType);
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

describe('a voice note in Ogg Opus on upload', () => {
  it('is stored without what its comments say, under the hash of what is stored', async () => {
    const { context, complete } = await sent(voiceNote(), 'audio/ogg');
    const transition = vi.spyOn(context.repository, 'transition');

    expect((await complete()).status).toBe('clean');

    const [key] = context.memory.keys();
    const stored = context.memory.read(key ?? '') ?? new Uint8Array();
    expect(Buffer.from(stored).toString('latin1')).not.toContain(PLACE);
    expect(transition).toHaveBeenCalledWith(expect.objectContaining({ sha256: hashOf(stored) }));
  });

  it('is refused when it is declared as another type', async () => {
    const { context, complete, row } = await sent(voiceNote(), 'text/plain');

    await expect(complete()).rejects.toMatchObject({ code: PROBLEM_CODES.uploadContentMismatch });

    expect(row()?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it('is refused when an MP4 is sent as Ogg', async () => {
    const { complete, row } = await sent(fixture({ placeIn: 'movieUserData' }), 'audio/ogg');

    await expect(complete()).rejects.toMatchObject({
      code: PROBLEM_CODES.attachmentMediaUnreadable,
    });

    expect(row()?.status).toBe('rejected');
  });
});

/** The first packet of a Theora video stream, and as much of its comments as the cleaner reads. */
const THEORA_HEAD = Buffer.concat([Buffer.from([0x80]), Buffer.from('theora'), Buffer.alloc(35)]);
const theoraPage = (sequence: number, flags: number, serial = 7) =>
  page({ packets: [THEORA_HEAD], sequence, flags, serial });

describe('a voice note a browser calls an Ogg video or application', () => {
  it.each(['video/ogg', 'application/ogg', 'Video/OGG; codecs=opus'])(
    'is taken as audio/ogg when declared %s and holding one Opus stream',
    async (contentType) => {
      const { context, attachment, complete, row } = await sent(voiceNote(), contentType);

      expect(attachment.declaredContentType).toBe('audio/ogg');
      expect((await complete()).status).toBe('clean');

      expect(row()?.declaredContentType).toBe('audio/ogg');
      const [key] = context.memory.keys();
      const stored = context.memory.read(key ?? '') ?? new Uint8Array();
      expect(Buffer.from(stored).toString('latin1')).not.toContain(PLACE);
    },
  );

  it.each([
    ['a Theora video', Buffer.concat([theoraPage(0, 2), theoraPage(1, 4)])],
    [
      'a video with an Opus sound track',
      Buffer.concat([
        theoraPage(0, 2, 8),
        page({ packets: [opusHead()], sequence: 0, flags: 2 }),
        page({ packets: [opusTags()], sequence: 1 }),
        page({ packets: [audioPacket()], sequence: 2, flags: 4 }),
      ]),
    ],
  ])('still refuses %s, and keeps nothing of it', async (_what, bytes) => {
    const { context, complete, row } = await sent(bytes, 'video/ogg');

    await expect(complete()).rejects.toMatchObject({
      code: PROBLEM_CODES.attachmentMediaUnreadable,
    });

    expect(row()?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it('is held to the size limit of a voice note', async () => {
    const context = setup();
    const sizeBytes = MEDIA_LIMITS.audio.maxBytes + 1;

    await expect(uploaded(context, { contentType: 'video/ogg', sizeBytes })).rejects.toMatchObject({
      code: PROBLEM_CODES.payloadTooLarge,
    });
  });
});

describe('a recording sent under another type', () => {
  it.each(['application/pdf', 'image/heic', 'text/plain'])(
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
    ['audio', 'audio/ogg'],
  ] as const)('is enforced when the slot is asked for, for %s', async (kind, contentType) => {
    const context = setup();
    const limit = MEDIA_LIMITS[kind].maxBytes;

    await expect(uploaded(context, { contentType, sizeBytes: limit })).resolves.toBeDefined();
    await expect(uploaded(context, { contentType, sizeBytes: limit + 1 })).rejects.toMatchObject({
      code: PROBLEM_CODES.payloadTooLarge,
    });
  });
});
