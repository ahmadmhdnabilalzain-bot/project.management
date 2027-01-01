/** The smallest files of the format that the checks read; no codec could play them. */

export const PLACE = '+25.0807+055.1403/';
export const TRACK_SAMPLE = 'GPS 25.0807 N 55.1403 E';
const PICTURE = 'PICTURE!';
const TIMESCALE = 1000;

export function box(type: string, ...parts: readonly Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
}

const words = (...values: readonly number[]) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => out.writeUInt32BE(value, i * 4));
  return out;
};

function repeated(value: number, times: number): Buffer {
  const out = Buffer.alloc(times * 4);
  for (let i = 0; i < times; i += 1) out.writeUInt32BE(value, i * 4);
  return out;
}

/** `mvhd` and `mdhd` agree in the fields read here: version, two times, timescale, duration. */
const header = (type: 'mvhd' | 'mdhd', seconds: number) =>
  box(type, words(0, 0, 0, TIMESCALE, seconds * TIMESCALE));

interface Track {
  readonly handler: string;
  readonly seconds: number;
  readonly offset: number;
  readonly length: number;
  readonly extra?: readonly Buffer[];
  readonly twice?: FixtureOptions['twice'] | undefined;
  readonly samples?: number | undefined;
  readonly emptyChunks?: number | undefined;
  /** This many chunks of one byte, all at the same place. */
  readonly chunks?: number | undefined;
}

function track({
  handler,
  seconds,
  offset,
  length,
  extra = [],
  twice,
  samples = 1,
  emptyChunks,
  chunks,
}: Track) {
  const twin = (type: string, child: Buffer) => (twice === type ? [child, child] : [child]);
  const tables =
    chunks === undefined
      ? []
      : [
          box('stsz', words(0, 1, chunks)),
          box('stsc', words(0, 1, 1, 1, 1)),
          box('stco', words(0, chunks), repeated(offset, chunks)),
        ];
  const usual = [
    box('stsz', words(0, length, emptyChunks === undefined ? samples : 0)),
    box('stsc', words(0, 1, 1, emptyChunks === undefined ? 1 : 0, 1)),
    emptyChunks === undefined
      ? box('stco', words(0, 1, offset))
      : box('stco', words(0, emptyChunks), Buffer.alloc(emptyChunks * 4)),
  ];
  const stbl = box('stbl', ...(chunks === undefined ? usual : tables));
  const hdlr = box('hdlr', words(0, 0), Buffer.from(handler, 'latin1'), words(0, 0, 0));
  const minf = box('minf', ...twin('stbl', stbl));
  const mdia = box('mdia', header('mdhd', seconds), hdlr, ...twin('minf', minf));
  return box('trak', ...twin('mdia', mdia), ...extra);
}

export interface FixtureOptions {
  readonly seconds?: number;
  readonly trackSeconds?: number;
  readonly handler?: 'vide' | 'soun' | 'text';
  readonly placeIn?: 'movieUserData' | 'trackUserData' | 'movieMeta' | 'topUuid' | 'topMeta';
  readonly extraTrack?: 'meta';
  /** The picture's own sample table points outside the media data. */
  readonly badOffset?: boolean;
  /** Bytes in the media data that no sample table points to. */
  readonly leftover?: string;
  /** A second box of this type beside the one the track already has. */
  readonly twice?: 'mdia' | 'minf' | 'stbl';
  /** The sample count the picture's table states, which has one chunk of one sample. */
  readonly statedSamples?: number;
  readonly moreInMovie?: readonly Buffer[];
  /** A picture table of this many chunks that hold no sample. */
  readonly emptyChunks?: number;
  /** Extra bytes inside the `ftyp` box; the sample tables follow them. */
  readonly fileTypePadding?: number;
  /** This many picture or sound tracks, all playing the same sample. */
  readonly copies?: number;
  /** Each track lists this many one-byte chunks. */
  readonly chunks?: number;
}

export function fixture(options: FixtureOptions): Buffer {
  const { seconds = 12, handler = 'vide', placeIn, extraTrack, badOffset = false } = options;
  const place = Buffer.from(PLACE, 'latin1');
  const ftyp = box(
    'ftyp',
    Buffer.from('isom', 'latin1'),
    words(0),
    Buffer.alloc(options.fileTypePadding ?? 0),
  );
  const held = PICTURE + (extraTrack ? TRACK_SAMPLE : '') + (options.leftover ?? '');
  const mdat = box('mdat', Buffer.from(held, 'latin1'));
  const pictureAt = ftyp.length + 8;

  const tracks = [
    ...Array<Buffer>((options.copies ?? 1) - 1).fill(
      track({
        handler,
        seconds,
        offset: pictureAt,
        length: PICTURE.length,
        chunks: options.chunks,
      }),
    ),
    track({
      chunks: options.chunks,
      handler,
      seconds: options.trackSeconds ?? seconds,
      offset: badOffset ? 5 : pictureAt,
      length: PICTURE.length,
      extra: placeIn === 'trackUserData' ? [box('udta', box('\u00a9xyz', place))] : [],
      twice: options.twice,
      samples: options.statedSamples,
      emptyChunks: options.emptyChunks,
    }),
    ...(extraTrack
      ? [
          track({
            handler: extraTrack,
            seconds,
            offset: pictureAt + PICTURE.length,
            length: TRACK_SAMPLE.length,
          }),
        ]
      : []),
  ];
  const moov = box(
    'moov',
    header('mvhd', seconds),
    ...tracks,
    ...(options.moreInMovie ?? []),
    ...(placeIn === 'movieUserData' ? [box('udta', box('\u00a9xyz', place))] : []),
    ...(placeIn === 'movieMeta' ? [box('meta', box('ilst', place))] : []),
  );
  return Buffer.concat([
    ftyp,
    // The picture sits at a fixed place: everything that can grow comes after the media data.
    mdat,
    moov,
    ...(placeIn === 'topUuid' ? [box('uuid', place)] : []),
    ...(placeIn === 'topMeta' ? [box('meta', place)] : []),
  ]);
}
