/**
 * What the annotations of a page look like on the screen, as forms to draw under the overlay. A
 * viewer would otherwise draw an annotation above every stamp.
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  type PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  type PDFPage,
  type PDFRawStream,
  PDFRef,
  PDFStream,
} from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';
import {
  appearanceMatrix,
  type Corners,
  keepUpright,
  type Matrix,
  type Rotation,
} from './placement.js';

const FLAG = { hidden: 2, print: 4, noRotate: 16, noView: 32 } as const;
const MAX_FIELD_DEPTH = 32;

export interface Stamped {
  readonly form: PDFRef;
  readonly matrix: Matrix;
}

const name = (value: string): PDFName => PDFName.of(value);
const unflattenable = () => new OverlayError('SOURCE_UNFLATTENABLE');

function numbers(dict: PDFDict, key: string, length: number): number[] | undefined {
  const array = dict.lookup(name(key));
  if (!(array instanceof PDFArray) || array.size() !== length) return undefined;
  return Array.from({ length }, (_, i) => array.lookup(i, PDFNumber).asNumber());
}

/** Fields that are filled by the viewer, or only by a form engine, cannot be drawn faithfully. */
export function assertDrawableForm(document: PDFDocument): void {
  const form = document.catalog.lookupMaybe(name('AcroForm'), PDFDict);
  if (form === undefined) return;
  const needsAppearances = form.lookup(name('NeedAppearances')) === PDFBool.True;
  if (needsAppearances || form.has(name('XFA'))) throw unflattenable();
}

/** A form field's value may sit on a parent of its widget. */
function hasValue(widget: PDFDict): boolean {
  let field: PDFDict | undefined = widget;
  for (let depth = 0; field !== undefined && depth < MAX_FIELD_DEPTH; depth += 1) {
    if (field.has(name('V'))) return true;
    field = field.lookupMaybe(name('Parent'), PDFDict);
  }
  return false;
}

/** The normal appearance in the state the annotation is in; `undefined` shows nothing. */
function normalAppearance(annotation: PDFDict, subtype: string): PDFRef | undefined {
  const appearances = annotation.lookupMaybe(name('AP'), PDFDict);
  const normal = appearances?.get(name('N'));
  const target = annotation.context.lookup(normal);
  if (target instanceof PDFStream && normal instanceof PDFRef) return normal;
  if (target instanceof PDFDict) {
    const state = annotation.lookupMaybe(name('AS'), PDFName);
    const chosen = state === undefined ? undefined : target.get(state);
    if (chosen instanceof PDFRef) return chosen;
    // A box that is not ticked often has no drawing for it.
    if (state === name('Off')) return undefined;
  }
  // No appearance at all. An empty form field shows nothing; anything else would be lost.
  if (subtype === 'Widget' && !hasValue(annotation)) return undefined;
  throw unflattenable();
}

/** A mark that a viewer may show and the copy does not: to be counted. */
const OMITTED = 'omitted';
type Outcome = Stamped | typeof OMITTED | undefined;

/** A link draws its own border only when it has a colour and the border a width. */
function showsBorder(link: PDFDict): boolean {
  const colour = link.lookupMaybe(name('C'), PDFArray);
  if (colour === undefined || colour.size() === 0) return false;
  const style = link.lookupMaybe(name('BS'), PDFDict)?.lookupMaybe(name('W'), PDFNumber);
  const width = style?.asNumber() ?? numbers(link, 'Border', 3)?.[2] ?? 1;
  return width > 0;
}

/** The appearance placed on the page; `undefined` when it shows nothing there. */
function placed(
  annotation: PDFDict,
  subtype: string,
  flags: number,
  rotation: Rotation,
): Stamped | undefined {
  const rect = numbers(annotation, 'Rect', 4) as Corners | undefined;
  if (rect === undefined) throw unflattenable();
  if (rect[0] === rect[2] || rect[1] === rect[3]) return undefined;

  const form = normalAppearance(annotation, subtype);
  if (form === undefined) return undefined;
  const { dict } = annotation.context.lookup(form, PDFStream);
  const box = numbers(dict, 'BBox', 4) as Corners | undefined;
  if (box === undefined) throw unflattenable();
  const own = (numbers(dict, 'Matrix', 6) ?? [1, 0, 0, 1, 0, 0]) as unknown as Matrix;
  const matrix = appearanceMatrix(box, own, rect);
  if (matrix === undefined) return undefined;

  // Relabelling what says it is something else would change what a viewer draws.
  const kind = dict.lookup(name('Subtype'));
  if (kind !== undefined && kind !== name('Form')) throw unflattenable();

  // A copy of its own: annotations may share an appearance and differ in their layer.
  const copy = (annotation.context.lookup(form) as PDFRawStream).clone(annotation.context);
  copy.dict.set(name('Type'), name('XObject'));
  copy.dict.set(name('Subtype'), name('Form'));
  // An annotation on a hidden layer must stay hidden.
  const layer = annotation.get(name('OC'));
  if (layer !== undefined) copy.dict.set(name('OC'), layer);
  const upright = (flags & FLAG.noRotate) !== 0;
  return {
    form: annotation.context.register(copy),
    matrix: upright ? keepUpright(matrix, rect, rotation) : matrix,
  };
}

function shownOne(annotation: PDFDict, rotation: Rotation): Outcome {
  const flags = annotation.lookupMaybe(name('F'), PDFNumber)?.asNumber() ?? 0;
  const printable = (flags & FLAG.print) !== 0;
  if ((flags & FLAG.hidden) !== 0) return undefined;
  // Only for printing: on no screen, so not on the copy.
  if ((flags & FLAG.noView) !== 0) return printable ? OMITTED : undefined;
  const subtype = annotation.lookup(name('Subtype'), PDFName).decodeText();
  // A pop-up window is the viewer's, not part of the sheet.
  if (subtype === 'Popup') return undefined;
  // A link without a drawing is a way elsewhere; only a border of its own would show.
  if (subtype === 'Link' && !annotation.has(name('AP'))) {
    return showsBorder(annotation) ? OMITTED : undefined;
  }
  try {
    return placed(annotation, subtype, flags, rotation);
  } catch (error) {
    // What is meant for paper must not be lost; what only a screen may draw is counted.
    if (!printable && error instanceof OverlayError) return OMITTED;
    throw error;
  }
}

/** The annotations of a page in the order a viewer paints them, and how many are left out. */
export function shownAnnotations(
  page: PDFPage,
  rotation: Rotation,
): { readonly shown: Stamped[]; readonly omitted: number } {
  const annotations = page.node.Annots();
  const shown: Stamped[] = [];
  let omitted = 0;
  for (let i = 0; i < (annotations?.size() ?? 0); i += 1) {
    const entry = annotations?.lookup(i);
    // An empty place in the list.
    if (entry === undefined || entry === PDFNull) continue;
    if (!(entry instanceof PDFDict)) throw unflattenable();
    const outcome = shownOne(entry, rotation);
    if (outcome === OMITTED) omitted += 1;
    else if (outcome !== undefined) shown.push(outcome);
  }
  return { shown, omitted };
}
