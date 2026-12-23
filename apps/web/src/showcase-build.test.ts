// @vitest-environment node
/** A production build holds nothing of the showcase: no code, no data, no words (rule 2). */
import { Buffer } from 'node:buffer';
import { resolve } from 'node:path';
import { build } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import { showcase } from '../vite-plugins/showcase';

const WEB = resolve(import.meta.dirname, '..');

/** Words only the showcase has: its own, and a company of the example data. */
const MARKS = ['Nothing here can be changed yet', 'Ironbark Contracting', 'Preview areas'];

async function marksInBuild(isDemo: boolean): Promise<readonly string[]> {
  const result = await build({
    root: WEB,
    configFile: false,
    mode: 'production',
    logLevel: 'silent',
    plugins: [
      showcase(isDemo),
      (await import('@vitejs/plugin-react')).default(),
      (await import('@tailwindcss/vite')).default(),
    ],
    // Unminified, so that amounts stand in the files as they are written in the data.
    build: { write: false, minify: false },
  });
  const text = [result]
    .flat()
    .flatMap((item) => ('output' in item ? item.output : []))
    .map((item) => (item.type === 'chunk' ? item.code : Buffer.from(item.source).toString('utf8')))
    .join('\n');
  return MARKS.filter((mark) => text.includes(mark));
}

describe('the showcase and the web build', () => {
  let production: readonly string[];
  let demo: readonly string[];
  beforeAll(async () => {
    production = await marksInBuild(false);
    demo = await marksInBuild(true);
  }, 180_000);

  it('is_in_a_demo_build', () => {
    expect(demo).toEqual(MARKS);
  });

  it('is_not_in_a_production_build', () => {
    expect(production).toEqual([]);
  });
});
