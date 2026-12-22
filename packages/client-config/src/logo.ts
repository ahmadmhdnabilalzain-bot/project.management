import { readFileSync, statSync } from 'node:fs';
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
const TAG = /<\/?([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*\/?>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** The five built-in entities; anything else could spell a word the checks would not see. */
const UNKNOWN_ENTITY = /&(?!(amp|lt|gt|quot|apos);)/;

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

/** Why an SVG is refused, or undefined when it only draws. Strict: what it cannot read, it refuses. */
export function svgProblem(source: string): string | undefined {
  const body = source
    .replace(/^\uFEFF/, '')
    .replace(/^\s*<\?xml [^<>]*\?>/, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  if (!/^\s*<svg[\s>]/.test(body)) return 'is not an SVG file';
  if (UNKNOWN_ENTITY.test(body)) return 'uses a character entity';
  const elsewhere = body.replace(TAG, ' ');
  if (elsewhere.includes('<')) {
    return 'holds markup that is not allowed (a doctype, CDATA or a broken tag)';
  }
  for (const [, element = '', attributes = ''] of body.matchAll(TAG)) {
    if (!SVG_ELEMENTS.has(element.toLowerCase())) return `has the element "${element}"`;
    for (const [, name = '', double, single] of attributes.matchAll(ATTRIBUTE)) {
      const problem = attributeProblem(name, double ?? single ?? '');
      if (problem !== undefined) return problem;
    }
  }
  return undefined;
}

function fileProblem(path: string, extension: LogoFile['extension']): string | undefined {
  const { size } = statSync(path);
  if (size > LOGO_MAX_BYTES) return `is larger than ${String(LOGO_MAX_BYTES / 1024)} KB`;
  const content = readFileSync(path);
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
