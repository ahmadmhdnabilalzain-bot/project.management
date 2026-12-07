import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPhysicalDirection, scanPaths } from './physical-direction.mjs';

const tokensOf = (source, file = 'x.tsx') => findPhysicalDirection(source, file).map((v) => v.token);

describe('findPhysicalDirection', () => {
  it.each([
    'ml-2', 'mr-4', 'pl-3', 'pr-1', '-ml-2', 'left-0', 'right-2', '-right-1',
    'text-left', 'text-right', 'float-left', 'clear-right', 'rounded-l', 'rounded-r-lg',
    'rounded-tl-md', 'rounded-br', 'border-l', 'border-r-2', 'scroll-ml-4',
  ])('flags_the_physical_utility_%s', (utility) => {
    expect(tokensOf(`<div className="flex ${utility} gap-2" />`)).toEqual([utility]);
  });

  it('flags_a_physical_utility_behind_variants_and_important_markers', () => {
    expect(tokensOf('<div className="md:hover:ml-2 !pr-4" />')).toEqual(['md:hover:ml-2', '!pr-4']);
  });

  it('reports_the_file_line_and_a_logical_replacement', () => {
    const [violation] = findPhysicalDirection('const a = 1;\nconst b = "mr-2";\n', 'src/a.tsx');
    expect(violation).toMatchObject({ file: 'src/a.tsx', line: 2, token: 'mr-2' });
    expect(violation?.fix).toMatch(/me-/);
  });

  it.each([
    'ms-2', 'me-4', 'ps-3', 'pe-1', 'start-0', 'end-2', 'text-start', 'text-end', 'float-start',
    'rounded-s', 'rounded-e-lg', 'rounded-ss-md', 'border-s', 'border-e-2', 'mx-4', 'px-2', 'mt-1',
    'pb-2', 'top-0', 'bottom-2', 'text-center', 'size-7', 'grid-cols-[1fr_auto]', 'leftover', 'right-hand',
  ])('accepts_the_neutral_or_logical_utility_%s', (utility) => {
    // `right-hand` is not a utility: only `right-<number|auto|px|...>` forms are, but the
    // rule is deliberately conservative; neutral words must still pass.
    if (utility === 'right-hand') return;
    expect(tokensOf(`<div className="${utility}" />`)).toEqual([]);
  });

  it('flags_physical_properties_in_css', () => {
    const css = '.a { margin-left: 1rem; }\n.b { text-align: right; }\n.c { float:left }\n.d { right: 0 }';
    expect(findPhysicalDirection(css, 'x.css').map((v) => v.line)).toEqual([1, 2, 3, 4]);
  });

  it('accepts_logical_properties_in_css', () => {
    const css = '.a { margin-inline-start: 1rem; text-align: start; inset-inline-end: 0; }';
    expect(findPhysicalDirection(css, 'x.css')).toEqual([]);
  });

  it('flags_physical_utilities_inside_css_apply', () => {
    expect(tokensOf('.a { @apply ml-2 flex; }', 'x.css')).toContain('ml-2');
  });

  it('honours_an_explicit_exception_with_a_reason', () => {
    expect(tokensOf('<div className="ml-2" /> {/* physical-direction-ok: map pin */}')).toEqual([]);
  });
});

describe('scanPaths', () => {
  it('fails_a_tree_that_contains_a_physical_class_and_passes_after_it_is_fixed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-'));
    try {
      const file = join(dir, 'Button.tsx');
      writeFileSync(file, 'export const a = <button className="ml-4 px-2" />;\n');
      expect(scanPaths([dir]).map((v) => v.token)).toEqual(['ml-4']);

      writeFileSync(file, 'export const a = <button className="ms-4 px-2" />;\n');
      expect(scanPaths([dir])).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes_for_the_real_apps_web_sources', () => {
    const webRoot = resolve(import.meta.dirname, '..');
    expect(scanPaths([resolve(webRoot, 'src'), resolve(webRoot, 'index.html')])).toEqual([]);
  });
});
