/**
 * The XML of a Project file as a small tree. No `DOCTYPE` is accepted, so there are no entities to
 * expand and nothing external to fetch.
 */
import { SaxesParser } from 'saxes';
import { ScheduleFileError } from '../errors.js';
import { FILE_LIMITS } from '../limits.js';

export interface XmlElement {
  readonly name: string;
  readonly children: XmlElement[];
  text: string;
}

export function readTree(text: string): XmlElement {
  const root: XmlElement = { name: '', children: [], text: '' };
  const open: XmlElement[] = [root];
  let count = 0;
  const parser = new SaxesParser();
  const top = (): XmlElement => open.at(-1) ?? root;
  parser.on('doctype', () => {
    throw new ScheduleFileError('FILE_UNSAFE', 'A document type declaration is not accepted.');
  });
  parser.on('opentag', (tag) => {
    count += 1;
    if (count > FILE_LIMITS.rows * 10 || open.length > FILE_LIMITS.depth) {
      throw new ScheduleFileError('FILE_TOO_LARGE', 'The file is too large or too deeply nested.');
    }
    const element: XmlElement = { name: tag.name, children: [], text: '' };
    top().children.push(element);
    open.push(element);
  });
  parser.on('text', (value) => {
    top().text += value;
  });
  parser.on('closetag', () => {
    open.pop();
  });
  parser.on('error', () => {
    // The parser's message quotes the file, which an error must not.
    throw new ScheduleFileError('FILE_MALFORMED', `The XML is not well formed.`);
  });
  parser.write(text).close();
  const [document] = root.children;
  if (document === undefined) {
    throw new ScheduleFileError('FILE_NOT_RECOGNISED', 'The file has no XML element.');
  }
  return document;
}

export const childrenOf = (element: XmlElement | undefined, name: string): XmlElement[] =>
  element?.children.filter((child) => child.name === name) ?? [];

export const child = (element: XmlElement | undefined, name: string): XmlElement | undefined =>
  element?.children.find((candidate) => candidate.name === name);

/** The text of a child, empty when there is none. */
export const value = (element: XmlElement | undefined, name: string): string =>
  child(element, name)?.text.trim() ?? '';
