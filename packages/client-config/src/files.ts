import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import type { ClientConfigIssue } from './errors.js';

/** Files an operating system drops into folders. Ignored by name, never read. */
const IGNORED = new Set(['.DS_Store', 'Thumbs.db']);

const lstat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

/**
 * Names in a folder of the client folder, sorted, without ignored files and links (which
 * {@link checkTree} reports). Anything that is not a real folder is empty.
 */
export function listNames(path: string): string[] {
  if (lstat(path)?.isDirectory() !== true) return [];
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => !IGNORED.has(entry.name) && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort();
}

export function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** Refuses every symbolic link: the folder must hold what it shows, and nothing from outside. */
export function checkTree(dir: string, issues: ClientConfigIssue[], prefix = ''): void {
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      issues.push({ file: path, problem: 'is a symbolic link: put the file itself here' });
    } else if (entry.isDirectory()) {
      checkTree(dir, issues, path);
    }
  }
}

/** The bytes of `dir/file`; undefined when there is no such file. A folder there is reported. */
export function readBytes(
  dir: string,
  file: string,
  issues: ClientConfigIssue[],
): Buffer | undefined {
  const path = join(dir, file);
  const found = lstat(path);
  if (found === undefined || found.isSymbolicLink()) return undefined;
  if (!found.isFile()) {
    issues.push({ file, problem: 'is a folder, where a file is expected' });
    return undefined;
  }
  return readFileSync(path);
}

/** Strict UTF-8: a byte sequence that is not UTF-8 is an error, never a replacement character. */
export function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** The key path of a `__proto__` entry, which schema validation would silently drop. */
function protoKey(value: unknown, path: readonly string[] = []): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, child] of Object.entries(value)) {
    const found = key === '__proto__' ? [...path, key].join('.') : protoKey(child, [...path, key]);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Why JSON did not parse, by line only: the file's own text is never repeated. */
function jsonProblem(text: string, error: unknown): string {
  const position = /position (\d+)/.exec((error as Error).message)?.[1];
  if (position === undefined) return 'is not valid JSON';
  const line = text.slice(0, Number(position)).split('\n').length;
  return `is not valid JSON (line ${String(line)})`;
}

/** Reads and validates a JSON file. An absent file is undefined; a bad one adds to `issues`. */
export function readJson<Schema extends z.ZodType>(
  dir: string,
  file: string,
  schema: Schema,
  issues: ClientConfigIssue[],
): z.output<Schema> | undefined {
  const bytes = readBytes(dir, file, issues);
  if (bytes === undefined) return undefined;
  const text = decodeUtf8(bytes);
  if (text === undefined) {
    issues.push({ file, problem: 'is not saved as UTF-8' });
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    issues.push({ file, problem: jsonProblem(text, error) });
    return undefined;
  }
  const forbidden = protoKey(value);
  if (forbidden !== undefined) {
    issues.push({ file, key: forbidden, problem: 'is not a name that can be used' });
    return undefined;
  }
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const key = issue.path.map(String).join('.');
    issues.push({ file, ...(key === '' ? {} : { key }), problem: issue.message });
  }
  return undefined;
}
