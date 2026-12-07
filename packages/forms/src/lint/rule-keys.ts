import { RESERVED_KEYS } from '../dsl/keys.js';
import { LINT_CODES } from './codes.js';
import { issue, type LintIssue, type LintRule } from './types.js';

/** Design §2.6 item 2: keys are unique across the definition, not reserved, and options do not repeat. */
export const keyRule: LintRule = ({ definition, sites }) => {
  const issues: LintIssue[] = [];
  const seen = new Map<string, string>();

  const claim = (key: string, path: readonly (string | number)[]): void => {
    const where = path.join('.');
    const first = seen.get(key);
    if (first !== undefined) {
      issues.push(
        issue(LINT_CODES.keyDuplicate, path, `Key "${key}" is already used at ${first}`, {
          key,
          first,
        }),
      );
    } else {
      seen.set(key, where);
    }
    if (RESERVED_KEYS.has(key)) {
      issues.push(issue(LINT_CODES.keyReserved, path, `"${key}" is a reserved word`, { key }));
    }
  };

  definition.sections.forEach((section, sectionIndex) => {
    claim(section.key, ['sections', sectionIndex, 'key']);
    for (const site of sites.filter((candidate) => candidate.sectionIndex === sectionIndex)) {
      claim(site.field.key, [...site.path, 'key']);
      if (site.field.type === 'choice') issues.push(...optionIssues(site.field.options, site.path));
    }
  });
  return issues;
};

function optionIssues(
  options: readonly { readonly key: string }[],
  fieldPath: readonly (string | number)[],
): LintIssue[] {
  const issues: LintIssue[] = [];
  const seen = new Set<string>();
  options.forEach((option, index) => {
    if (seen.has(option.key)) {
      issues.push(
        issue(
          LINT_CODES.optionKeyDuplicate,
          [...fieldPath, 'options', index, 'key'],
          `Option key "${option.key}" is used twice`,
          {
            key: option.key,
          },
        ),
      );
    }
    seen.add(option.key);
  });
  return issues;
}
