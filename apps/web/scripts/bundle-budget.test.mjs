import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INITIAL_JS_BUDGET_BYTES, initialScriptUrls, isWithinBudget, measureInitialJs } from './bundle-budget.mjs';

const html = `<!doctype html><head>
<script type="module" crossorigin src="/assets/index-abc.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor-def.js">
<link rel="stylesheet" crossorigin href="/assets/index-ghi.css">
<script src="https://cdn.example.com/x.js"></script></head>`;

describe('initialScriptUrls', () => {
  it('lists_the_entry_script_and_modulepreloads_but_not_css_or_remote_scripts', () => {
    expect(initialScriptUrls(html)).toEqual(['/assets/index-abc.js', '/assets/vendor-def.js']);
  });
});

describe('isWithinBudget', () => {
  it('passes_at_the_budget_and_fails_one_byte_over', () => {
    expect(INITIAL_JS_BUDGET_BYTES).toBe(200_000);
    expect(isWithinBudget(INITIAL_JS_BUDGET_BYTES)).toBe(true);
    expect(isWithinBudget(INITIAL_JS_BUDGET_BYTES + 1)).toBe(false);
  });
});

describe('measureInitialJs', () => {
  it('sums_the_gzip_size_of_every_initial_script', () => {
    const dist = mkdtempSync(join(tmpdir(), 'dist-'));
    try {
      mkdirSync(join(dist, 'assets'));
      writeFileSync(join(dist, 'index.html'), html);
      writeFileSync(join(dist, 'assets', 'index-abc.js'), 'a'.repeat(5000));
      writeFileSync(join(dist, 'assets', 'vendor-def.js'), 'b'.repeat(5000));

      const result = measureInitialJs(dist);

      expect(result.files.map((f) => f.url)).toEqual(['/assets/index-abc.js', '/assets/vendor-def.js']);
      expect(result.totalGzipBytes).toBeGreaterThan(0);
      expect(result.totalGzipBytes).toBeLessThan(200);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('fails_loudly_when_the_build_has_no_initial_script', () => {
    const dist = mkdtempSync(join(tmpdir(), 'dist-'));
    try {
      writeFileSync(join(dist, 'index.html'), '<html></html>');
      expect(() => measureInitialJs(dist)).toThrow(/No initial scripts/);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
