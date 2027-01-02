import type { AmendDsrRequest, DsrAmendmentChange } from '@pm/contracts';
import {
  HOURS_OVER_DAY,
  hindranceFault,
  isWithinDay,
  scanForMoney,
  visitorFault,
} from '@pm/contracts';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type {
  BlockerLinkRow,
  EquipmentLineRow,
  HindranceRow,
  NoteRow,
  ReportFamily,
  SectionRow,
  VisitorRow,
  WorkLineRow,
} from './report.repository.js';
import { ReportNotFoundError } from './report.errors.js';

type Value = DsrAmendmentChange['after'];
type Target = DsrAmendmentChange['target'];

const refuse = (path: string, message: string): never => {
  throw new RequestValidationError([{ path, message }]);
};

/** What a value says today: the last correction of it, else what was locked. */
function current(
  family: ReportFamily,
  target: Target,
  id: string,
  field: string,
  locked: Value,
): Value {
  const earlier = family.amendments
    .flatMap((amendment) => amendment.changes)
    .findLast((one) => one.target === target && one.id === id && one.field === field);
  return earlier === undefined ? locked : earlier.after;
}

/** The fields given that differ from what stands, for one record. */
function differing(
  family: ReportFamily,
  target: Target,
  record: Readonly<Record<string, unknown>> & { readonly id: string },
  given: Readonly<Record<string, Value | undefined>>,
): DsrAmendmentChange[] {
  return Object.entries(given).flatMap(([field, after]) => {
    if (after === undefined) return [];
    const locked = (record[field] ?? null) as Value;
    const before = current(family, target, record.id, field, locked);
    return before === after ? [] : [{ target, id: record.id, field, before, after }];
  });
}

/** The record as it reads once the changes are applied, to hold it to the rules of a new one. */
const standing =
  <R extends { readonly id: string }>(
    family: ReportFamily,
    target: Target,
    record: R,
    changes: readonly DsrAmendmentChange[],
  ) =>
  (field: keyof R & string): Value => {
    const next = changes.find(
      (one) => one.target === target && one.id === record.id && one.field === field,
    );
    return next === undefined
      ? current(family, target, record.id, field, (record[field] ?? null) as Value)
      : next.after;
  };

function headerChanges(family: ReportFamily, header: NonNullable<AmendDsrRequest['header']>) {
  const report = family.report;
  const changes = differing(family, 'report', report, header);
  const now = standing(family, 'report', report, changes);
  if (now('siteStatus') !== 'working' && now('stopReason') === null) {
    refuse('body.header.stopReason', 'a site that did not work fully has a reason');
  }
  return changes;
}

function lineChanges(
  family: ReportFamily,
  line: WorkLineRow,
  { lineId: _line, ...given }: NonNullable<AmendDsrRequest['workLines']>[number],
) {
  const changes = differing(family, 'work_line', line, given);
  const now = standing(family, 'work_line', line, changes);
  const [quantity, uom] = [now('quantityDone'), now('uom')];
  if ((quantity === null) !== (uom === null)) refuse('body.workLines', 'a quantity has a unit');
  if (uom !== null && !scanForMoney(`${String(quantity)} ${String(uom)}`).clean) {
    refuse('body.workLines', 'a unit of work, not of money');
  }
  return changes;
}

function equipmentChanges(
  family: ReportFamily,
  line: EquipmentLineRow,
  { lineId: _line, ...given }: NonNullable<AmendDsrRequest['equipmentLines']>[number],
) {
  const changes = differing(family, 'equipment_line', line, given);
  const now = standing(family, 'equipment_line', line, changes);
  const within = isWithinDay({
    quantity: Number(now('quantity')),
    hoursWorking: Number(now('hoursWorking')),
    hoursIdle: Number(now('hoursIdle')),
    hoursBreakdown: Number(now('hoursBreakdown')),
  });
  if (!within) refuse('body.equipmentLines', HOURS_OVER_DAY);
  return changes;
}

/** A time as the record writes it, so that the same instant written another way is no change. */
const asRead = (time: string | undefined) =>
  time === undefined ? undefined : new Date(time).toISOString();

