/**
 * Where each element of a well-formed XML text begins and ends, so that one value can be replaced
 * and every other character stays. The text is latin1: one character is one byte of the file.
 */
import { SaxesParser } from 'saxes';
import { ScheduleFileError } from '../errors.js';

export interface Span {
  readonly name: string;
  readonly start: number;
  /** After the opening tag; equals `end` for a self-closing element. */
  readonly innerStart: number;
  innerEnd: number;
  end: number;
  readonly selfClosing: boolean;
  readonly children: Span[];
}

export function spans(xml: string): Span {
  const root: Span = {
    name: '',
    start: 0,
    innerStart: 0,
    innerEnd: xml.length,
    end: xml.length,
    selfClosing: false,
    children: [],
  };
  const open: Span[] = [root];
  const parser = new SaxesParser();
  let start = 0;
  parser.on('opentagstart', () => {
    start = xml.lastIndexOf('<', parser.position - 1);
  });
  parser.on('opentag', (tag) => {
    const at = parser.position;
    const span: Span = {
      name: tag.name,
      start,
      innerStart: at,
      innerEnd: at,
      end: at,
      selfClosing: tag.isSelfClosing,
      children: [],
    };
    open.at(-1)?.children.push(span);
    open.push(span);
  });
  parser.on('closetag', () => {
    const span = open.pop();
    if (span === undefined || span.selfClosing) return;
    span.innerEnd = xml.lastIndexOf('<', parser.position - 1);
    span.end = parser.position;
  });
  parser.write(xml).close();
  const [document] = root.children;
  if (document === undefined) {
    throw new ScheduleFileError('FILE_NOT_RECOGNISED', 'The file has no XML element.');
  }
  return document;
}

export const find = (span: Span | undefined, name: string): Span | undefined =>
  span?.children.find((child) => child.name === name);

export const all = (span: Span | undefined, name: string): Span[] =>
  span?.children.filter((child) => child.name === name) ?? [];

/** The raw text inside a child; for ids and codes, which are plain ASCII. */
export const raw = (xml: string, span: Span | undefined, name: string): string => {
  const child = find(span, name);
  return child === undefined ? '' : xml.slice(child.innerStart, child.innerEnd).trim();
};

export const splice = (text: string, from: number, to: number, insert: string): string =>
  text.slice(0, from) + insert + text.slice(to);

/** A value as XML. Anything beyond ASCII is a character reference, which every encoding holds. */
export const escape = (value: string): string =>
  value
    .replace(/[\p{Cc}\ufffe\uffff]+|\p{Cs}/gu, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[^ -~]/gu, (character) => `&#x${(character.codePointAt(0) ?? 32).toString(16)};`);

export interface Change {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** Applies changes that do not overlap in one pass over the text. */
export function splices(text: string, changes: readonly Change[]): string {
  // An insertion goes before a replacement at the same place, or the replaced text comes back.
  const ordered = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: string[] = [];
  let at = 0;
  for (const change of ordered) {
    out.push(text.slice(at, change.from), change.insert);
    at = change.to;
  }
  out.push(text.slice(at));
  return out.join('');
}

/** `span` of `text` holding `inner` in place of what it held. */
export const innerChange = (span: Span, inner: string): Change =>
  span.selfClosing
    ? { from: span.start, to: span.end, insert: `<${span.name}>${inner}</${span.name}>` }
    : { from: span.innerStart, to: span.innerEnd, insert: inner };

/**
 * What gives `parent` a child `name` holding `value`, which is XML already. A child it did not have
 * is put before the first child that `order` lists after it. A self-closing parent cannot be given
 * one this way.
 */
export function childChange(
  parent: Span,
  name: string,
  value: string,
  order: readonly string[] = [],
): Change {
  const written = `<${name}>${value}</${name}>`;
  const child = find(parent, name);
  if (child !== undefined) {
    return child.selfClosing
      ? { from: child.start, to: child.end, insert: written }
      : innerChange(child, value);
  }
  const after = new Set(order.slice(order.indexOf(name) + 1));
  const next = order.includes(name)
    ? parent.children.find((other) => after.has(other.name))
    : undefined;
  const at = next?.start ?? parent.innerEnd;
  return { from: at, to: at, insert: written };
}

/** `element` with its child `name` holding `value`. */
export function setChild(
  element: string,
  name: string,
  value: string,
  order: readonly string[] = [],
): string {
  const parsed = spans(element);
  if (parsed.selfClosing) {
    const opened = element.slice(0, parsed.end).replace(/\s*\/>$/, '>');
    return `${opened}<${name}>${value}</${name}></${parsed.name}>`;
  }
  return splices(element, [childChange(parsed, name, value, order)]);
}
