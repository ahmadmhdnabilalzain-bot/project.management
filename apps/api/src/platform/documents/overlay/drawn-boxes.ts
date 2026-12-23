/**
 * Where a page draws something, read from pdf.js: paths, images and text, in the coordinates of
 * the page as the reader sees it, from its bottom left corner. It errs towards "drawn": anything
 * whose extent is not known answers `undefined`, which means the whole page.
 */
import { getResolvedPDFJS } from 'unpdf';
import type { getDocumentProxy } from 'unpdf';
import type { Box } from './placement.js';

export type PdfJsPage = Awaited<
  ReturnType<Awaited<ReturnType<typeof getDocumentProxy>>['getPage']>
>;

type Matrix = readonly number[];
type Point = readonly [number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const at = (m: Matrix, index: number): number => m[index] ?? 0;

/** `inner` first, then `outer`. */
const combine = (outer: Matrix, inner: Matrix): Matrix => {
  const apply = (x: number, y: number, w: number): Point => [
    at(outer, 0) * x + at(outer, 2) * y + at(outer, 4) * w,
    at(outer, 1) * x + at(outer, 3) * y + at(outer, 5) * w,
  ];
  return [
    ...apply(at(inner, 0), at(inner, 1), 0),
    ...apply(at(inner, 2), at(inner, 3), 0),
    ...apply(at(inner, 4), at(inner, 5), 1),
  ];
};

const move = (m: Matrix, x: number, y: number): Point => [
  at(m, 0) * x + at(m, 2) * y + at(m, 4),
  at(m, 1) * x + at(m, 3) * y + at(m, 5),
];

const around = (points: readonly Point[], pad = 0): Box => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return { x, y, width: Math.max(...xs) + pad - x, height: Math.max(...ys) + pad - y };
};

const rectangle = (m: Matrix, [x0, y0, x1, y1]: readonly number[], pad = 0): Box =>
  around(
    [
      move(m, x0 ?? 0, y0 ?? 0),
      move(m, x1 ?? 0, y0 ?? 0),
      move(m, x0 ?? 0, y1 ?? 0),
      move(m, x1 ?? 0, y1 ?? 0),
    ],
    pad,
  );

/** The boxes of paths and images, in the page's own coordinates. */
async function graphicBoxes(page: PdfJsPage): Promise<Box[] | undefined> {
  const { OPS } = await getResolvedPDFJS();
  const images = new Set([
    OPS.paintImageXObject,
    OPS.paintInlineImageXObject,
    OPS.paintImageMaskXObject,
  ]);
  const unknown = new Set([
    OPS.shadingFill,
    OPS.paintImageXObjectRepeat,
    OPS.paintImageMaskXObjectRepeat,
    OPS.paintImageMaskXObjectGroup,
    OPS.paintInlineImageXObjectGroup,
    OPS.paintSolidColorImageMask,
  ]);
  const { fnArray, argsArray } = await page.getOperatorList();
  const boxes: Box[] = [];
  const stack: { matrix: Matrix; line: number }[] = [];
  let state = { matrix: IDENTITY, line: 1 };
  for (const [index, fn] of fnArray.entries()) {
    const args = (argsArray[index] ?? []) as readonly unknown[];
    if (unknown.has(fn)) return undefined;
    if (fn === OPS.save) stack.push(state);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) state = stack.pop() ?? state;
    else if (fn === OPS.transform) {
      state = { ...state, matrix: combine(state.matrix, args as number[]) };
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(state);
      const form = args[0] as number[] | null;
      if (form !== null) state = { ...state, matrix: combine(state.matrix, form) };
    } else if (fn === OPS.setLineWidth) state = { ...state, line: args[0] as number };
    else if (images.has(fn)) boxes.push(rectangle(state.matrix, [0, 0, 1, 1]));
    else if (fn === OPS.constructPath && args[0] !== OPS.endPath) {
      const extent = args[2] as ArrayLike<number> | null | undefined;
      if (extent === null || extent === undefined) return undefined;
      const scale = Math.hypot(at(state.matrix, 0), at(state.matrix, 1));
      boxes.push(rectangle(state.matrix, Array.from(extent), (state.line * scale) / 2 + 1));
    }
  }
  // Text drawn that pdf.js cannot report as text would be lost: it counts as the whole page.
  if (fnArray.includes(OPS.showText)) {
    const { items } = await page.getTextContent();
    if (items.length === 0) return undefined;
  }
  return boxes;
}

/** The boxes of the text, with room for what hangs below the line. */
async function textBoxes(page: PdfJsPage): Promise<Box[]> {
  const { items } = await page.getTextContent();
  return items.flatMap((item) => {
    if (!('str' in item) || item.str.trim() === '') return [];
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform as number[];
    const along = Math.hypot(a, b) || 1;
    const up = Math.hypot(c, d) || 1;
    const height = item.height || up;
    const width = Math.max(item.width, height * 0.5 * item.str.length);
    const unit: Matrix = [a / along, b / along, c / up, d / up, e, f];
    return [rectangle(unit, [0, -0.35 * height, width, height], 1)];
  });
}

export async function drawnBoxes(page: PdfJsPage): Promise<Box[] | undefined> {
  const graphics = await graphicBoxes(page);
  if (graphics === undefined) return undefined;
  const view = page.getViewport({ scale: 1 });
  return [...graphics, ...(await textBoxes(page))].map(({ x, y, width, height }) => {
    const shown = (px: number, py: number): Point => {
      const [u, v] = view.convertToViewportPoint(px, py) as [number, number];
      return [u, view.height - v];
    };
    return around([shown(x, y), shown(x + width, y + height)]);
  });
}
