import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClientConfigIssue } from './errors.js';
import { listNames } from './files.js';

/** The closed list of logo files: one for light pages and one for dark pages, PNG or SVG. */
export const LOGO_VARIANTS = ['logo-light', 'logo-dark'] as const;
export type LogoVariant = (typeof LOGO_VARIANTS)[number];
export const LOGO_MAX_BYTES = 200 * 1024;

export interface LogoFile {
  /** Relative to the client folder, for example `logo/logo-light.svg`. */
  readonly file: string;
  readonly extension: 'png' | 'svg';
}
export type ClientLogo = Readonly<Record<LogoVariant, LogoFile>>;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Drawing elements only: nothing that runs, loads, embeds or animates. */
const SVG_ELEMENTS = new Set(
  (
    'svg g path rect circle ellipse line polyline polygon defs lineargradient radialgradient ' +
    'stop clippath mask title desc text tspan use symbol'
  ).split(' '),
);
/** One whole tag, matched only where it starts (sticky). */
const TAG = /<\/?([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*\/?>/y;
/** The five built-in entities; anything else could spell a word the checks would not see. */
const UNKNOWN_ENTITY = /&(?!(amp|lt|gt|quot|apos);)/;

/**
 * The name and value of each attribute of a tag that {@link TAG} matched, so every `=` is followed
 * by a quoted value. Walked once, left to right.
 */
function attributesOf(source: string): [name: string, value: string][] {
  const found: [string, string][] = [];
  let at = 0;
  for (let equals = source.indexOf('=', at); equals !== -1; equals = source.indexOf('=', at)) {
    let open = equals + 1;
    while (source.charAt(open).trim() === '') open += 1;
    const close = source.indexOf(source.charAt(open), open + 1);
    found.push([source.slice(at, equals).trim(), source.slice(open + 1, close)]);
    at = close + 1;
  }
  return found;
}

function attributeProblem(name: string, value: string): string | undefined {
  const local = name.toLowerCase();
  if (local.startsWith('on')) return `has the event handler "${name}"`;
  if (local === 'href' || local === 'xlink:href') {
    return value.startsWith('#') ? undefined : 'links to something outside the file';
  }
  if (local.startsWith('xmlns')) return undefined;
  if (value.includes('\\')) return `uses an escape in "${name}"`;
  const loads = /url\(\s*(?!['"]?#)|@import|javascript:|expression\(/i;
  return loads.test(value) ? `loads something outside the file in "${name}"` : undefined;
}

const NOT_SVG = 'is not an SVG file';

function tagProblem([tag, element = '', attributes = '']: RegExpExecArray): string | undefined {
  if (UNKNOWN_ENTITY.test(tag)) return 'uses a character entity';
  if (!SVG_ELEMENTS.has(element.toLowerCase())) return `has the element "${element}"`;
  for (const [name, value] of attributesOf(attributes)) {
    const problem = attributeProblem(name, value);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/**
 * Why an SVG is refused, or undefined when it only draws. The file is read once, from the start:
 * text, comments and tags, and anything else is refused.
 */
export function svgProblem(source: string): string | undefined {
  const body = source.replace(/^\uFEFF/, '').replace(/^\s*<\?xml [^<>]*\?>/, '');
  let at = 0;
  let rootSeen = false;
  while (at < body.length) {
    const found = body.indexOf('<', at);
    const open = found === -1 ? body.length : found;
    const text = body.slice(at, open);
    if (!rootSeen && text.trim() !== '') return NOT_SVG;
    if (UNKNOWN_ENTITY.test(text)) return 'uses a character entity';
    if (found === -1) break;
    if (body.startsWith('<!--', open)) {
      const close = body.indexOf('-->', open + '<!--'.length);
      if (close === -1) return 'has a comment that is never closed';
      at = close + '-->'.length;
      continue;
    }
    TAG.lastIndex = open;
    const tag = TAG.exec(body);
    if (tag === null) {
      return 'holds markup that is not allowed (a doctype, CDATA or a broken tag)';
    }
    if (!rootSeen && !(tag[1] === 'svg' && !tag[0].startsWith('</'))) return NOT_SVG;
    rootSeen = true;
    const problem = tagProblem(tag);
    if (problem !== undefined) return problem;
    at = TAG.lastIndex;
  }
  return rootSeen ? undefined : NOT_SVG;
}

function fileProblem(path: string, extension: LogoFile['extension']): string | undefined {
  // Size is judged on the bytes that were read, not on an earlier look at the file.
  const content = readFileSync(path);
  if (content.length > LOGO_MAX_BYTES) {
    return `is larger than ${String(LOGO_MAX_BYTES / 1024)} KB`;
  }
  if (extension === 'svg') return svgProblem(content.toString('utf8'));
  return content.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
    ? undefined
    : 'is not a PNG file';
}

/** The client's logo, or null when the folder has none. Both variants or neither. */
export function readLogo(dir: string, issues: ClientConfigIssue[]): ClientLogo | null {
  const found: Partial<Record<LogoVariant, LogoFile>> = {};
  const names = listNames(join(dir, 'logo'));
  for (const name of names) {
    const file = `logo/${name}`;
    const match = /^(logo-light|logo-dark)\.(png|svg)$/.exec(name);
    if (match === null) {
      issues.push({ file, problem: 'only logo-light and logo-dark, as .png or .svg, belong here' });
      continue;
    }
    const [variant, extension] = [match[1] as LogoVariant, match[2] as LogoFile['extension']];
    if (found[variant] !== undefined) {
      issues.push({ file, problem: `there are two files for ${variant}: keep one` });
      continue;
    }
    found[variant] = { file, extension };
    const problem = fileProblem(join(dir, file), extension);
    if (problem !== undefined) issues.push({ file, problem });
  }
  if (names.length === 0) return null;
  const light = found['logo-light'];
  const dark = found['logo-dark'];
  if (light === undefined || dark === undefined) {
    issues.push({ file: 'logo', problem: 'needs both logo-light and logo-dark' });
    return null;
  }
  return { 'logo-light': light, 'logo-dark': dark };
}
