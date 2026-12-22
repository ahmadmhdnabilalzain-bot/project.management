/**
 * The page tree, accepted only when every reader must see the same pages in it. A viewer and the
 * library tell pages and their lists apart by different entries, and a viewer finds page `n` by
 * the counts: a tree that leaves room for that is refused.
 */
import {
  PDFArray,
  type PDFDict,
  type PDFDocument,
  PDFName,
  PDFNumber,
  PDFPageLeaf,
  PDFPageTree,
} from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';

const KIDS = PDFName.of('Kids');
const unreadable = () => new OverlayError('SOURCE_UNREADABLE');

function kidsOf(node: PDFPageTree): PDFDict[] {
  const kids = node.lookup(KIDS);
  if (!(kids instanceof PDFArray)) throw unreadable();
  return Array.from({ length: kids.size() }, (_, i) => {
    const kid = kids.lookup(i);
    const isList = kid instanceof PDFPageTree;
    const isPage = kid instanceof PDFPageLeaf && !kid.has(KIDS);
    if (!isList && !isPage) throw unreadable();
    if (kid.lookup(PDFName.of('Parent')) !== node) throw unreadable();
    return kid;
  });
}

/** Every list and page of the tree, or a refusal. */
export function pageTreeNodes(document: PDFDocument): PDFDict[] {
  const root = document.catalog.lookup(PDFName.of('Pages'));
  if (!(root instanceof PDFPageTree)) throw unreadable();
  // Lists before what they list, so that reading backwards counts the pages bottom up.
  const nodes: PDFDict[] = [root];
  const listed = new Map<PDFDict, PDFDict[]>();
  const seen = new Set<PDFDict>(nodes);
  // The list grows while it is walked; iteration reaches what is added.
  for (const node of nodes) {
    if (!(node instanceof PDFPageTree)) continue;
    const kids = kidsOf(node);
    listed.set(node, kids);
    for (const kid of kids) {
      if (seen.has(kid)) throw unreadable();
      seen.add(kid);
      nodes.push(kid);
    }
  }
  const pages = new Map<PDFDict, number>();
  for (const node of [...nodes].reverse()) {
    const kids = listed.get(node);
    if (kids === undefined) {
      pages.set(node, 1);
      continue;
    }
    const total = kids.reduce((sum, kid) => sum + (pages.get(kid) ?? 0), 0);
    const count = node.lookup(PDFName.of('Count'));
    if (!(count instanceof PDFNumber) || count.asNumber() !== total) throw unreadable();
    pages.set(node, total);
  }
  return nodes;
}
