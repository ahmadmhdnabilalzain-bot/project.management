import type { FormField } from '../dsl/definition.js';
import { LINT_CODES } from './codes.js';
import { compareDecimals, decimalPlaces } from './decimal.js';
import { issue, type FieldSite, type LintIssue, type LintRule } from './types.js';

/**
 * Per-field consistency from design §2.6 items 7 to 9, plus the relations between a field's
 * own attributes (bounds, units, required flags) that the schema cannot express.
 */
export const fieldRule: LintRule = ({ definition, options, sites }) => {
  const issues: LintIssue[] = [];
  for (const site of sites) {
    issues.push(
      ...commonIssues(site, options.computedFieldsEnabled),
      ...typeIssues(site, options.catalogue.units),
    );
  }
  issues.push(...primaryLocationIssues(sites));
  definition.sections.forEach((section, sectionIndex) => {
    const { repeat } = section;
    if (repeat === undefined) return;
    const path = ['sections', sectionIndex, 'repeat'];
    if (repeat.min > repeat.max) {
      issues.push(
        bounds(
          [...path, 'min'],
          `Repeat minimum ${String(repeat.min)} is above its maximum ${String(repeat.max)}`,
        ),
      );
    }
    if (
      repeat.rowLabelField !== undefined &&
      !section.fields.some((field) => field.key === repeat.rowLabelField)
    ) {
      issues.push(
        issue(
          LINT_CODES.repeatRowLabelUnknown,
          [...path, 'rowLabelField'],
          `Row label field "${repeat.rowLabelField}" is not a field of section "${section.key}"`,
          { key: repeat.rowLabelField },
        ),
      );
    }
  });
  return issues;
};

const bounds = (path: readonly (string | number)[], message: string): LintIssue =>
  issue(LINT_CODES.boundsInvalid, path, message);

function commonIssues({ field, path }: FieldSite, computedFieldsEnabled: boolean): LintIssue[] {
  const issues: LintIssue[] = [];
  if (
    'sensitivity' in field &&
    field.sensitivity !== undefined &&
    field.sensitivity !== 'S0' &&
    field.sensitivity !== 'S1'
  ) {
    issues.push(
      issue(
        LINT_CODES.sensitivityNotAllowed,
        [...path, 'sensitivity'],
        `Sensitivity ${field.sensitivity} is not allowed: R1 forms hold S0 and S1 data only`,
        { sensitivity: field.sensitivity },
      ),
    );
  }
  if (field.type === 'computed' && !computedFieldsEnabled) {
    issues.push(
      issue(
        LINT_CODES.computedDisabled,
        path,
        `Computed fields are not enabled for publishing yet (field "${field.key}")`,
        {
          key: field.key,
        },
      ),
    );
  }
  if ('required' in field && field.required === true && field.requiredWhen !== undefined) {
    issues.push(
      issue(
        LINT_CODES.requiredConflict,
        [...path, 'requiredWhen'],
        `Field "${field.key}" is both always required and required when`,
        {
          key: field.key,
        },
      ),
    );
  }
  return issues;
}

function typeIssues(site: FieldSite, units: ReadonlySet<string>): LintIssue[] {
  const { field, path } = site;
  switch (field.type) {
    case 'number':
      return numberIssues(field, path, units);
    case 'date':
    case 'datetime':
      return field.min !== undefined && field.max !== undefined && field.min > field.max
        ? [bounds([...path, 'min'], `Minimum ${field.min} is after maximum ${field.max}`)]
        : [];
    case 'choice':
      return choiceIssues(field, path);
    case 'attachment':
      return attachmentIssues(field, path);
    case 'signature':
      return field.methods.includes('drawn') && !field.methods.includes('typed')
        ? [
            issue(
              LINT_CODES.signatureTypedRequired,
              [...path, 'methods'],
              'A signature that allows "drawn" must also allow "typed" (WCAG 2.2 SC 2.5.7)',
            ),
          ]
        : [];
    default:
      return [];
  }
}

function numberIssues(
  field: Extract<FormField, { type: 'number' }>,
  path: readonly (string | number)[],
  units: ReadonlySet<string>,
): LintIssue[] {
  const issues: LintIssue[] = [];
  if (field.unit !== undefined && !units.has(field.unit)) {
    issues.push(
      issue(
        LINT_CODES.unitUnknown,
        [...path, 'unit'],
        `Unit "${field.unit}" is not in the unit catalogue`,
        { unit: field.unit },
      ),
    );
  }
  if (
    field.min !== undefined &&
    field.max !== undefined &&
    compareDecimals(field.min, field.max) > 0
  ) {
    issues.push(bounds([...path, 'min'], `Minimum ${field.min} is above maximum ${field.max}`));
  }
  for (const name of ['min', 'max'] as const) {
    const value = field[name];
    if (value !== undefined && field.scale !== undefined && decimalPlaces(value) > field.scale) {
      issues.push(
        bounds(
          [...path, name],
          `${name} ${value} has more decimals than the scale ${String(field.scale)}`,
        ),
      );
    }
  }
  return issues;
}

function choiceIssues(
  field: Extract<FormField, { type: 'choice' }>,
  path: readonly (string | number)[],
): LintIssue[] {
  const { minSelected, maxSelected, multiple } = field;
  const issues: LintIssue[] = [];
  if ((minSelected !== undefined || maxSelected !== undefined) && multiple !== true) {
    issues.push(bounds(path, 'minSelected and maxSelected need "multiple": true'));
  }
  if (minSelected !== undefined && maxSelected !== undefined && minSelected > maxSelected) {
    issues.push(
      bounds(
        [...path, 'minSelected'],
        `minSelected ${String(minSelected)} is above maxSelected ${String(maxSelected)}`,
      ),
    );
  }
  if (maxSelected !== undefined && maxSelected > field.options.length) {
    issues.push(
      bounds(
        [...path, 'maxSelected'],
        `maxSelected ${String(maxSelected)} is above the ${String(field.options.length)} options`,
      ),
    );
  }
  return issues;
}

function attachmentIssues(
  field: Extract<FormField, { type: 'attachment' }>,
  path: readonly (string | number)[],
): LintIssue[] {
  const issues: LintIssue[] = [];
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
    issues.push(
      bounds([...path, 'min'], `min ${String(field.min)} is above max ${String(field.max)}`),
    );
  }
  if (field.requireGeotag === true && field.accept !== 'image') {
    issues.push(
      issue(
        LINT_CODES.geotagRequiresImage,
        [...path, 'requireGeotag'],
        'A geotagged attachment field must set "accept": "image"',
        {
          key: field.key,
        },
      ),
    );
  }
  return issues;
}

function primaryLocationIssues(sites: readonly FieldSite[]): LintIssue[] {
  const marked = sites.filter(
    ({ field }) => field.type === 'location' && field.primaryLocation === true,
  );
  return marked.slice(1).map((site) =>
    issue(
      LINT_CODES.primaryLocationMultiple,
      [...site.path, 'primaryLocation'],
      `Only one primary location is allowed; "${site.field.key}" is another`,
      {
        key: site.field.key,
      },
    ),
  );
}
