// What the converter takes out of an IFC file, and nothing else: the shape of each element, and
// its id, class, name, tag and storey. No property set, quantity, cost, material or header is read,
// because they can hold rates and people's names (docs/design/model-viewer.md §3).
import * as WebIFC from 'web-ifc';

/** An aggregation deeper than this is a loop in the file. */
const MAX_DEPTH = 32;
/** web-ifc gives x, y, z and a normal for each vertex. */
const VERTEX_FLOATS = 6;
const MAX_TEXT = 200;

/** Thrown for a file that is too large; the converter turns it into its exit code. */
export class TooLarge extends Error {}

const text = (value) => (typeof value?.value === 'string' ? value.value.slice(0, MAX_TEXT) : '');

/** Which structure or whole each element belongs to. */
function parentsOf(api, model) {
  const parents = new Map();
  const relations = [
    [WebIFC.IFCRELAGGREGATES, 'RelatedObjects', 'RelatingObject'],
    [WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE, 'RelatedElements', 'RelatingStructure'],
  ];
  for (const [type, children, parent] of relations) {
    const ids = api.GetLineIDsWithType(model, type);
    for (let i = 0; i < ids.size(); i += 1) {
      const line = api.GetLine(model, ids.get(i));
      for (const child of line[children] ?? []) parents.set(child.value, line[parent]?.value);
    }
  }
  return parents;
}

/** The storey an element is on, through the assemblies and spaces it is part of. */
function storeyFinder(api, model) {
  const parents = parentsOf(api, model);
  const names = new Map();
  const ids = api.GetLineIDsWithType(model, WebIFC.IFCBUILDINGSTOREY);
  for (let i = 0; i < ids.size(); i += 1) {
    const line = api.GetLine(model, ids.get(i));
    names.set(ids.get(i), text(line.Name) || text(line.LongName));
  }
  return (expressId) => {
    let current = expressId;
    for (let depth = 0; depth < MAX_DEPTH && current !== undefined; depth += 1) {
      if (names.has(current)) return { id: current, name: names.get(current) };
      current = parents.get(current);
    }
    return null;
  };
}

/** A placed piece of an element, in metres with y up, moved by `offset`. */
function placedShape(api, model, placed, offset) {
  const geometry = api.GetGeometry(model, placed.geometryExpressID);
  try {
    const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
    const indices = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize());
    const count = vertices.length / VERTEX_FLOATS;
    const positions = new Float32Array(count * 3);
    const m = placed.flatTransformation;
    for (let v = 0; v < count; v += 1) {
      const at = v * VERTEX_FLOATS;
      for (let axis = 0; axis < 3; axis += 1) {
        const value =
          m[axis] * vertices[at] +
          m[4 + axis] * vertices[at + 1] +
          m[8 + axis] * vertices[at + 2] +
          m[12 + axis];
        // Site coordinates can be millions of metres: subtract before rounding to 32 bits.
        offset[axis] ??= Math.floor(value);
        positions[v * 3 + axis] = value - offset[axis];
      }
    }
    const { x, y, z, w } = placed.color;
    return { color: [x, y, z, w], positions, indices: Uint32Array.from(indices) };
  } finally {
    geometry.delete();
  }
}

/** Every element that has a shape. Openings and spaces have none to show. */
export function readElements(api, model, { maxElements, maxTriangles }) {
  const storeyOf = storeyFinder(api, model);
  const offset = [undefined, undefined, undefined];
  const elements = [];
  let triangles = 0;
  api.StreamAllMeshes(model, (mesh) => {
    const shapes = [];
    for (let i = 0; i < mesh.geometries.size(); i += 1) {
      const shape = placedShape(api, model, mesh.geometries.get(i), offset);
      if (shape.indices.length === 0) continue;
      triangles += shape.indices.length / 3;
      // Before the next copy is built: one element can list a shape any number of times.
      if (triangles > maxTriangles) throw new TooLarge();
      shapes.push(shape);
    }
    if (shapes.length === 0) return;
    if (elements.length === maxElements) throw new TooLarge();
    const line = api.GetLine(model, mesh.expressID);
    elements.push({
      about: [
        text(line.GlobalId),
        api.GetNameFromTypeCode(line.type),
        text(line.Name),
        text(line.Tag),
      ],
      storey: storeyOf(mesh.expressID),
      shapes,
    });
  });
  return { elements, triangles, offset: offset.map((value) => value ?? 0) };
}
