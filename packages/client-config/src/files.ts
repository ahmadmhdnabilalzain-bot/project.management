import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import type { ClientConfigIssue } from './errors.js';

/** Names in a directory, sorted; an absent directory is empty. */
export function listNames(path: string): string[] {
  try {
    return readdirSync(path).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** The text of `dir/file`, or undefined when there is no such file. */
export function readText(dir: string, file: string): string | undefined {
  try {
    return readFileSync(join(dir, file), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Reads and validates a JSON file. An absent file is undefined; a bad one adds to `issues`. */
export function readJson<Schema extends z.ZodType>(
  dir: string,
  file: string,
  schema: Schema,
  issues: ClientConfigIssue[],
): z.output<Schema> | undefined {
  const text = readText(dir, file);
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    issues.push({ file, problem: `is not valid JSON: ${(error as Error).message}` });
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
