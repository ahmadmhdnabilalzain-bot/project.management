import type { FormDefinition } from '../dsl/definition.js';
import { LINT_CODES } from './codes.js';
import { issue, type FieldSite, type LintIssue, type LintRule } from './types.js';

/**
 * Some host records keep each answer as their own row: a work inspection has yes, no or not
 * applicable for every line and nothing else. What such a host cannot honour is refused here,
 * because dropping it when the list is read would ask less than the author wrote.
 */
export const checklistHostRule: LintRule = ({ definition, options, sites }) => {
  const hosts = options.catalogue.checklistHosts;
  if (hosts === undefined) return [];
  const host = definition.bind.mode === 'embedded' ? definition.bind.host : undefined;
  const unbound = unboundIssues(definition, host, hosts);
  if (host === undefined || !hosts.has(host)) return unbound;
  return [...unbound, ...sectionIssues(definition), ...sites.flatMap(fieldIssues)];
};

/** A key kept for a host's lists on any other form would be passed over without a word. */
function unboundIssues(
  definition: FormDefinition,
  host: string | undefined,
  hosts: ReadonlyMap<string, string>,
): LintIssue[] {
  const claimed = [...hosts].find(([, prefix]) => definition.key.startsWith(prefix));
  if (claimed === undefined || claimed[0] === host) return [];
  const [expected, prefix] = claimed;
  return [
    issue(
      LINT_CODES.hostKeyUnbound,
      ['bind'],
      `A key starting "${prefix}" belongs to a list bound to "${expected}"`,
      { prefix, host: expected },
    ),
  ];
}

const condition = (path: readonly (string | number)[], setting: string): LintIssue =>
  issue(LINT_CODES.hostCondition, path, `This list cannot use "${setting}"`, { setting });

function sectionIssues(definition: FormDefinition): LintIssue[] {
  return definition.sections.flatMap((section, index) =>
    (['visibleWhen', 'repeat', 'rules'] as const)
      .filter((setting) => section[setting] !== undefined)
      .map((setting) => condition(['sections', index, setting], setting)),
  );
}

function fieldIssues({ field, path }: FieldSite): LintIssue[] {
  if (field.type !== 'check') {
    return [
      issue(
        LINT_CODES.hostFieldType,
        [...path, 'type'],
        `Field "${field.key}" is ${field.type}; this list takes check fields only`,
        { key: field.key, type: field.type },
      ),
    ];
  }
  const issues: LintIssue[] = (['requiredWhen', 'visibleWhen'] as const)
    .filter((setting) => field[setting] !== undefined)
    .map((setting) => condition([...path, setting], setting));
  const refused = [
    ...(field.passValue === 'no' ? ['passValue'] : []),
    ...(field.allowNa === false ? ['allowNa'] : []),
  ];
  for (const setting of refused) {
    issues.push(
      issue(
        LINT_CODES.hostCheckSetting,
        [...path, setting],
        `This list reads "yes" as passed and always offers "not applicable"`,
        { key: field.key, setting },
      ),
    );
  }
  return issues;
}
