// Initial-JavaScript budget for the web shell.
//
// "Initial JS" is everything the browser must download before the shell is
// interactive: the entry module plus its static (modulepreload) imports. Lazy
// chunks do not count. Sizes are gzip, which is what a CDN serves.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** 200 KB gzipped (decimal kilobytes: the stricter reading). */
export const INITIAL_JS_BUDGET_BYTES = 200_000;

/**
 * Local script and modulepreload URLs referenced by the built index.html.
 * @param {string} html
 * @returns {string[]}
 */
export function initialScriptUrls(html) {
  const urls = new Set();
  const scriptPattern = /<script\b[^>]*\bsrc="([^"]+\.js)"[^>]*>/g;
  const preloadPattern = /<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+\.js)"[^>]*>/g;
  for (const pattern of [scriptPattern, preloadPattern]) {
    for (const match of html.matchAll(pattern)) {
      if (match[1] && !/^[a-z]+:\/\//i.test(match[1])) urls.add(match[1]);
    }
  }
  return [...urls];
}

/**
 * @param {string} distDirectory
 * @returns {{ files: { url: string, gzipBytes: number }[], totalGzipBytes: number }}
 */
export function measureInitialJs(distDirectory) {
  const html = readFileSync(join(distDirectory, 'index.html'), 'utf8');
  const urls = initialScriptUrls(html);
  if (urls.length === 0) throw new Error(`No initial scripts found in ${join(distDirectory, 'index.html')}.`);
  const files = urls.map((url) => ({
    url,
    gzipBytes: gzipSync(readFileSync(join(distDirectory, url.replace(/^\//, '')))).length,
  }));
  return { files, totalGzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0) };
}

/**
 * @param {number} totalGzipBytes
 * @param {number} [budgetBytes]
 */
export function isWithinBudget(totalGzipBytes, budgetBytes = INITIAL_JS_BUDGET_BYTES) {
  return totalGzipBytes <= budgetBytes;
}
