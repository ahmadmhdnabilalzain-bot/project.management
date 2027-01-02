/** Ogg Opus files built page by page, for the tests of the voice note cleaner. */
import { pageChecksum } from './ogg-pages.js';

export const PLACE = '+25.2048+055.2708/';

const PAGE_HEADER_BYTES = 27;
/** One second of sound is fifty packets of 20 ms. */
const PACKETS_PER_SECOND = 50;
/** TOC byte: CELT, 20 ms, one frame. */
const TOC_20_MS = 0xf8;

export interface PageSpec {
  readonly packets: readonly Uint8Array[];
  readonly sequence: number;
  readonly flags?: number;
  readonly serial?: number;
  /** The last packet goes on in the next page; its length must be a multiple of 255. */
  readonly open?: boolean;
}

export function page(spec: PageSpec): Buffer {
  const { packets, sequence, flags = 0, serial = 7, open = false } = spec;
  const lacing = packets.flatMap((packet, index) => {
    const whole = Array.from({ length: Math.floor(packet.length / 255) }, () => 255);
    return open && index === packets.length - 1 ? whole : [...whole, packet.length % 255];
  });
  const header = Buffer.alloc(PAGE_HEADER_BYTES);
  header.write('OggS', 0, 'latin1');
  header.writeUInt8(flags, 5);
  header.writeUInt32LE(serial, 14);
  header.writeUInt32LE(sequence, 18);
  header.writeUInt8(lacing.length, 26);
  const whole = Buffer.concat([header, Buffer.from(lacing), ...packets]);
  whole.writeUInt32LE(pageChecksum(whole), 22);
  return whole;
}

export const opusHead = (channels = 1, family = 0, preSkip = 0): Buffer => {
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0, 'latin1');
  head.writeUInt8(1, 8);
  head.writeUInt8(channels, 9);
  head.writeUInt16LE(preSkip, 10);
  head.writeUInt32LE(48_000, 12);
  head.writeUInt8(family, 18);
  return head;
};

const sized = (text: string) => {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(Buffer.byteLength(text));
  return Buffer.concat([length, Buffer.from(text)]);
};

export const opusTags = (comments: readonly string[] = [`LOCATION=${PLACE}`]): Buffer => {
  const count = Buffer.alloc(4);
  count.writeUInt32LE(comments.length);
  return Buffer.concat([Buffer.from('OpusTags'), sized('phone'), count, ...comments.map(sized)]);
};

export const audioPacket = (toc = TOC_20_MS, second?: number): Buffer =>
  Buffer.from(second === undefined ? [toc, 1, 2, 3] : [toc, second, 1, 2]);

/** A voice note: the head, the comments, then the sound, fifty packets to a page. */
export function voiceNote(options: { seconds?: number; tags?: Buffer } = {}): Buffer {
  const { seconds = 2, tags = opusTags() } = options;
  const sound = Array.from({ length: seconds }, (_, index) =>
    page({
      packets: Array.from({ length: PACKETS_PER_SECOND }, () => audioPacket()),
      sequence: index + 2,
      flags: index === seconds - 1 ? 4 : 0,
    }),
  );
  return Buffer.concat([
    page({ packets: [opusHead()], sequence: 0, flags: 2 }),
    page({ packets: [tags], sequence: 1 }),
    ...sound,
  ]);
}
