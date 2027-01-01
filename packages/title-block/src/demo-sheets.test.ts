/**
 * The measurement: the example sheets of the repository against what their generator wrote on them
 * (`test-data/demo-sheets.json`). The sheets share one title block.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { readDocument } from './document.js';
import { FIELDS, type Proposals } from './types.js';

const SHEETS = fileURLToPath(new URL('../../../apps/api/demo-files/drawings/', import.meta.url));
const truth = JSON.parse(
  readFileSync(new URL('../test-data/demo-sheets.json', import.meta.url), 'utf8'),
) as Record<string, Record<(typeof FIELDS)[number], string>>;

async function read(file: string): Promise<Proposals> {
  const task = getDocument({
    data: new Uint8Array(readFileSync(`${SHEETS}${file}`)),
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const [first] = await readDocument(await task.promise);
    if (!first || !('fields' in first)) throw new Error(`${file} was not read`);
    return first.fields;
  } finally {
    await task.destroy();
  }
}

describe('the example sheets', () => {
  it('are read, every field certain and right', async () => {
    const files = readdirSync(SHEETS).filter((name) => name.endsWith('.pdf'));
    expect(files).toHaveLength(Object.keys(truth).length);
    const wrong: string[] = [];
    for (const file of files) {
      const fields = await read(file);
      const expected = truth[file.replace(/\.pdf$/, '')];
      for (const field of FIELDS) {
        const found = fields[field];
        if (found?.value !== expected?.[field] || found?.certainty !== 'certain') {
          wrong.push(`${file} ${field}: ${found?.certainty ?? 'absent'} ${found?.value ?? ''}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
