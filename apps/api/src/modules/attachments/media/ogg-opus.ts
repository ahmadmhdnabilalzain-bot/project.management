/**
 * Checks a voice note in Ogg Opus (RFC 7845) and removes what its comment header says, which is
 * where a recorder writes the place, the device and notes. The header is emptied where it lies, so
 * no byte moves and the sound is not encoded again. The length is counted from the sound packets,
 * not from what the file states about itself.
 *
 * Only one Opus stream of one or two channels is taken. Not covered: something hidden inside a
 * sound packet.
 */
import { MEDIA_LIMITS } from '@pm/contracts';
import { setImmediate } from 'node:timers/promises';
import { UnreadableMediaError } from './iso-boxes.js';
import type { CleanedMedia } from './iso-media.js';
import { type OggPage, pageAt, seal } from './ogg-pages.js';

const SAMPLES_PER_SECOND = 48_000;
/** 120 ms, the most one packet may hold. */
const MAX_PACKET_SAMPLES = 5_760;
const HEAD_BYTES = 19;
const PRE_SKIP_AT = 10;
/** The name, an empty vendor and a count of no comments. */
const SHORTEST_TAGS = 16;
/** Other requests are answered between this many pages. */
const PAGES_PER_TURN = 64;

/** The samples of one frame, by the configuration of the packet's first byte (RFC 6716 §3.1). */
function frameSamples(config: number): number {
  if (config >= 16) return 120 << (config & 3);
  if (config >= 12) return 480 << (config & 1);
  return [480, 960, 1_920, 2_880][config & 3] ?? 0;
}

/** `start` is the first two bytes of a sound packet. */
function packetSamples(start: readonly number[]): number {
  const [toc, second] = start;
  if (toc === undefined) throw new UnreadableMediaError();
  const code = toc & 3;
  const counted = (second ?? 0) & 0x3f;
  const frames = code === 0 ? 1 : code === 3 ? counted : 2;
  const samples = frames * frameSamples(toc >> 3);
  if (samples === 0 || samples > MAX_PACKET_SAMPLES) throw new UnreadableMediaError();
  return samples;
}

function checkHead(head: Buffer): void {
  const channels = head.length === HEAD_BYTES ? head.readUInt8(9) : 0;
  const known =
    head.toString('latin1', 0, 8) === 'OpusHead' &&
    head.length === HEAD_BYTES &&
    head.readUInt8(8) < 16 &&
    head.readUInt8(18) === 0;
  if (!known || channels < 1 || channels > 2) throw new UnreadableMediaError();
}

/** Empties the comment header where it lies; true when that changed anything. */
function emptyTags(spans: readonly Buffer[], pages: readonly OggPage[]): boolean {
  const before = Buffer.concat(spans);
  if (before.length < SHORTEST_TAGS || before.toString('latin1', 0, 8) !== 'OpusTags') {
    throw new UnreadableMediaError();
  }
  const after = Buffer.alloc(before.length);
  after.write('OpusTags', 0, 'latin1');
  if (after.equals(before)) return false;
  let at = 0;
  for (const span of spans) {
    after.copy(span, 0, at, at + span.length);
    at += span.length;
  }
  pages.forEach(seal);
  return true;
}

interface Reading {
  /** Which packet is being read: 0 the head, 1 the comments, then sound. */
  packet: number;
  /** The first bytes of the sound packet being read. */
  start: number[];
  readonly head: Buffer[];
  readonly tags: Buffer[];
  readonly tagPages: OggPage[];
  samples: number;
  open: boolean;
}

function readPage(reading: Reading, page: OggPage): void {
  if (page.continued !== reading.open) throw new UnreadableMediaError();
  const startedAt = reading.packet;
  for (const [index, piece] of page.pieces.entries()) {
    if (reading.packet === 0) reading.head.push(piece.bytes);
    else if (reading.packet === 1) {
      reading.tags.push(piece.bytes);
      if (reading.tagPages.at(-1) !== page) reading.tagPages.push(page);
    } else {
      for (const byte of piece.bytes.subarray(0, 2 - reading.start.length)) {
        reading.start.push(byte);
      }
    }
    reading.open = !piece.ends;
    if (!piece.ends) continue;
    // The head and the comments each end their page (RFC 7845 §3).
    if (reading.packet < 2 && index !== page.pieces.length - 1) throw new UnreadableMediaError();
    if (reading.packet >= 2) reading.samples += packetSamples(reading.start);
    reading.start = [];
    reading.packet += 1;
  }
  if (startedAt === 0 && reading.packet !== 1) throw new UnreadableMediaError();
}

async function read(file: Buffer): Promise<Reading> {
  const reading: Reading = {
    packet: 0,
    start: [],
    head: [],
    tags: [],
    tagPages: [],
    samples: 0,
    open: false,
  };
  let serial: number | undefined;
  let count = 0;
  for (let at = 0; at < file.length; count += 1) {
    const page = pageAt(file, at);
    serial ??= page.serial;
    // A second stream, beside or after the first, would have comments of its own.
    if (page.serial !== serial || page.sequence !== count || page.first !== (count === 0)) {
      throw new UnreadableMediaError();
    }
    readPage(reading, page);
    at += page.bytes.length;
    if (count % PAGES_PER_TURN === PAGES_PER_TURN - 1) await setImmediate();
  }
  if (reading.open || reading.samples === 0) throw new UnreadableMediaError();
  checkHead(Buffer.concat(reading.head));
  return reading;
}

/** Cleans the bytes it is given, in place. After a refusal they must be thrown away. */
export async function cleanOggOpus(input: Uint8Array): Promise<CleanedMedia> {
  const file = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  try {
    const reading = await read(file);
    // The first samples are the encoder's run-in and are not played (RFC 7845 §4.2).
    const played = reading.samples - Buffer.concat(reading.head).readUInt16LE(PRE_SKIP_AT);
    if (played <= 0) throw new UnreadableMediaError();
    const seconds = played / SAMPLES_PER_SECOND;
    if (seconds > MEDIA_LIMITS.audio.maxSeconds) return { ok: false, reason: 'too_long' };
    const changed = emptyTags(reading.tags, reading.tagPages);
    return { ok: true, bytes: file, changed, seconds };
  } catch (error) {
    if (error instanceof UnreadableMediaError) return { ok: false, reason: 'unreadable' };
    throw error;
  }
}
