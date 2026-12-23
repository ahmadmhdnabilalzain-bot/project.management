// @vitest-environment node
/**
 * In the built files, a claim amount or a subcontract sum stands only in a contractor's own file:
 * nothing a developer's or a consultant's page loads holds one (L-062, L-055).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { showcase } from '../vite-plugins/showcase';

const WEB = resolve(import.meta.dirname, '..');
const DATA = resolve(WEB, 'src/features/showcase/money/data');

interface ContractorFile {
  readonly claim_amounts: readonly { gross_aed: number; net_aed: number }[];
  readonly subcontracts: readonly { amount_aed: number }[];
}

const secrets = (name: string): readonly number[] => {
  const file = parse(readFileSync(resolve(DATA, `${name}.yaml`), 'utf8')) as ContractorFile;
  return [
    ...file.claim_amounts.flatMap((claim) => [claim.gross_aed, claim.net_aed]),
    ...file.subcontracts.map((sub) => sub.amount_aed),
  ];
};

/** Every number a built file writes, by value: the minifier's `42e5` is 4200000. */
const numbersIn = (code: string): ReadonlySet<number> =>
  new Set(
    [...code.matchAll(/(?<![\w.])\d+(?:_\d+)*(?:\.\d+)?(?:e\+?\d+)?(?![\w.])/g)].map(([written]) =>
      Number(written.replaceAll('_', '')),
    ),
  );

const holds = (code: string, amount: number): boolean => numbersIn(code).has(amount);

describe('the built money files', () => {
  it('keep_claim_amounts_and_subcontract_sums_in_the_contractors_own', async () => {
    const result = await build({
      root: WEB,
      configFile: false,
      mode: 'production',
      logLevel: 'silent',
      plugins: [
        showcase(true),
        (await import('@vitejs/plugin-react')).default(),
        (await import('@tailwindcss/vite')).default(),
      ],
      build: { write: false, minify: false },
    });
    const chunks = [result]
      .flat()
      .flatMap((item) => ('output' in item ? item.output : []))
      .filter((item) => item.type === 'chunk');
    const own = (ids: readonly string[]) =>
      ids.some((id) => /money\/data\/(gc-ironbark|mep-palmcool)\.yaml$/.test(id));
    const amounts = [...secrets('gc-ironbark'), ...secrets('mep-palmcool')];
    const leaking = chunks
      .filter(
        (chunk) =>
          !own(chunk.moduleIds) && chunk.moduleIds.some((id) => id.includes('showcase/money')),
      )
      .flatMap((chunk) =>
        amounts.filter((a) => holds(chunk.code, a)).map((a) => `${chunk.fileName}: ${String(a)}`),
      );

    // The check sees the amounts where they belong.
    const theirs = chunks.filter((chunk) => own(chunk.moduleIds));
    expect(theirs.length).toBeGreaterThan(0);
    expect(amounts.filter((a) => !theirs.some((chunk) => holds(chunk.code, a)))).toEqual([]);
    expect(leaking).toEqual([]);
    for (const chunk of chunks.filter((c) => !own(c.moduleIds))) {
      expect(chunk.imports.filter((name) => theirs.some((t) => t.fileName === name))).toEqual([]);
    }
  }, 180_000);
});
