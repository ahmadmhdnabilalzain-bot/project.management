// One glTF 2.0 binary (GLB) per part. Inside a part the triangles of one colour are one primitive,
// and `_ELEMENT` says for each vertex which element of `scenes[0].extras.elements` it belongs to.

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const FLOAT = 5126;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

/** Storeys from the lowest up, each split when it grows past `partTriangles`; the rest last. */
export function intoParts(elements, partTriangles) {
  const storeys = new Map();
  for (const element of elements) {
    const key = element.storey?.id ?? null;
    // A loop, not a spread: an element may have more shapes than a call takes arguments.
    const level = element.shapes.reduce(
      (min, shape) => Math.min(min, lowest(shape.positions)),
      Infinity,
    );
    const storey = storeys.get(key) ?? { name: element.storey?.name ?? null, level, elements: [] };
    storey.level = Math.min(storey.level, level);
    storey.elements.push(element);
    storeys.set(key, storey);
  }
  const ordered = [...storeys.entries()].sort(
    ([a, first], [b, second]) =>
      Number(a === null) - Number(b === null) || first.level - second.level,
  );
  return ordered.flatMap(([, storey]) => {
    const parts = [];
    let part;
    for (const element of storey.elements) {
      const triangles = element.shapes.reduce((sum, shape) => sum + shape.indices.length / 3, 0);
      if (
        part === undefined ||
        (part.triangles + triangles > partTriangles && part.triangles > 0)
      ) {
        part = { storey: storey.name, level: storey.level, triangles: 0, elements: [] };
        parts.push(part);
      }
      part.triangles += triangles;
      part.elements.push(element);
    }
    return parts;
  });
}

function lowest(positions) {
  let min = Infinity;
  for (let i = 1; i < positions.length; i += 3) min = Math.min(min, positions[i]);
  return min;
}

/** The corners of the box around the positions. */
export function bounds(arrays) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const positions of arrays) {
    for (let i = 0; i < positions.length; i += 1) {
      const axis = i % 3;
      if (positions[i] < min[axis]) min[axis] = positions[i];
      if (positions[i] > max[axis]) max[axis] = positions[i];
    }
  }
  return { min, max };
}

function byColour(elements) {
  const groups = new Map();
  elements.forEach((element, index) => {
    for (const shape of element.shapes) {
      const key = shape.color.join(',');
      const group = groups.get(key) ?? { color: shape.color, shapes: [], vertices: 0, indices: 0 };
      group.shapes.push({ shape, index });
      group.vertices += shape.positions.length / 3;
      group.indices += shape.indices.length;
      groups.set(key, group);
    }
  });
  return [...groups.values()];
}

function merged({ shapes, vertices, indices }) {
  const positions = new Float32Array(vertices * 3);
  const element = new Float32Array(vertices);
  const order = new Uint32Array(indices);
  let vertex = 0;
  let at = 0;
  for (const { shape, index } of shapes) {
    positions.set(shape.positions, vertex * 3);
    element.fill(index, vertex, vertex + shape.positions.length / 3);
    for (const i of shape.indices) {
      order[at] = i + vertex;
      at += 1;
    }
    vertex += shape.positions.length / 3;
  }
  return { positions, element, order };
}

function chunk(type, bytes, filler) {
  const padding = (4 - (bytes.length % 4)) % 4;
  const head = Buffer.alloc(8);
  head.writeUInt32LE(bytes.length + padding, 0);
  head.writeUInt32LE(type, 4);
  return Buffer.concat([head, bytes, Buffer.alloc(padding, filler)]);
}

export function toGlb(elements) {
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0], extras: { elements: elements.map((element) => element.about) } }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [] }],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [{ byteLength: 0 }],
  };
  const buffers = [];
  let byteLength = 0;
  const add = (array, target, type, componentType, box) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    gltf.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length, target });
    const count = array.length / (type === 'VEC3' ? 3 : 1);
    gltf.accessors.push({
      bufferView: gltf.bufferViews.length - 1,
      componentType,
      count,
      type,
      ...box,
    });
    buffers.push(bytes);
    byteLength += bytes.length;
    return gltf.accessors.length - 1;
  };
  for (const group of byColour(elements)) {
    const { positions, element, order } = merged(group);
    gltf.materials.push({
      pbrMetallicRoughness: { baseColorFactor: group.color, metallicFactor: 0 },
      doubleSided: true,
      ...(group.color[3] < 1 && { alphaMode: 'BLEND' }),
    });
    gltf.meshes[0].primitives.push({
      material: gltf.materials.length - 1,
      attributes: {
        POSITION: add(positions, ARRAY_BUFFER, 'VEC3', FLOAT, bounds([positions])),
        _ELEMENT: add(element, ARRAY_BUFFER, 'SCALAR', FLOAT),
      },
      indices: add(order, ELEMENT_ARRAY_BUFFER, 'SCALAR', UNSIGNED_INT),
    });
  }
  gltf.buffers[0].byteLength = byteLength;
  const json = chunk(JSON_CHUNK, Buffer.from(JSON.stringify(gltf)), 0x20);
  const binary = chunk(BIN_CHUNK, Buffer.concat(buffers), 0);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(GLB_MAGIC, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(head.length + json.length + binary.length, 8);
  return Buffer.concat([head, json, binary]);
}
