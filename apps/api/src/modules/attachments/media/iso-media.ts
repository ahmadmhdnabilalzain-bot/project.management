/**
 * Checks a video or voice note and removes where it was recorded (P-MEDIA). Only what playback
 * needs is kept: every other box, which is where phones, cameras and drones write positions, names
 * and notes, becomes empty space, and so does all media data that no picture, sound or time code
 * sample points to. Nothing moves, so no offset in the file has to be rewritten.
 *
 * Not covered: a position a camera encodes inside the picture stream itself.
 */
import { MEDIA_LIMITS, type MediaKind } from '@pm/contracts';
import {
  blank,
  boxesIn,
  childOf,
  childrenOf,
  read32,
  read64,
  UnreadableMediaError,
  type Box,
  type Range,
} from './iso-boxes.js';
import { empty } from './iso-empty.js';
import { gapsIn, MAX_CHUNKS, sampleRanges } from './iso-samples.js';

export type CleanedMedia =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly changed: boolean;
      readonly seconds: number;
    }
  | { readonly ok: false; readonly reason: 'unreadable' | 'too_long' };

/** What is kept inside each container; everything else is blanked. */
const KEPT: Readonly<Record<string, ReadonlySet<string>>> = {
  file: new Set(['ftyp', 'moov', 'mdat']),
  moov: new Set(['mvhd', 'trak']),
  trak: new Set(['tkhd', 'tref', 'edts', 'mdia', 'tapt']),
  edts: new Set(['elst']),
  tapt: new Set(['clef', 'prof', 'enof']),
  mdia: new Set(['mdhd', 'hdlr', 'minf', 'elng']),
  minf: new Set(['vmhd', 'smhd', 'gmhd', 'nmhd', 'hmhd', 'sthd', 'hdlr', 'dinf', 'stbl']),
  stbl: new Set(
    'stsd stts ctts stsc stsz stz2 stco co64 stss stsh sdtp sgpd sbgp cslg padb stdp subs'.split(
      ' ',
    ),
  ),
};

const KEPT_TRACKS: ReadonlySet<string> = new Set(['vide', 'soun', 'tmcd']);

/** Picture, a few sound tracks and a time code; the rest of a file's tracks are blanked. */
const MAX_TRACKS = 16;

/** A recording writes its media in one box, or a few. */
const MAX_MEDIA_BOXES = 16;

/** `ftyp` names the format and a few compatible ones; anything longer is holding something else. */
const MAX_FILE_TYPE_BYTES = 256;

interface Reading {
  readonly file: Buffer;
  readonly mediaData: readonly Box[];
  changed: boolean;
  seconds: number;
  readonly handlers: string[];
  /** The bytes of the media data that the kept tracks play. */
  readonly played: Range[];
  /** What is to be zeroed once the file has been read. */
  readonly toEmpty: Range[];
}

function discard(reading: Reading, box: Box): void {
  reading.changed = blank(reading.file, box, reading.toEmpty) || reading.changed;
}

/** Blanks what is not kept and returns what is. */
function keep(reading: Reading, container: string, boxes: readonly Box[]): Box[] {
  return boxes.filter((box) => {
    if (KEPT[container]?.has(box.type) === true) return true;
    discard(reading, box);
    return false;
  });
}

/** `mvhd` and `mdhd`: two times, then the units of one second, then the length in those units. */
function secondsOf(file: Buffer, header: Box): number {
  const wide = header.body < header.end && file[header.body] === 1;
  const timescale = read32(file, header, wide ? 20 : 12);
  const length = wide ? read64(file, header, 24) : read32(file, header, 16);
  const unknown = !wide && length === 0xffffffff;
  if (timescale === 0 || unknown) throw new UnreadableMediaError();
  return length / timescale;
}

