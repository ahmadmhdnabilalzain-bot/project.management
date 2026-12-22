import { join } from 'node:path';
import type { ClientConfigIssue } from './errors.js';
import { listNames, readBytes } from './files.js';
import { svgProblem } from './svg.js';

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

function fileProblem(content: Buffer, extension: LogoFile['extension']): string | undefined {
  if (content.length > LOGO_MAX_BYTES) {
    return `is larger than ${String(LOGO_MAX_BYTES / 1024)} KB`;
  }
  if (extension === 'svg') return svgProblem(content);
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
    const content = readBytes(dir, file, issues);
    const problem = content === undefined ? undefined : fileProblem(content, extension);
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
