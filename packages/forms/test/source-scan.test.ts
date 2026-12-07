import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Design §2.5.7 item 1: there is no eval, `new Function`, `vm`, dynamic import or require
 * anywhere in @pm/forms, and (§2.5.4) no clock or randomness. ESLint enforces the same, and
 * this test is the second, independent check that survives a changed lint config.
 */
const SRC = new URL('../src/', import.meta.url).pathname;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Removes comments and the contents of string literals, so words in prose do not count. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function codeOnly(source: string): string {
  return withoutComments(source)
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

const FORBIDDEN: readonly (readonly [string, RegExp])[] = [
  ['eval', /\beval\s*\(/],
  ['new Function', /\bnew\s+Function\b/],
  ['Function constructor call', /(^|[^.\w])Function\s*\(/],
  ['dynamic import', /\bimport\s*\(/],
  ['require', /\brequire\s*\(/],
  ['with statement', /\bwith\s*\(/],
  ['vm module', /\bvm\b/],
  ['process', /\bprocess\b/],
  ['globalThis', /\bglobalThis\b/],
  ['setTimeout', /\bset(Timeout|Interval|Immediate)\b/],
  ['clock', /\bDate\.now\b|\bnew\s+Date\b|\bperformance\.now\b/],
  ['randomness', /\bMath\.random\b|\bcrypto\.getRandomValues\b/],
  ['__proto__ access', /\.__proto__\b|\[\s*['"]__proto__['"]\s*\]/],
  [
    'prototype walk',
    /\bObject\.(getPrototypeOf|setPrototypeOf|defineProperty|assign\s*\(\s*[a-z]+\.prototype)\b/,
  ],
];

/** Import specifiers are strings, so this one pattern is matched with strings kept. */
const IMPORT_OF_BUILT_IN = /from\s+['"](node:|fs['"]|path['"]|vm['"]|child_process['"]|crypto['"])/;

const violations = (source: string): string[] => [
  ...FORBIDDEN.filter(([, pattern]) => pattern.test(codeOnly(source))).map(([name]) => name),
  ...(IMPORT_OF_BUILT_IN.test(withoutComments(source)) ? ['Node built-in import'] : []),
];

describe('source scan (design §2.5.7)', () => {
  const files = sourceFiles(SRC);

  it('finds the package source', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(files.map((file) => [file.slice(SRC.length), file] as const))(
    '%s has no forbidden construct',
    (_name, file) => {
      expect(violations(readFileSync(file, 'utf8'))).toEqual([]);
    },
  );

  it('the scanner itself catches each forbidden construct (it is not vacuous)', () => {
    const planted = [
      'eval("1")',
      'new Function("return 1")',
      'Function("return 1")()',
      'await import("fs")',
      'require("fs")',
      'with (a) { b }',
      "import vm from 'node:vm'",
      "import { x } from 'node:fs'",
      'process.exit(1)',
      'globalThis.x = 1',
      'setTimeout(f, 1)',
      'Date.now()',
      'new Date()',
      'Math.random()',
      'a.__proto__',
      'Object.getPrototypeOf(a)',
    ];
    for (const snippet of planted) expect(violations(snippet), snippet).not.toEqual([]);
  });

  it('ignores the same words in comments and strings', () => {
    expect(
      violations("// eval(x)\n/* new Function */ const s = 'process globalThis require(x)';"),
    ).toEqual([]);
  });
});
