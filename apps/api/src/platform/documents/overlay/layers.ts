/**
 * Fixes the layers (optional content) as the file opens them. A layer that a viewer may switch,
 * or that prints otherwise than it shows, would let the sheet that is signed differ from the one
 * that was reviewed. Each layer is left plainly on or off, and locked.
 */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFName,
  type PDFObject,
  PDFRef,
  PDFStream,
  PDFString,
} from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';

const name = (value: string) => PDFName.of(value);
const refused = () => new OverlayError('SOURCE_UNSAFE_CONTENT');
const MAX_EXPRESSION_DEPTH = 32;

/** Whether the file opens with each layer shown. */
type Shown = (layer: PDFObject) => boolean;

function arrayAt(dict: PDFDict | undefined, key: string): PDFObject[] {
  const value = dict?.lookup(name(key));
  if (value === undefined) return [];
  return value instanceof PDFArray ? value.asArray() : [value];
}

/** The default configuration decides; the others and the automatic rules are dropped. */
function shownByDefault(properties: PDFDict | undefined): Shown {
  const config = properties?.lookupMaybe(name('D'), PDFDict);
  const offByDefault = config?.lookup(name('BaseState')) === name('OFF');
  const on = new Set(arrayAt(config, 'ON'));
  const off = new Set(arrayAt(config, 'OFF'));
  return (layer) => (offByDefault ? on.has(layer) : !off.has(layer));
}

/** A visibility expression: `[/And …]`, `[/Or …]` or `[/Not x]` over layers. */
function evaluate(document: PDFDocument, value: PDFObject, shown: Shown, depth: number): boolean {
  const object = document.context.lookup(value);
  if (!(object instanceof PDFArray)) return shown(value);
  if (depth > MAX_EXPRESSION_DEPTH || object.size() < 2) throw refused();
  const [operator, ...operands] = object.asArray();
  const results = operands.map((item) => evaluate(document, item, shown, depth + 1));
  if (operator === name('And')) return results.every(Boolean);
  if (operator === name('Or')) return results.some(Boolean);
  if (operator === name('Not') && results.length === 1) return results[0] !== true;
  throw refused();
}

/** Whether content that belongs to this membership of layers shows. */
function memberShown(document: PDFDocument, membership: PDFDict, shown: Shown): boolean {
  const expression = membership.get(name('VE'));
  if (expression !== undefined) return evaluate(document, expression, shown, 0);
  // One layer, or a list of them.
  const listed = membership.get(name('OCGs'));
  const target = listed === undefined ? undefined : document.context.lookup(listed);
  const layers =
    target instanceof PDFArray ? target.asArray() : listed === undefined ? [] : [listed];
  if (layers.length === 0) return true;
  const policy = membership.lookup(name('P'));
  if (policy === name('AllOn')) return layers.every(shown);
  if (policy === name('AnyOff')) return !layers.every(shown);
  if (policy === name('AllOff')) return !layers.some(shown);
  return layers.some(shown);
}

interface Found {
  readonly layers: Set<PDFRef>;
  /** Where a membership is used, so that it can be replaced. */
  readonly memberships: { holder: PDFDict; key: PDFName; membership: PDFDict }[];
}

/**
 * A layer that is listed is given its type where it names none: a viewer that asks for the type
 * would show what another hides.
 */
function typeListed(document: PDFDocument, layers: Iterable<PDFRef>): void {
  for (const layer of layers) {
    const dict = document.context.lookup(layer, PDFDict);
    const type = dict.lookup(name('Type'));
    if (type === undefined) dict.set(name('Type'), name('OCG'));
    else if (type !== name('OCG')) throw refused();
  }
}

/** The entries by which a viewer treats a dictionary as a layer or a rule about layers. */
const LAYER_ENTRIES = ['Usage', 'Intent', 'OCGs', 'VE'].map(name);

