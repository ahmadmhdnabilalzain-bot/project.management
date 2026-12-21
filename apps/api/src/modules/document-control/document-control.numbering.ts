/**
 * How the sequence of a record type is scoped (design 02 §2.2, spec 01 §4.2):
 * per project and type, per project, type and discipline, or per originating organisation.
 */
export type NumberingScope = 'project_type' | 'project_type_discipline' | 'originator_org';

export interface RecordTypeRegistration {
  /** The record type, as design 02 §2.2 names it. */
  readonly recordType: string;
  /** The series code `NumberingService.allocateNumber` takes (2 to 10 upper-case letters and digits). */
  readonly series: string;
  /** The default pattern of design 02 §2.2, kept as data. The service's fixed format ignores it today (see below). */
  readonly defaultPattern: string;
  readonly scope: NumberingScope;
}

/**
 * The record types document control numbers, with the defaults of design 02 §2.2. The platform
 * service takes only a `series` and formats `<SERIES>-<PROJECT>-<seq>`; it has no pattern or
 * scope registration yet, so `defaultPattern` and `scope` are carried here as data for the day it
 * has. Each `series` is the prefix of the default pattern. `drawing` has no fixed prefix in its
 * pattern, so `DWG` (the submittal kind code of design 02 §2.5.1) is used, and `submittal` runs one
 * series `SUB` because the per-kind `{TYPE}` part cannot be expressed in a series. Both are open
 * questions for the leader (see the PR description).
 */
export const DOCUMENT_CONTROL_RECORD_TYPES: readonly RecordTypeRegistration[] = [
  {
    recordType: 'drawing',
    series: 'DWG',
    defaultPattern: '{PROJ}-{ORG}-{DISC}-{TYPE}-{SEQ:4}',
    scope: 'project_type_discipline',
  },
  {
    recordType: 'submittal',
    series: 'SUB',
    defaultPattern: 'SUB-{PROJ}-{TYPE}-{SEQ:4}',
    scope: 'project_type',
  },
  { recordType: 'rfi', series: 'RFI', defaultPattern: 'RFI-{PROJ}-{SEQ:4}', scope: 'project_type' },
  {
    recordType: 'transmittal',
    series: 'TMT',
    defaultPattern: 'TMT-{PROJ}-{SEQ:4}',
    scope: 'project_type',
  },
  {
    recordType: 'letter',
    series: 'LTR',
    defaultPattern: 'LTR-{PROJ}-{ORG}-{SEQ:4}',
    scope: 'originator_org',
  },
  {
    recordType: 'instruction_ei',
    series: 'EI',
    defaultPattern: 'EI-{PROJ}-{SEQ:4}',
    scope: 'project_type',
  },
  {
    recordType: 'instruction_ai',
    series: 'AI',
    defaultPattern: 'AI-{PROJ}-{SEQ:4}',
    scope: 'project_type',
  },
  {
    recordType: 'site_memo',
    series: 'MEMO',
    defaultPattern: 'MEMO-{PROJ}-{SEQ:4}',
    scope: 'project_type',
  },
  {
    recordType: 'permit',
    series: 'PRM',
    defaultPattern: 'PRM-{PROJ}-{SEQ:4}',
    scope: 'project_type',
  },
  { recordType: 'pin', series: 'PIN', defaultPattern: 'PIN-{PROJ}-{SEQ:4}', scope: 'project_type' },
];

/** The series code of a registered record type. Throws for a type that is not registered. */
export function seriesOf(recordType: string): string {
  const found = DOCUMENT_CONTROL_RECORD_TYPES.find((entry) => entry.recordType === recordType);
  if (!found) throw new Error(`Document control has no registered record type "${recordType}".`);
  return found.series;
}
