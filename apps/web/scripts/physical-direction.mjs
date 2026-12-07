// Detects physical-direction CSS/Tailwind usage that breaks right-to-left layouts.
//
// The web app is bilingual (English LTR, Arabic RTL), so every spacing, alignment,
// position and radius must use a LOGICAL utility (ms/me/ps/pe/start/end/text-start/
// text-end/rounded-s|e/border-s|e) that mirrors with <html dir>.
//
// Escape hatch for a deliberate exception (e.g. a map or a chart axis that must not
// mirror): put `physical-direction-ok: <reason>` on the same line.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const SCANNED_EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.html']);
const ALLOW_MARKER = 'physical-direction-ok:';

/** Tailwind utilities (after variants and `!`/`-` prefixes are stripped) that are physical. */
const UTILITY_RULES = [
  { pattern: /^-?[mp][lr]-/, fix: 'use ms-*/me-* (margin) or ps-*/pe-* (padding)' },
  { pattern: /^-?scroll-[mp][lr]-/, fix: 'use scroll-ms/me-* or scroll-ps/pe-*' },
  { pattern: /^-?(left|right)-/, fix: 'use start-*/end-*' },
  { pattern: /^text-(left|right)$/, fix: 'use text-start/text-end' },
  { pattern: /^(float|clear)-(left|right)$/, fix: 'use float-start/end, clear-start/end' },
  { pattern: /^rounded-(l|r|tl|tr|bl|br)(-|$)/, fix: 'use rounded-s|e|ss|se|es|ee' },
  { pattern: /^border-(l|r)(-|$)/, fix: 'use border-s-*/border-e-*' },
  { pattern: /^origin-(left|right)/, fix: 'use origin-start/end only where mirroring is intended, or mark as an exception' },
];

/** Raw CSS properties/values that are physical. */
const CSS_RULES = [
  { pattern: /(?:^|[\s;{])(margin|padding)-(left|right)\s*:/, fix: 'use margin-inline-*/padding-inline-*' },
  { pattern: /(?:^|[\s;{])border-(left|right)(-[a-z]+)?\s*:/, fix: 'use border-inline-start/end' },
  { pattern: /(?:^|[\s;{])(left|right)\s*:/, fix: 'use inset-inline-start/end' },
  { pattern: /(?:^|[\s;{])text-align\s*:\s*(left|right)\b/, fix: 'use text-align: start|end' },
  { pattern: /(?:^|[\s;{])(float|clear)\s*:\s*(left|right)\b/, fix: 'use inline-start/inline-end' },
  { pattern: /(?:^|[\s;{])border-(top|bottom)-(left|right)-radius\s*:/, fix: 'use border-start-start-radius etc.' },
];

/**
 * @typedef {{ file: string, line: number, token: string, fix: string }} Violation
 */

function stripVariants(token) {
  // `md:hover:ml-2` -> `ml-2`; arbitrary variants like `[&>*]:ml-2` end at the last top-level colon.
  const lastColon = token.lastIndexOf(':');
  const base = lastColon === -1 ? token : token.slice(lastColon + 1);
  return base.replace(/^!/, '').replace(/!$/, '');
}

/**
 * @param {string} source file contents
 * @param {string} file label used in the report
 * @returns {Violation[]}
 */
export function findPhysicalDirection(source, file = '<input>') {
  const isCss = file.endsWith('.css');
  /** @type {Violation[]} */
  const violations = [];
  source.split('\n').forEach((text, index) => {
    if (text.includes(ALLOW_MARKER)) return;
    const line = index + 1;
    for (const rule of CSS_RULES) {
      const match = rule.pattern.exec(text);
      if (match) violations.push({ file, line, token: match[0].trim(), fix: rule.fix });
    }
    if (isCss && !text.includes('@apply')) return;
    for (const raw of text.split(/[\s"'`{}()<>=,;]+/)) {
      if (raw === '') continue;
      const token = stripVariants(raw);
      const rule = UTILITY_RULES.find((candidate) => candidate.pattern.test(token));
      if (rule) violations.push({ file, line, token: raw, fix: rule.fix });
    }
  });
  return violations;
}

function* walk(directory) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (SCANNED_EXTENSIONS.has(extname(path))) yield path;
  }
}

/**
 * @param {string[]} roots directories or files to scan
 * @returns {Violation[]}
 */
export function scanPaths(roots) {
  /** @type {Violation[]} */
  const violations = [];
  for (const root of roots) {
    const files = statSync(root).isDirectory() ? [...walk(root)] : [root];
    for (const file of files) {
      violations.push(...findPhysicalDirection(readFileSync(file, 'utf8'), relative(process.cwd(), file)));
    }
  }
  return violations;
}

export function formatViolations(violations) {
  return violations
    .map((v) => `${v.file}:${String(v.line)}  "${v.token}"  -> ${v.fix}`)
    .join('\n');
}
