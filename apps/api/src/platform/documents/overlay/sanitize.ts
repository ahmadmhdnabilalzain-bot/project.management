/**
 * Leaves in the document only what draws its pages. Keys are allowed by name, so a new way to
 * attach a script or an action is dropped without being known.
 */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFName,
  type PDFObject,
  PDFRef,
  PDFStream,
} from '@cantoo/pdf-lib';

const names = (...keys: string[]) => new Set(keys.map((key) => PDFName.of(key)));

/** `OCProperties` carries the layers: without it a hidden layer would show. */
const CATALOG_KEYS = names(
  'Type',
  'Pages',
  'Version',
  'Lang',
  'OCProperties',
  'OutputIntents',
  'PageLabels',
);
const PAGE_KEYS = names(
  'Type',
  'Parent',
  'Kids',
  'Count',
  'Contents',
  'Resources',
  'MediaBox',
  'CropBox',
  'BleedBox',
  'TrimBox',
  'ArtBox',
  'Rotate',
  'UserUnit',
  'Group',
);

function keepOnly(dict: PDFDict, allowed: ReadonlySet<PDFName>): void {
  for (const key of dict.keys()) if (!allowed.has(key)) dict.delete(key);
}

/** Every page and every node of the page tree above it. */
function stripPages(document: PDFDocument): void {
  const seen = new Set<PDFDict>();
  for (const page of document.getPages()) {
    let node: PDFDict | undefined = page.node;
    while (node !== undefined && !seen.has(node)) {
      seen.add(node);
      keepOnly(node, PAGE_KEYS);
      node = node.lookupMaybe(PDFName.of('Parent'), PDFDict);
    }
  }
}

function childrenOf(object: PDFObject): PDFObject[] {
  if (object instanceof PDFDict) return object.values();
  if (object instanceof PDFArray) return object.asArray();
  if (object instanceof PDFStream) return object.dict.values();
  return [];
}

/** A removed key leaves its objects in the file: drop everything nothing points at. */
function sweep(document: PDFDocument): void {
  const { context } = document;
  const { Root, Info } = context.trailerInfo;
  const reached = new Set<PDFRef>();
  const pending: PDFObject[] = [Root, Info].filter((item): item is PDFObject => item !== undefined);
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next instanceof PDFRef) {
      if (reached.has(next)) continue;
      reached.add(next);
      const target = context.lookup(next);
      if (target !== undefined) pending.push(target);
    } else {
      for (const child of childrenOf(next)) pending.push(child);
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reached.has(ref)) context.delete(ref);
  }
}

/** Call last: every embedded page must already be written into the document. */
export function sanitize(document: PDFDocument): void {
  keepOnly(document.catalog, CATALOG_KEYS);
  stripPages(document);
  sweep(document);
}
