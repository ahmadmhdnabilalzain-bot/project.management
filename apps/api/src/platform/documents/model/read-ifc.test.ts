import { describe, expect, it } from 'vitest';
import { readElements, TooLarge } from '../../../../model-converter/read-ifc.mjs';

// The parser is replaced here: what is tested is when the reader stops asking it for shapes.

/** One element that lists its shape `copies` times; each copy is one triangle. */
function oneElementWithCopies(copies: number) {
  const built: number[] = [];
  const api = {
    GetLineIDsWithType: () => ({ size: () => 0, get: () => 0 }),
    GetGeometry: () => {
      built.push(1);
      return {
        GetVertexData: () => 0,
        GetVertexDataSize: () => 0,
        GetIndexData: () => 0,
        GetIndexDataSize: () => 0,
        delete: () => undefined,
      };
    },
    GetVertexArray: () => new Float32Array(18),
    GetIndexArray: () => new Uint32Array([0, 1, 2]),
    StreamAllMeshes: (_model: number, each: (mesh: unknown) => void) => {
      const placed = {
        geometryExpressID: 1,
        flatTransformation: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        color: { x: 1, y: 1, z: 1, w: 1 },
      };
      each({ expressID: 1, geometries: { size: () => copies, get: () => placed } });
    },
  };
  return { api, built };
}

describe('the reader of an IFC model', () => {
  it('stops at the triangle limit, without building the copies that are left', () => {
    const { api, built } = oneElementWithCopies(10_000);

    expect(() => readElements(api, 0, { maxElements: 10, maxTriangles: 5 })).toThrow(TooLarge);

    expect(built).toHaveLength(6);
  });
});
