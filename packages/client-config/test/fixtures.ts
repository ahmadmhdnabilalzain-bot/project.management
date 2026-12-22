import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { ClientConfigError, type MasterBranding } from '../src/index.js';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway client folder holding the given files (objects are written as JSON). */
export function folder(files: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'client-'));
  created.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    const raw = typeof content === 'string' || Buffer.isBuffer(content);
    writeFileSync(join(dir, name), raw ? content : JSON.stringify(content));
  }
  return dir;
}

/** Every problem the loader reports, as `file (key): problem`. */
export function problemsOf(load: () => unknown): string[] {
  try {
    load();
  } catch (error) {
    if (!(error instanceof ClientConfigError)) throw error;
    return error.issues.map(
      ({ file, key, problem }) => `${file}${key ? ` (${key})` : ''}: ${problem}`,
    );
  }
  return [];
}

/** A small master product: a few labels, one plural among them, and no colour pairs broken. */
export const master = (tokensCss: string): MasterBranding => ({
  tokensCss,
  labels: {
    en: {
      shop: {
        title: 'Shop',
        hello: 'Hello {{name}}',
        files_one: '{{count}} file',
        files_other: '{{count}} files',
      },
    },
    ar: {
      shop: {
        title: 'متجر',
        hello: 'مرحبا {{name}}',
        files_one: 'ملف {{count}}',
        files_two: 'ملفان {{count}}',
        files_other: '{{count}} ملف',
      },
    },
  },
});
