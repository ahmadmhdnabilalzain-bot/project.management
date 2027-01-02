import { describe, expect, it } from 'vitest';
import { PERSON_NAME, PRICED_MARKER, sampleIfc } from '../../../../test/support/sample-ifc.js';
import { createIfcConverter, type ModelFailure } from './ifc-converter.js';

// The real converter, confined as the worker runs it.

interface Glb {
  readonly json: {
    readonly scenes: readonly { readonly extras: { readonly elements: string[][] } }[];
    readonly meshes: readonly {
      readonly primitives: readonly {
        readonly indices: number;
        readonly attributes: { readonly POSITION: number; readonly _ELEMENT: number };
      }[];
    }[];
    readonly accessors: readonly { readonly bufferView: number; readonly count: number }[];
    readonly bufferViews: readonly { readonly byteOffset: number; readonly byteLength: number }[];
  };
  readonly binary: Buffer;
}

function parse(bytes: Uint8Array): Glb {
  const file = Buffer.from(bytes);
  expect(file.toString('latin1', 0, 4)).toBe('glTF');
  expect(file.readUInt32LE(8)).toBe(file.length);
  const length = file.readUInt32LE(12);
  return {
    json: JSON.parse(file.toString('utf8', 20, 20 + length)) as Glb['json'],
    binary: file.subarray(20 + length + 8),
  };
}

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('utf8');
const convert = createIfcConverter();

const refused = async (source: Uint8Array, code: ModelFailure, made = convert) => {
  await expect(made(source)).rejects.toMatchObject({ name: 'ModelError', code });
};

describe('the converter of an IFC model', () => {
  it('makes a part for each storey, lowest first, in metres with y up', async () => {
    const { manifest, parts } = await convert(sampleIfc({ loose: 1 }));

    expect(manifest.parts.map(({ storey, elements }) => [storey, elements])).toEqual([
      ['Ground', 2],
      ['Roof', 1],
      [null, 1],
    ]);
    expect(manifest.elements).toBe(4);
    expect(manifest.triangles).toBe(48);
    const [ground, roof] = manifest.parts;
    // A column is 3 m high and the storeys are 3 m apart.
    expect((ground?.max[1] ?? 0) - (ground?.min[1] ?? 0)).toBeCloseTo(3);
    expect((roof?.level ?? 0) - (ground?.level ?? 0)).toBeCloseTo(3);
    expect(parts.map((part) => part.length)).toEqual(manifest.parts.map((part) => part.bytes));
  });

  it('names each element and marks which vertices are its own', async () => {
    const { parts } = await convert(sampleIfc());
    const { json, binary } = parse(parts[0] ?? new Uint8Array());

    expect(json.scenes[0]?.extras.elements).toEqual([
      [expect.stringMatching(/^\d{22}$/), 'IfcColumn', 'C-0-0', 'T-1'],
      [expect.stringMatching(/^\d{22}$/), 'IfcColumn', 'C-0-1', 'T-2'],
    ]);
    const primitive = json.meshes[0]?.primitives[0];
    const accessor = json.accessors[primitive?.attributes._ELEMENT ?? -1];
    const view = json.bufferViews[accessor?.bufferView ?? -1];
    const marks = Array.from({ length: accessor?.count ?? 0 }, (_, i) =>
      binary.readFloatLE((view?.byteOffset ?? 0) + i * 4),
    );
    expect(new Set(marks)).toEqual(new Set([0, 1]));
    expect(accessor?.count).toBe(json.accessors[primitive?.attributes.POSITION ?? -1]?.count);
  });

  it('carries no property set, person or header into the parts or the manifest', async () => {
    const source = sampleIfc();
    expect(text(source)).toContain(PRICED_MARKER);

    const { manifest, parts } = await convert(source);

    const made = [JSON.stringify(manifest), ...parts.map(text)].join('\n');
    expect(made).not.toContain(PRICED_MARKER);
    expect(made).not.toContain('Pset_Commercial');
    expect(made).not.toContain(PERSON_NAME);
  });

  it('splits a storey that holds more triangles than a part may', async () => {
    const split = createIfcConverter({ partTriangles: 24 });

    const { manifest } = await split(sampleIfc({ storeys: [{ name: 'Ground', columns: 5 }] }));

    expect(manifest.parts.map(({ storey, triangles }) => [storey, triangles])).toEqual([
      ['Ground', 24],
      ['Ground', 24],
      ['Ground', 12],
    ]);
  });

  it('refuses what is not an IFC file, and a model with nothing to show', async () => {
    await refused(new TextEncoder().encode('%PDF-1.7'), 'SOURCE_UNREADABLE');
    await refused(sampleIfc({ storeys: [] }), 'NOTHING_TO_DRAW');
  });

  it('refuses a model with more elements or triangles than allowed', async () => {
    await refused(sampleIfc(), 'TOO_LARGE', createIfcConverter({ maxElements: 2 }));
    await refused(sampleIfc(), 'TOO_LARGE', createIfcConverter({ maxTriangles: 30 }));
  });

  it('refuses a small file that lists one shape a great many times', async () => {
    const hostile = sampleIfc({ storeys: [{ name: 'Ground', columns: 1 }], copies: 400_000 });
    expect(hostile.length).toBeLessThan(2 * 1024 * 1024);

    await refused(hostile, 'TOO_LARGE');
  }, 60_000);

  it('refuses a model that needs more memory than the converter may write', async () => {
    const source = sampleIfc({ storeys: [{ name: 'Ground', columns: 50_000 }] });

    await expect(convert(source)).resolves.toMatchObject({ manifest: { elements: 50_000 } });
    const small = createIfcConverter({ maxDataBytes: 900 * 1024 * 1024 });
    await refused(source, 'TOO_LARGE', small);
  }, 120_000);

  it('refuses output that is larger in all than the worker may hold', async () => {
    const { parts } = await convert(sampleIfc());
    const total = parts.reduce((sum, part) => sum + part.length, 0);

    const within = createIfcConverter({ maxTotalBytes: total });
    await expect(within(sampleIfc())).resolves.toMatchObject({ manifest: { elements: 3 } });
    await refused(sampleIfc(), 'TOO_LARGE', createIfcConverter({ maxTotalBytes: total - 1 }));
  });

  it('stops at the time limit, and when the worker stops', async () => {
    await refused(sampleIfc(), 'TIME_LIMIT', createIfcConverter({ timeoutMs: 1 }));
    const stopped = AbortSignal.abort(new Error('shutdown'));
    await expect(convert(sampleIfc(), stopped)).rejects.toThrow('shutdown');
  });
});
