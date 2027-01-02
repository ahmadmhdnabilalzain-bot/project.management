import { MEDIA_LIMITS } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { audioPacket, opusHead, opusTags, page, PLACE, voiceNote } from './ogg-opus.fixture.js';
import { cleanOggOpus } from './ogg-opus.js';
import { pageChecksum } from './ogg-pages.js';

const clean = (bytes: Buffer) => cleanOggOpus(Buffer.from(bytes));

const head = page({ packets: [opusHead()], sequence: 0, flags: 2 });
const tags = page({ packets: [opusTags()], sequence: 1 });
const sound = (packets = [audioPacket()], sequence = 2) => page({ packets, sequence, flags: 4 });
const file = (...pages: Buffer[]) => Buffer.concat(pages);

/** Every page states the checksum of what it now holds. */
function checksumsHold(bytes: Buffer): boolean {
  let at = 0;
  while (at < bytes.length) {
    const segments = bytes.readUInt8(at + 26);
    let end = at + 27 + segments;
    for (let index = 0; index < segments; index += 1) end += bytes.readUInt8(at + 27 + index);
    const one = Buffer.from(bytes.subarray(at, end));
    const stated = one.readUInt32LE(22);
    one.writeUInt32LE(0, 22);
    if (pageChecksum(one) !== stated) return false;
    at = end;
  }
  return true;
}

describe('a voice note in Ogg Opus', () => {
  it('loses what its comments say, and stays a file of the same length', async () => {
    const note = voiceNote();

    const cleaned = await clean(note);

    expect(cleaned).toMatchObject({ ok: true, changed: true, seconds: 2 });
    const bytes = Buffer.from(cleaned.ok ? cleaned.bytes : []);
    expect(bytes).toHaveLength(note.length);
    expect(bytes.toString('latin1')).not.toContain(PLACE);
    expect(bytes.toString('latin1')).not.toContain('phone');
    expect(checksumsHold(bytes)).toBe(true);
  });

  it('loses comments that run over several pages', async () => {
    const long = opusTags([`LOCATION=${PLACE}`, 'X'.repeat(600), `NOTE=${PLACE}`]);
    const note = file(
      head,
      page({ packets: [long.subarray(0, 510)], sequence: 1, open: true }),
      page({ packets: [long.subarray(510)], sequence: 2, flags: 1 }),
      sound([audioPacket()], 3),
    );

    const cleaned = await clean(note);

    const bytes = Buffer.from(cleaned.ok ? cleaned.bytes : []);
    expect(cleaned.ok).toBe(true);
    expect(bytes.toString('latin1')).not.toContain(PLACE);
    expect(bytes.toString('latin1')).not.toContain('XXXX');
    expect(checksumsHold(bytes)).toBe(true);
  });

  it('is left as it is when its comments are already empty', async () => {
    const empty = Buffer.concat([Buffer.from('OpusTags'), Buffer.alloc(8)]);

    expect(await clean(voiceNote({ tags: empty }))).toMatchObject({ ok: true, changed: false });
  });

  it.each([
    ['one frame of 20 ms', audioPacket(0xf8), 0.02],
    ['two frames of 20 ms', audioPacket(0xf9), 0.04],
    ['a count of six frames of 20 ms', audioPacket(0xfb, 6), 0.12],
    ['one frame of 60 ms', audioPacket(0x18), 0.06],
    ['one frame of 2.5 ms', audioPacket(0x80), 0.0025],
  ])('measures %s from the sound itself', async (_what, packet, seconds) => {
    expect(await clean(file(head, tags, sound([packet])))).toMatchObject({ seconds });
  });

  it('does not count the run-in of the encoder', async () => {
    const runIn = page({ packets: [opusHead(1, 0, 480)], sequence: 0, flags: 2 });

    expect(await clean(file(runIn, tags, sound()))).toMatchObject({ seconds: 0.01 });
  });

  it('is too long by the sound it holds, whatever the pages state', async () => {
    const long = voiceNote({ seconds: MEDIA_LIMITS.audio.maxSeconds + 1 });

    expect(await clean(long)).toEqual({ ok: false, reason: 'too_long' });
  });

  const brokenChecksum = voiceNote();
  brokenChecksum.writeUInt8(
    brokenChecksum.readUInt8(brokenChecksum.length - 1) ^ 1,
    brokenChecksum.length - 1,
  );

  const anotherVersion = Buffer.from(head);
  anotherVersion.writeUInt8(1, 4);
  anotherVersion.writeUInt32LE(pageChecksum(anotherVersion), 22);

  it.each([
    ['a file that is not Ogg', Buffer.alloc(200, 7)],
    ['nothing', Buffer.alloc(0)],
    ['bytes after the last page', file(voiceNote(), Buffer.from(PLACE))],
    ['a page cut short', voiceNote().subarray(0, -3)],
    ['a page with a wrong checksum', brokenChecksum],
    [
      'another kind of stream',
      file(page({ packets: [Buffer.from('\u0001vorbis')], sequence: 0, flags: 2 }), tags, sound()),
    ],
    [
      'more than two channels',
      file(page({ packets: [opusHead(6)], sequence: 0, flags: 2 }), tags, sound()),
    ],
    [
      'a channel map',
      file(page({ packets: [opusHead(1, 1)], sequence: 0, flags: 2 }), tags, sound()),
    ],
    [
      'a head with something behind it',
      file(
        page({ packets: [Buffer.concat([opusHead(), Buffer.from(PLACE)])], sequence: 0, flags: 2 }),
        tags,
        sound(),
      ),
    ],
    [
      'a second stream beside the first',
      file(head, tags, page({ packets: [audioPacket()], sequence: 2, serial: 8 })),
    ],
    ['a second stream after the first', file(voiceNote(), head, tags, sound())],
    ['a page that is missing', file(head, tags, sound([audioPacket()], 5))],
    ['no comments', file(head, sound([audioPacket()], 1))],
    [
      'sound on the page of the comments',
      file(head, page({ packets: [opusTags(), audioPacket()], sequence: 1, flags: 4 })),
    ],
    ['no sound', file(head, tags)],
    ['a page of another version', file(anotherVersion, tags, sound())],
    [
      'a first page that does not say so',
      file(page({ packets: [opusHead()], sequence: 0 }), tags, sound()),
    ],
    [
      'a head after an empty first page',
      file(
        page({ packets: [], sequence: 0, flags: 2 }),
        page({ packets: [opusHead()], sequence: 1 }),
        page({ packets: [opusTags()], sequence: 2 }),
        sound([audioPacket()], 3),
      ),
    ],
    [
      'a page that continues nothing',
      file(head, tags, page({ packets: [audioPacket()], sequence: 2, flags: 5 })),
    ],
    ['an empty packet of sound', file(head, tags, sound([Buffer.alloc(0), audioPacket()]))],
    ['a count of no frames', file(head, tags, sound([audioPacket(0xfb, 0)]))],
    ['more than 120 ms in one packet', file(head, tags, sound([audioPacket(0x1b, 3)]))],
    [
      'a packet that never ends',
      file(head, tags, sound(), page({ packets: [Buffer.alloc(255, 1)], sequence: 3, open: true })),
    ],
  ])('is refused for %s', async (_why, bytes) => {
    expect(await clean(bytes)).toEqual({ ok: false, reason: 'unreadable' });
  });
});