function hindranceChanges(
  family: ReportFamily,
  row: HindranceRow,
  { hindranceId: _one, ...given }: NonNullable<AmendDsrRequest['hindrances']>[number],
) {
  // Compared and recorded as the text a reader sees.
  const record = {
    ...row,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt?.toISOString() ?? null,
  };
  const changes = differing(family, 'hindrance', record, {
    ...given,
    startAt: asRead(given.startAt),
    // `null` takes the end away.
    endAt: given.endAt === null ? null : asRead(given.endAt),
  });
  const now = standing(family, 'hindrance', record, changes);
  const fault = hindranceFault({
    category: String(now('category')),
    causeClass: String(now('causeClass')),
    neutralCause: now('neutralCause') as string | null,
    causeAuthorityKind: now('causeAuthorityKind') as string | null,
    weatherEvent: now('weatherEvent') as string | null,
    hoursLost: now('hoursLost') as number | null,
    startAt: String(now('startAt')),
    endAt: now('endAt') as string | null,
  });
  if (fault !== null) refuse(`body.hindrances.${fault.field}`, fault.message);
  return changes;
}

function noteChanges(
  family: ReportFamily,
  row: NoteRow,
  { noteId: _one, ...given }: NonNullable<AmendDsrRequest['notes']>[number],
) {
  return differing(family, 'note', row, given);
}

function visitorChanges(
  family: ReportFamily,
  row: VisitorRow,
  { visitorId: _one, ...given }: NonNullable<AmendDsrRequest['visitors']>[number],
) {
  // Compared and recorded as the text a reader sees.
  const record = {
    ...row,
    timeIn: row.timeIn.toISOString(),
    timeOut: row.timeOut?.toISOString() ?? null,
  };
  const changes = differing(family, 'visitor', record, {
    ...given,
    timeIn: asRead(given.timeIn),
    // `null` takes the time of leaving away.
    timeOut: given.timeOut === null ? null : asRead(given.timeOut),
  });
  const now = standing(family, 'visitor', record, changes);
  const fault = visitorFault({
    timeIn: String(now('timeIn')),
    timeOut: now('timeOut') as string | null,
  });
  if (fault !== null) refuse(`body.visitors.${fault.field}`, fault.message);
  return changes;
}

function linkChanges(
  family: ReportFamily,
  row: BlockerLinkRow,
  { linkId: _one, ...given }: NonNullable<AmendDsrRequest['blockerLinks']>[number],
) {
  return differing(family, 'blocker_link', row, given);
}

/** The line of this section the amendment names. */
function lineOf<L extends { id: string; sectionId: string }>(
  lines: readonly L[],
  section: SectionRow,
  lineId: string,
): L {
  const line = lines.find((one) => one.id === lineId && one.sectionId === section.id);
  if (line === undefined) throw new ReportNotFoundError();
  return line;
}

/**
 * What an amendment would record, against what stands now. The section is the caller's own; only
 * the compiling company's section speaks for the header.
 */
export function amendmentChanges(
  family: ReportFamily,
  section: SectionRow,
  { header, section: ofSection, workLines = [], equipmentLines = [], ...rest }: AmendDsrRequest,
): DsrAmendmentChange[] {
  const changes = [
    ...(header === undefined ? [] : headerChanges(family, header)),
    ...(ofSection === undefined ? [] : differing(family, 'section', section, ofSection)),
    ...workLines.flatMap((given) =>
      lineChanges(family, lineOf(family.workLines, section, given.lineId), given),
    ),
    ...equipmentLines.flatMap((given) =>
      equipmentChanges(family, lineOf(family.equipmentLines, section, given.lineId), given),
    ),
    ...(rest.hindrances ?? []).flatMap((given) =>
      hindranceChanges(family, lineOf(family.hindrances, section, given.hindranceId), given),
    ),
    ...(rest.notes ?? []).flatMap((given) =>
      noteChanges(family, lineOf(family.notes, section, given.noteId), given),
    ),
    ...(rest.visitors ?? []).flatMap((given) =>
      visitorChanges(family, lineOf(family.visitors, section, given.visitorId), given),
    ),
    ...(rest.blockerLinks ?? []).flatMap((given) =>
      linkChanges(family, lineOf(family.blockerLinks, section, given.linkId), given),
    ),
  ];
  if (changes.length === 0) refuse('body', 'nothing differs from what stands');
  return changes;
}
