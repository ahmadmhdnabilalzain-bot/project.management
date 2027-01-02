import { describe, expect, it } from 'vitest';
import { cleanIsoMedia } from './iso-media.js';
import { box, fixture, PLACE, TRACK_SAMPLE } from './iso-media.fixture.js';

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

/** Cleaning works in place, so the caller's fixture is copied to stay comparable. */
const clean = (bytes: Uint8Array, kind: 'video' | 'audio' = 'video') =>
  cleanIsoMedia(Buffer.from(bytes), kind);

async function cleaned(bytes: Uint8Array, kind: 'video' | 'audio' = 'video') {
  const result = await clean(bytes, kind);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result;
}

describe('cleanIsoMedia: the place of recording', () => {
  it.each(['movieUserData', 'trackUserData', 'movieMeta', 'topUuid', 'topMeta'] as const)(
    'removes it from %s without moving a byte',
    async (where) => {
      const input = fixture({ placeIn: where });
      expect(text(input)).toContain(PLACE);

      const result = await cleaned(input);

      expect(result.changed).toBe(true);
      expect(result.bytes).toHaveLength(input.length);
      expect(text(result.bytes)).not.toContain(PLACE);
    },
  );

  it('empties the samples of a track that is neither picture nor sound', async () => {
    const input = fixture({ extraTrack: 'meta' });
    expect(text(input)).toContain(TRACK_SAMPLE);

    const result = await cleaned(input);

    expect(text(result.bytes)).not.toContain(TRACK_SAMPLE);
    expect(text(result.bytes)).toContain('PICTURE!');
  });

  it('empties media data that no picture or sound sample points to', async () => {
    const result = await cleaned(fixture({ leftover: PLACE }));

    expect(text(result.bytes)).not.toContain(PLACE);
    expect(text(result.bytes)).toContain('PICTURE!');
  });

  it('leaves a file that holds nothing else unchanged', async () => {
    const input = fixture({});

    const result = await cleaned(input);

    expect(result.changed).toBe(false);
    expect(result.bytes).toEqual(input);
  });

  it('cleans the bytes it was given and makes no second copy', async () => {
    const input = fixture({ placeIn: 'movieUserData' });

    const result = await cleanIsoMedia(input, 'video');

    expect(result.ok && result.bytes.buffer === input.buffer).toBe(true);
    expect(text(input)).not.toContain(PLACE);
  });

  it('removes it from a second ftyp box', async () => {
    const result = await cleaned(
      Buffer.concat([fixture({}), box('ftyp', Buffer.from(PLACE, 'latin1'))]),
    );

    expect(result.changed).toBe(true);
    expect(text(result.bytes)).not.toContain(PLACE);
    expect(text(result.bytes).match(/ftyp/g)).toHaveLength(1);
  });

  it('blanks the whole box of a track that is neither picture nor sound', async () => {
    const result = await cleaned(fixture({ extraTrack: 'meta' }));

    expect(text(result.bytes).match(/trak/g)).toHaveLength(1);
    expect(text(result.bytes)).not.toContain('meta');
  });

  it('gives the process back while it empties a large file', async () => {
    const input = fixture({ leftover: 'x'.repeat(9 * 1024 * 1024) });
    let turns = 0;
    let running = true;
    const count = () => {
      turns += 1;
      if (running) setImmediate(count);
    };
    setImmediate(count);

    await cleanIsoMedia(input, 'video');
    running = false;

    expect(turns).toBeGreaterThanOrEqual(2);
  });
});

describe('cleanIsoMedia: length', () => {
  it('reports the length in seconds', async () => {
    expect((await cleaned(fixture({ seconds: 42 }))).seconds).toBe(42);
  });

  it.each([
    ['video', 180],
    ['audio', 600],
  ] as const)(
    'takes a %s of exactly the limit and refuses one second more',
    async (kind, limit) => {
      const handler = kind === 'video' ? 'vide' : 'soun';
      expect((await clean(fixture({ handler, seconds: limit }), kind)).ok).toBe(true);
      expect(await clean(fixture({ handler, seconds: limit + 1 }), kind)).toEqual({
        ok: false,
        reason: 'too_long',
      });
    },
  );

  it('counts a track that says it is longer than the movie says', async () => {
    expect(await clean(fixture({ seconds: 10, trackSeconds: 900 }), 'video')).toEqual({
      ok: false,
      reason: 'too_long',
    });
  });
});

describe('cleanIsoMedia: what cannot be checked is refused', () => {
  const refused = { ok: false, reason: 'unreadable' };

  it('but takes as many tracks and chunks as the bounds allow', async () => {
    expect((await clean(fixture({ fileTypePadding: 200 }))).ok).toBe(true);
    expect((await clean(fixture({ copies: 16 }))).ok).toBe(true);
    expect((await clean(fixture({ copies: 2, chunks: 100_000 }))).ok).toBe(true);
  });

  it.each([
    ['bytes that are not this format', Buffer.from('%PDF-1.7 not a video at all')],
    ['an empty file', Buffer.alloc(0)],
    ['a file cut short', fixture({}).subarray(0, 60)],
    ['a byte after the last box', Buffer.concat([fixture({}), Buffer.from([1])])],
    ['a recording in fragments', Buffer.concat([fixture({}), box('moof')])],
    ['a movie with no length', fixture({ seconds: 0 })],
    ['a movie with no picture or sound', fixture({ handler: 'text' })],
    ['two movie headers', Buffer.concat([fixture({}), box('moov')])],
    ['samples outside the media data', fixture({ badOffset: true })],
    // Each of these would let a second, unchecked copy pass beside the checked one.
    ['a track with two media boxes', fixture({ twice: 'mdia' })],
    ['a track with two media information boxes', fixture({ twice: 'minf' })],
    ['a track with two sample tables', fixture({ twice: 'stbl' })],
    // Each of these would cost far more work than the size of the file.
    ['a sample count far beyond the file', fixture({ statedSamples: 0xffffffff })],
    ['a sample table with samples left over', fixture({ statedSamples: 2 })],
    ['a table of more chunks than anything records', fixture({ emptyChunks: 200_001 })],
    ['more tracks than any recording has', fixture({ copies: 17 })],
    ['more chunks in all tracks together', fixture({ copies: 2, chunks: 100_001 })],
    ['a file type box holding something else', fixture({ fileTypePadding: 300 })],
    ['thousands of boxes', fixture({ moreInMovie: Array<Buffer>(5000).fill(box('free')) })],
  ])('%s', async (_name, input) => {
    expect(await clean(input, 'video')).toEqual(refused);
  });

  it('a picture sent as a voice note', async () => {
    expect(await clean(fixture({ handler: 'vide' }), 'audio')).toEqual(refused);
  });
});
