// @vitest-environment node
/**
 * The stages pages, built as the demo builds them: what every viewer downloads holds no bid, price
 * or estimate, and each guarded file holds only its own (L-049).
 */
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { showcase } from './showcase';

const WEB = fileURLToPath(new URL('..', import.meta.url));

interface Chunk {
  readonly fileName: string;
  readonly isEntry: boolean;
  readonly imports: readonly string[];
  readonly code: string;
  readonly moduleIds: readonly string[];
}

/** A figure is written `84000000` or, minified, `84e6`. */
const holds = (code: string, figure: number) =>
  code.includes(String(figure)) ||
  new RegExp(`\\b${String(figure / 100_000)}e5\\b|\\b${String(figure / 1_000_000)}e6\\b`).test(
    code,
  );
const PRICES = [84_000_000, 88_700_000];
const ESTIMATE_LINE = 30_200_000;

async function built(): Promise<readonly Chunk[]> {
  const result = await build({
    root: WEB,
    configFile: false,
    logLevel: 'silent',
    plugins: [showcase(true)],
    build: {
      write: false,
      minify: false,
      rolldownOptions: {
        input: `${WEB}src/features/showcase/stages/pages.ts`,
        preserveEntrySignatures: 'strict',
        // The split under test is the showcase's own data; libraries stay outside.
        external: (id: string) => /^[a-z@]/.test(id) && !id.startsWith('demo-seed:'),
      },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs.flatMap((one) =>
    'output' in one ? one.output.filter((each) => each.type === 'chunk') : [],
  );
}

describe('the tender data in the built files', () => {
  it('is_split_by_who_may_read_it', { timeout: 60_000 }, async () => {
    const chunks = await built();
    const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
    const reached = new Set<Chunk>();
    const walk = (chunk: Chunk | undefined) => {
      if (!chunk || reached.has(chunk)) return;
      reached.add(chunk);
      for (const name of chunk.imports) walk(byName.get(name));
    };
    for (const chunk of chunks.filter((each) => each.isEntry)) walk(chunk);
    const everyone = [...reached].map((chunk) => chunk.code).join('\n');
    const fileOf = (name: string) => {
      const found = chunks.find((chunk) => chunk.moduleIds.some((id) => id.endsWith(name)));
      if (!found) throw new Error(`No chunk holds ${name}`);
      expect(reached.has(found), `${name} is loaded by everyone`).toBe(false);
      return found.code;
    };

    expect(everyone).toContain('Ironbark Contracting LLC');
    for (const word of ['Dunemark', 'Wrenmoor']) expect(everyone).not.toContain(word);
    for (const figure of [...PRICES, ESTIMATE_LINE]) expect(holds(everyone, figure)).toBe(false);

    const price = fileOf('tender-price.yaml');
    expect(price).not.toContain('Dunemark');
    expect(holds(price, 84_000_000)).toBe(true);
    expect(holds(price, 88_700_000)).toBe(false);

    const evaluation = fileOf('tender-evaluation.yaml');
    expect(evaluation).toContain('Dunemark');
    expect(holds(evaluation, ESTIMATE_LINE)).toBe(false);

    const estimate = fileOf('tender-estimate.yaml');
    expect(holds(estimate, ESTIMATE_LINE)).toBe(true);
    expect(estimate).not.toContain('Dunemark');
  });
});
