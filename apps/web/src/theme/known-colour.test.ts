import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** Utilities that take a colour token. One that names no token makes no CSS, and no error. */
const COLOUR_UTILITY =
  /^!?(?:text|bg|border(?:-[trblxyse])?|ring|ring-offset|outline|fill|stroke|divide|accent|caret|decoration|from|via|to)-[a-z][a-z0-9-]*(?:\/\d+)?!?$/;

/**
 * The class without its variants: what follows the last `:` outside brackets. Variants such as
 * `[&_a]:` or `data-[state=open]:` say when a colour applies, not which colour it is.
 */
const utilityOf = (word: string): string => word.split(/:(?![^[\]]*\])/).at(-1) ?? word;

/** The utilities of the real theme, so that "known" means "Tailwind makes CSS for it". */
async function theme() {
  const stylesheet = (path: string) => ({
    path,
    base: dirname(path),
    content: readFileSync(path, 'utf8'),
  });
  return compile('@import "tailwindcss"; @import "./tokens.css";', {
    base: join(src, 'styles'),
    loadStylesheet: (id, base) =>
      Promise.resolve(
        stylesheet(
          id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : join(base, id),
        ),
      ),
  });
}

/** Only the text of string and template literals: class names are written nowhere else. */
function classCandidates(source: string): string[] {
  const literals = source.match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? [];
  return literals.flatMap((literal) =>
    literal
      .slice(1, -1)
      .split(/\s+/)
      .map(utilityOf)
      .filter((utility) => COLOUR_UTILITY.test(utility)),
  );
}

async function unknown(candidates: readonly string[]): Promise<string[]> {
  const compiler = await theme();
  const empty = compiler.build([]);
  const missing: string[] = [];
  for (const candidate of candidates) {
    // A compiler that has seen a class keeps it, so each one is built against a fresh one.
    if ((await theme()).build([candidate]) === empty) missing.push(candidate);
  }
  return missing;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /(?<!\.test)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('colour classes', () => {
  it('tells_a_class_the_theme_has_no_colour_for', async () => {
    const source = `'text-critical text-danger hover:bg-nothing [&_a]:text-danger2 data-[state=open]:bg-none2 [&:hover]:border-gone'`;
    expect(await unknown(classCandidates(source))).toEqual([
      'text-danger',
      'bg-nothing',
      'text-danger2',
      'bg-none2',
      'border-gone',
    ]);
  });

  it('are_all_known_to_the_theme', async () => {
    const used = new Set(
      sources(src).flatMap((path) => classCandidates(readFileSync(path, 'utf8'))),
    );
    expect(used.size).toBeGreaterThan(20);

    expect(await unknown([...used])).toEqual([]);
  }, 60_000);
});
