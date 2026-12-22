/** PDFs written byte by byte, for what a library would never produce. */
import { deflateSync } from 'node:zlib';

export const stream = (data: string | Buffer, entries = ''): Buffer => {
  const bytes = Buffer.from(data);
  return Buffer.concat([
    Buffer.from(`<<${entries}/Length ${String(bytes.length)}>>\nstream\n`),
    bytes,
    Buffer.from('\nendstream'),
  ]);
};

export const predictorStream = (operators: string): Buffer => {
  const columns = 5;
  const rows: Buffer[] = [];
  const data = Buffer.from(operators.padEnd(Math.ceil(operators.length / columns) * columns));
  for (let i = 0; i < data.length; i += columns) {
    // Row filter 1 stores each byte as its difference from the one before: unreadable unless
    // the predictor is undone.
    const row = data.subarray(i, i + columns);
    rows.push(Buffer.from([1]), Buffer.from(row.map((byte, at) => byte - (row[at - 1] ?? 0))));
  }
  return stream(
    deflateSync(Buffer.concat(rows)),
    `/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns ${String(columns)}>>`,
  );
};

export type Objects = Readonly<Record<number, string | Buffer>>;

const object = (n: number | string, body: string | Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(`${String(n)} 0 obj\n`),
    Buffer.from(body),
    Buffer.from('\nendobj\n'),
  ]);

/** A file with a correct cross-reference table; object 1 is the catalog. */
export function rawPdf(objects: Objects): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const offsets = new Map<number, number>();
  let length = parts[0]?.length ?? 0;
  for (const [n, body] of Object.entries(objects)) {
    offsets.set(Number(n), length);
    const written = object(n, body);
    parts.push(written);
    length += written.length;
  }
  const size = Math.max(...offsets.keys()) + 1;
  const rows = Array.from({ length: size - 1 }, (_, i) => {
    const at = offsets.get(i + 1);
    return at === undefined
      ? '0000000000 65535 f \n'
      : `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  parts.push(
    Buffer.from(
      `xref\n0 ${String(size)}\n0000000000 65535 f \n${rows.join('')}` +
        `trailer\n<</Size ${String(size)}/Root 1 0 R>>\nstartxref\n${String(length)}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

/** A second definition after the end, which no cross-reference points at. */
export const appended = (pdf: Buffer, n: number, body: string | Buffer): Buffer =>
  Buffer.concat([pdf, object(n, body)]);

/** A black square in the lower left quarter of a 200 point page. */
export const SQUARE = '0 g 20 20 80 80 re f';

export const onePage = (contents: string | Buffer, extra: Objects = {}): Objects => ({
  1: '<</Type/Catalog/Pages 2 0 R>>',
  2: '<</Type/Pages/Kids[3 0 R]/Count 1>>',
  3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R>>',
  4: typeof contents === 'string' ? stream(contents) : contents,
  ...extra,
});
