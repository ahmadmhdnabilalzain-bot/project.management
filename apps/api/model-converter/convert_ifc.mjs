// One IFC file to a manifest and one GLB per part, in a process of its own
// (src/platform/documents/model/ifc-converter.ts).
//
//   node convert_ifc.mjs <in.ifc> <out folder> <max elements> <max triangles> <triangles per part>
//
// Exit: 0 done, 2 the file cannot be read, 3 it has nothing to show, 4 it is too large.
// Nothing is printed: a message could quote the file.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as WebIFC from 'web-ifc';
import { readElements, TooLarge } from './read-ifc.mjs';
import { bounds, intoParts, toGlb } from './write-parts.mjs';

const UNREADABLE = 2;
const EMPTY = 3;
const TOO_LARGE = 4;
/** `MAX_MODEL_PARTS` of @pm/contracts, which this script does not load. */
const MAX_PARTS = 500;

async function main() {
  const [source, out, ...limits] = process.argv.slice(2);
  const [maxElements, maxTriangles, partTriangles] = limits.map(Number);
  const bytes = readFileSync(source);
  if (!bytes.subarray(0, 64).toString('latin1').trimStart().startsWith('ISO-10303-21;')) {
    return UNREADABLE;
  }
  const api = new WebIFC.IfcAPI();
  await api.Init(undefined, true);
  api.SetLogLevel(WebIFC.LogLevel.LOG_LEVEL_OFF);
  const model = api.OpenModel(bytes);
  if (model < 0) return UNREADABLE;
  const { elements, triangles, offset } = readElements(api, model, { maxElements, maxTriangles });
  if (elements.length === 0) return EMPTY;
  const split = intoParts(elements, partTriangles);
  if (split.length > MAX_PARTS) return TOO_LARGE;
  const parts = split.map((part, index) => {
    const glb = toGlb(part.elements);
    writeFileSync(join(out, `part-${index}.glb`), glb);
    return {
      storey: part.storey,
      level: part.level,
      elements: part.elements.length,
      triangles: part.triangles,
      bytes: glb.length,
      ...bounds(part.elements.flatMap((element) => element.shapes.map((shape) => shape.positions))),
    };
  });
  const manifest = { version: 1, offset, elements: elements.length, triangles, parts };
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest));
  return 0;
}

process.exitCode = await main().catch((error) => {
  if (error instanceof TooLarge || error instanceof RangeError) return TOO_LARGE;
  // What web-ifc's own code throws when the memory cap refuses it more.
  if (error instanceof WebAssembly.Exception) return TOO_LARGE;
  return 1;
});
