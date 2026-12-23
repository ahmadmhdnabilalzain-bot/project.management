import { z } from 'zod';

/**
 * Markup over one file, read by the web canvas and the flatten job (docs/design/markup-and-stamps.md
 * section 3). Coordinates are fractions of the page as displayed (crop box, after rotation), origin
 * top left, in whole millionths, so equal drawings are equal data.
 */
export const MARKUP_UNIT = 1_000_000;

export const MARKUP_LIMITS = {
  annotations: 500,
  strokePoints: 2_000,
  layerPoints: 20_000,
  textLength: 500,
  page: 2_000,
} as const;

/**
 * How a mark is drawn, shared by the canvas and the marked copy so that both look the same. Sizes
 * are in sheet units, in which the shorter side of the page is `shortSide`.
 */
export const MARKUP_DRAWING = {
  shortSide: 1_000,
  line: 2.6,
  cloudRadius: 11,
  arrowHead: 18,
  highlightOpacity: 0.22,
  text: {
    size: 16,
    lineHeight: 1.25,
    paddingX: 6.4,
    paddingY: 3.2,
    border: 1.56,
    washOpacity: 0.6,
  },
} as const;

const coordinate = z.number().int().min(0).max(MARKUP_UNIT);
const size = z.number().int().min(1).max(MARKUP_UNIT);
const point = z.tuple([coordinate, coordinate]);

const rect = z
  .tuple([coordinate, coordinate, size, size])
  .refine(
    ([x, y, width, height]) => x + width <= MARKUP_UNIT && y + height <= MARKUP_UNIT,
    'the rectangle leaves the page',
  );

const text = z
  .string()
  .max(MARKUP_LIMITS.textLength)
  .refine((value) => value.trim() !== '', 'blank text');

const page = z.number().int().min(1).max(MARKUP_LIMITS.page);

const annotation = <Kind extends string, Geometry extends z.ZodRawShape>(
  kind: Kind,
  geometry: Geometry,
) => ({ page, kind: z.literal(kind), geometry: z.strictObject(geometry) });

const shape = <Kind extends string>(kind: Kind) => z.strictObject(annotation(kind, { rect }));

export const markupAnnotationSchema = z.discriminatedUnion('kind', [
  z.strictObject(
    annotation('pen', { points: z.array(point).min(2).max(MARKUP_LIMITS.strokePoints) }),
  ),
  shape('highlight'),
  shape('rectangle'),
  shape('cloud'),
  z
    .strictObject(annotation('arrow', { from: point, to: point }))
    .refine(
      ({ geometry: { from, to } }) => from[0] !== to[0] || from[1] !== to[1],
      'an arrow needs a length',
    ),
  z.strictObject({ ...annotation('text', { rect }), text }),
  z.strictObject({ ...annotation('callout', { rect, target: point }), text }),
]);

export type MarkupAnnotation = z.infer<typeof markupAnnotationSchema>;

const pointCount = (item: MarkupAnnotation): number =>
  item.kind === 'pen' ? item.geometry.points.length : 0;

export const markupDocumentSchema = z
  .strictObject({
    schema: z.literal(1),
    annotations: z.array(markupAnnotationSchema).max(MARKUP_LIMITS.annotations),
  })
  .refine(
    ({ annotations }) =>
      annotations.reduce((total, item) => total + pointCount(item), 0) <= MARKUP_LIMITS.layerPoints,
    'too many points in one layer',
  );

export type MarkupDocument = z.infer<typeof markupDocumentSchema>;

/** Positions of the annotations drawn on a page the file does not have. */
export function annotationsBeyondPage(document: MarkupDocument, pageCount: number): number[] {
  return document.annotations.flatMap((item, index) => (item.page > pageCount ? [index] : []));
}
