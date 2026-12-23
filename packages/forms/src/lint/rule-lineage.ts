import type { FormDefinition } from '../dsl/definition.js';
import { LINT_CODES } from './codes.js';
import { collectSites } from './sites.js';
import { issue, type LintIssue, type LintRule } from './types.js';

/**
 * Design §2.4.1: a field key is its identity across versions. A later version may add, hide
 * or relabel fields but may not change a key's type, unit or shape, and an option may only be
 * retired, never removed. The caller passes every earlier version, retired ones included.
 */
export const lineageRule: LintRule = ({ definition, options }) => {
  const issues: LintIssue[] = [];
  const current = shapes(definition);
  for (const earlier of options.earlierVersions ?? []) {
    if (earlier.key !== definition.key) {
      issues.push(
        issue(
          LINT_CODES.lineageKeyMismatch,
          ['key'],
          `Earlier version belongs to "${earlier.key}", not "${definition.key}"`,
          {
            key: earlier.key,
          },
        ),
      );
      continue;
    }
    issues.push(...compare(earlier, current));
  }
  return issues;
};

interface Shape {
  readonly signature: string;
  readonly path: readonly (string | number)[];
  readonly optionKeys: ReadonlySet<string>;
}

/** What identifies a key's answer shape: field type, unit, multiplicity, result type and repetition. */
function shapes(definition: FormDefinition): Map<string, Shape> {
  const out = new Map<string, Shape>();
  definition.sections.forEach((section, sectionIndex) => {
    const repeat = section.repeat === undefined ? '' : '@repeat';
    out.set(section.key, {
      signature: `section${repeat}`,
      path: ['sections', sectionIndex, 'key'],
      optionKeys: new Set(),
    });
  });
  for (const site of collectSites(definition)) {
    const { field } = site;
    const repeat = site.section.repeat === undefined ? '' : '@repeat';
    let signature = `${field.type}${repeat}`;
    if (field.type === 'choice') signature += field.multiple === true ? ':multiple' : ':single';
    if (field.type === 'computed') signature += `:${field.result}`;
    // Reports add one key up across versions, so metres must not turn into millimetres under it.
    if (field.type === 'number' && field.unit !== undefined) signature += `[${field.unit}]`;
    const optionKeys = new Set(
      field.type === 'choice' ? field.options.map((option) => option.key) : [],
    );
    out.set(field.key, { signature, path: [...site.path, 'key'], optionKeys });
  }
  return out;
}

function compare(earlier: FormDefinition, current: ReadonlyMap<string, Shape>): LintIssue[] {
  const issues: LintIssue[] = [];
  for (const [key, was] of shapes(earlier)) {
    const now = current.get(key);
    if (now === undefined) continue;
    if (now.signature !== was.signature) {
      issues.push(
        issue(
          LINT_CODES.lineageTypeChanged,
          now.path,
          `Key "${key}" was ${was.signature} and is now ${now.signature}: a changed type needs a new key`,
          { key, was: was.signature, now: now.signature },
        ),
      );
      continue;
    }
    for (const optionKey of was.optionKeys) {
      if (!now.optionKeys.has(optionKey)) {
        issues.push(
          issue(
            LINT_CODES.lineageOptionRemoved,
            now.path,
            `Option "${optionKey}" of "${key}" was removed: mark it retired instead`,
            { key, option: optionKey },
          ),
        );
      }
    }
  }
  return issues;
}
