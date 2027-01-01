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

/** `mvhd` and `mdhd` agree in the fields read here: version, two times, timescale, duration. */
const header = (type: 'mvhd' | 'mdhd', seconds: number) =>
  box(type, words(0, 0, 0, TIMESCALE, seconds * TIMESCALE));

function track(handler: string, seconds: number, offset: number, length: number, extra: Buffer[]) {
  const stbl = box(
    'stbl',
    box('stsz', words(0, 0, 1, length)),
    box('stsc', words(0, 1, 1, 1, 1)),
    box('stco', words(0, 1, offset)),
  );
  const hdlr = box('hdlr', words(0, 0), Buffer.from(handler, 'latin1'), words(0, 0, 0));
  return box('trak', box('mdia', header('mdhd', seconds), hdlr, box('minf', stbl)), ...extra);
}

export interface FixtureOptions {
  readonly seconds?: number;
  readonly trackSeconds?: number;
  readonly handler?: 'vide' | 'soun' | 'text';
  readonly placeIn?: 'movieUserData' | 'trackUserData' | 'movieMeta' | 'topUuid' | 'topMeta';
  readonly extraTrack?: 'meta';
  readonly badOffset?: boolean;
}

export function fixture(options: FixtureOptions): Buffer {
  const { seconds = 12, handler = 'vide', placeIn, extraTrack, badOffset = false } = options;
  const place = Buffer.from(PLACE, 'latin1');
  const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), words(0));
  const mdat = box('mdat', Buffer.from(PICTURE + TRACK_SAMPLE, 'latin1'));
  const pictureAt = ftyp.length + 8;
  const sampleAt = badOffset ? 5 : pictureAt + PICTURE.length;

  const tracks = [
    track(
      handler,
      options.trackSeconds ?? seconds,
      pictureAt,
      PICTURE.length,
      placeIn === 'trackUserData' ? [box('udta', box('\u00a9xyz', place))] : [],
    ),
    ...(extraTrack ? [track(extraTrack, seconds, sampleAt, TRACK_SAMPLE.length, [])] : []),
  ];
  const moov = box(
    'moov',
    header('mvhd', seconds),
    ...tracks,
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
