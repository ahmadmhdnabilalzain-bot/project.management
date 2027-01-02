import { describe, expect, it } from 'vitest';
import { box, fixture } from './iso-media.fixture.js';
import { looksLikeRecording } from './iso-sniff.js';
import { voiceNote } from './ogg-opus.fixture.js';

const looks = (bytes: Buffer) => looksLikeRecording(bytes, bytes.length);

describe('looksLikeRecording', () => {
  it.each([
    ['a phone video', fixture({})],
    ['a QuickTime file that begins with its movie', box('moov', Buffer.alloc(8))],
    ['a file that begins with empty space', box('wide', Buffer.alloc(8))],
  ])('sees %s', (_name, bytes) => {
    expect(looks(bytes)).toBe(true);
  });

  it.each([
    ['a phone photo of the same container', box('ftyp', Buffer.from('heic0000', 'latin1'))],
    ['a text that spells a box name', Buffer.from('is  free of charge', 'latin1')],
    ['a PDF', Buffer.from('%PDF-1.7 and more', 'latin1')],
    ['a file of a few bytes', Buffer.from('ftyp')],
  ])('leaves %s alone', (_name, bytes) => {
    expect(looks(bytes)).toBe(false);
  });
});

describe('an Ogg file', () => {
  it('is a recording, whatever it is called', () => {
    expect(looksLikeRecording(voiceNote(), 4096)).toBe(true);
  });
});