/**
 * A dictionary used as optional content must say that it is: viewers differ on one that does
 * not. A marked-content property may be any dictionary, so there only one that has the entries
 * of a layer is refused.
 */
function assertNoUntypedLayer(key: PDFName, dict: PDFDict): void {
  if (key !== name('OC') && key !== name('Properties')) return;
  const candidates =
    key === name('OC') ? [dict] : dict.values().map((value) => dict.context.lookup(value));
  for (const candidate of candidates) {
    if (!(candidate instanceof PDFDict)) continue;
    const type = candidate.lookup(name('Type'));
    if (type === name('OCG') || type === name('OCMD')) continue;
    if (key === name('OC') || LAYER_ENTRIES.some((entry) => candidate.has(entry))) throw refused();
  }
}

/** Looks through a dictionary and everything written inside it. */
function search(document: PDFDocument, object: PDFObject, found: Found): void {
  if (object instanceof PDFArray) {
    for (const item of object.asArray()) search(document, item, found);
    return;
  }
  const dict = object instanceof PDFStream ? object.dict : object;
  if (!(dict instanceof PDFDict)) return;
  for (const [key, value] of dict.entries()) {
    const target = document.context.lookup(value);
    if (target instanceof PDFDict) assertNoUntypedLayer(key, target);
    const type = target instanceof PDFDict ? target.lookup(name('Type')) : undefined;
    if (type === name('OCMD')) {
      found.memberships.push({ holder: dict, key, membership: target as PDFDict });
    } else if (type === name('OCG')) {
      // A layer is told apart by its reference; one written out in place has none.
      if (!(value instanceof PDFRef)) throw refused();
      found.layers.add(value);
    }
    if (!(value instanceof PDFRef)) search(document, value, found);
  }
}

/**
 * Returns how many layers of the file it opens with hidden; at least one when only a combination
 * of layers is hidden, so that the reviewer is still told that not all is shown.
 */
export function fixLayers(document: PDFDocument): number {
  const { context, catalog } = document;
  const properties = catalog.lookupMaybe(name('OCProperties'), PDFDict);
  const shown = shownByDefault(properties);
  const found: Found = { layers: new Set(), memberships: [] };
  for (const listed of arrayAt(properties, 'OCGs')) {
    if (listed instanceof PDFRef) found.layers.add(listed);
  }
  typeListed(document, found.layers);
  for (const [, object] of context.enumerateIndirectObjects()) search(document, object, found);
  if (found.layers.size === 0 && found.memberships.length === 0) {
    catalog.delete(name('OCProperties'));
    return 0;
  }

  // A membership becomes one of two plain layers, so that no viewer has to work it out.
  const standIns = new Map<boolean, PDFRef>();
  const standIn = (visible: boolean): PDFRef => {
    let ref = standIns.get(visible);
    if (ref === undefined) {
      const label = visible ? 'Combined layers shown' : 'Combined layers hidden';
      ref = context.register(context.obj({ Type: 'OCG', Name: PDFString.of(label) }));
      standIns.set(visible, ref);
    }
    return ref;
  };
  let combinationHidden = false;
  for (const { holder, key, membership } of found.memberships) {
    const visible = memberShown(document, membership, shown);
    combinationHidden ||= !visible;
    holder.set(key, standIn(visible));
  }

  const on: PDFRef[] = [];
  const off: PDFRef[] = [];
  for (const layer of found.layers) {
    const dict = context.lookup(layer, PDFDict);
    dict.delete(name('Usage'));
    dict.delete(name('Intent'));
    (shown(layer) ? on : off).push(layer);
  }
  const hidden = off.length;
  for (const [visible, ref] of standIns) (visible ? on : off).push(ref);
  const all = [...on, ...off];
  catalog.set(
    name('OCProperties'),
    context.obj({ OCGs: all, D: { ON: on, OFF: off, Locked: all } }),
  );
  return Math.max(hidden, combinationHidden ? 1 : 0);
}