function readTrack(reading: Reading, trak: Box): void {
  const { file } = reading;
  const mdia = childOf(file, trak, 'mdia');
  const handler = childOf(file, mdia, 'hdlr');
  read32(file, handler, 8);
  const type = file.toString('latin1', handler.body + 8, handler.body + 12);

  if (!KEPT_TRACKS.has(type)) {
    // Its samples go with the rest of the media data that nothing plays.
    discard(reading, trak);
    return;
  }
  const minf = childOf(file, mdia, 'minf');
  const stbl = childOf(file, minf, 'stbl');
  reading.handlers.push(type);
  if (reading.handlers.length > MAX_TRACKS) throw new UnreadableMediaError();
  for (const range of sampleRanges(file, stbl, reading.mediaData)) reading.played.push(range);
  // All tracks together are held to the bound of one, so the list cannot fill the memory.
  if (reading.played.length > MAX_CHUNKS) throw new UnreadableMediaError();
  reading.seconds = Math.max(reading.seconds, secondsOf(file, childOf(file, mdia, 'mdhd')));
  for (const box of keep(reading, 'trak', childrenOf(file, trak))) {
    if (box.type === 'edts' || box.type === 'tapt') {
      keep(reading, box.type, childrenOf(file, box));
    }
  }
  keep(reading, 'mdia', childrenOf(file, mdia));
  keep(reading, 'minf', childrenOf(file, minf));
  keep(reading, 'stbl', childrenOf(file, stbl));
}

function read(file: Buffer, kind: MediaKind): Reading {
  const top = boxesIn(file, 0, file.length);
  const movies = top.filter((box) => box.type === 'moov');
  const [movie] = movies;
  // A recording in fragments states no length and keeps its samples elsewhere.
  const fragmented = top.some((box) => box.type === 'moof');
  const [fileType] = top;
  if (fileType?.type !== 'ftyp' || fileType.end - fileType.start > MAX_FILE_TYPE_BYTES) {
    throw new UnreadableMediaError();
  }
  if (movie === undefined || movies.length > 1 || fragmented) throw new UnreadableMediaError();
  const mediaData = top.filter((box) => box.type === 'mdat');
  if (mediaData.length > MAX_MEDIA_BOXES) throw new UnreadableMediaError();
  const reading: Reading = {
    file,
    mediaData,
    changed: false,
    seconds: 0,
    handlers: [],
    played: [],
    toEmpty: [],
  };
  // One `ftyp` says what the file is; a second one would be a place to carry anything.
  for (const box of top.filter((one) => one.type === 'ftyp' && one !== fileType)) {
    discard(reading, box);
  }
  keep(
    reading,
    'file',
    top.filter((one) => one.type !== 'ftyp'),
  );
  const inMovie = childrenOf(file, movie);
  if (inMovie.some((box) => box.type === 'mvex')) throw new UnreadableMediaError();
  const kept = keep(reading, 'moov', inMovie);
  const movieSeconds = secondsOf(file, childOf(file, movie, 'mvhd'));
  for (const trak of kept.filter((box) => box.type === 'trak')) readTrack(reading, trak);
  reading.seconds = Math.max(reading.seconds, movieSeconds);
  for (const gap of gapsIn(mediaData, reading.played)) reading.toEmpty.push(gap);

  const pictured = reading.handlers.includes('vide');
  const playable = pictured || reading.handlers.includes('soun');
  if (!playable || (kind === 'audio' && pictured) || reading.seconds <= 0) {
    throw new UnreadableMediaError();
  }
  return reading;
}

/**
 * Cleans the bytes it is given, in place: a second copy of a large recording would double what the
 * process holds. After a refusal the bytes are half done and must be thrown away.
 */
export async function cleanIsoMedia(input: Uint8Array, kind: MediaKind): Promise<CleanedMedia> {
  const file = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let reading: Reading;
  try {
    reading = read(file, kind);
  } catch (error) {
    if (error instanceof UnreadableMediaError) return { ok: false, reason: 'unreadable' };
    throw error;
  }
  const { seconds } = reading;
  if (seconds > MEDIA_LIMITS[kind].maxSeconds) return { ok: false, reason: 'too_long' };
  const emptied = await empty(file, reading.toEmpty);
  return { ok: true, bytes: file, changed: reading.changed || emptied, seconds };
}
