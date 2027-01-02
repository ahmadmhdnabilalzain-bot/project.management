import { LINT_CODES, type LintCode, type LintOptions } from '../src/index.js';
import { label, type LintCase } from './lint.cases.helpers.js';
import { OPTIONS, type JsonObject } from './support.js';

/** A host that holds each answer as its own row: it can ask checks and nothing else. */
export const ROW_HOST_OPTIONS: LintOptions = {
  ...OPTIONS,
  catalogue: { ...OPTIONS.catalogue, checklistHosts: new Map([['wir', 'quality.wir.']]) },
};

export const hostList = (change?: (definition: JsonObject) => void): JsonObject => {
  const definition: JsonObject = {
    schema: 1,
    key: 'quality.wir.civil',
    title: label('List'),
    kind: 'checklist',
    bind: { mode: 'embedded', host: 'wir', slots: ['requester', 'inspector'] },
    audience: { parties: ['contractor'] },
    sections: [
      {
        key: 'checks',
        title: label('Checks'),
        fields: [
          { key: 'cover', type: 'check', label: label('Cover'), required: true },
          { key: 'spacing', type: 'check', label: label('Spacing'), allowNa: true },
        ],
      },
    ],
  };
  change?.(definition);
  return definition;
};

const first = <T>(items: readonly T[], index = 0): T => {
  const found = items[index];
  if (found === undefined) throw new Error('The list under test has no such entry');
  return found;
};
const section = (definition: JsonObject) => first(definition.sections as JsonObject[]);
const field = (definition: JsonObject, index: number) =>
  first(section(definition).fields as JsonObject[], index);

const broken = (
  code: LintCode,
  name: string,
  path: readonly (string | number)[],
  change: (definition: JsonObject) => void,
): LintCase => ({
  code,
  name,
  path,
  build: () => ({ input: hostList(change), options: ROW_HOST_OPTIONS }),
});

const FIELD = ['sections', 0, 'fields', 1] as const;

export const HOST_CASES: readonly LintCase[] = [
  broken(
    LINT_CODES.hostFieldType,
    'a text field in an inspection list',
    [...FIELD, 'type'],
    (d) => {
      (section(d).fields as JsonObject[])[1] = { key: 'note', type: 'text', label: label('Note') };
    },
  ),
  broken(
    LINT_CODES.hostCondition,
    'a field required on a condition',
    [...FIELD, 'requiredWhen'],
    (d) => {
      field(d, 1).requiredWhen = "cover == 'no'";
    },
  ),
  broken(
    LINT_CODES.hostCondition,
    'a field shown on a condition',
    [...FIELD, 'visibleWhen'],
    (d) => {
      field(d, 1).visibleWhen = "cover == 'no'";
    },
  ),
  broken(LINT_CODES.hostCondition, 'a section that repeats', ['sections', 0, 'repeat'], (d) => {
    section(d).repeat = { min: 1, max: 3 };
  }),
  broken(
    LINT_CODES.hostCondition,
    'a rule across the fields of a section',
    ['sections', 0, 'rules'],
    (d) => {
      section(d).rules = [{ expr: "cover == 'yes'", message: label('Check the cover') }];
    },
  ),
  broken(LINT_CODES.hostCheckSetting, 'a check that “no” passes', [...FIELD, 'passValue'], (d) => {
    field(d, 1)['passValue'] = 'no';
  }),
  broken(
    LINT_CODES.hostCheckSetting,
    'a check that refuses “not applicable”',
    [...FIELD, 'allowNa'],
    (d) => {
      field(d, 1)['allowNa'] = false;
    },
  ),
  broken(
    LINT_CODES.hostKeyUnbound,
    'an inspection list’s key on a form of its own',
    ['bind'],
    (d) => {
      d.bind = { mode: 'standalone' };
    },
  ),
];
