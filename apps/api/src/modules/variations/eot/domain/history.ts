/** The values a write changes, before and after: the evidence of a claim for time. */
import type { ClaimHistory } from '../eot.records.js';

const NOTICE_FIELDS = ['noticeServedOn', 'noticeServedTo', 'noticeClauseRef'];

export function changedValues(
  row: Readonly<Record<string, unknown>>,
  change: Readonly<Record<string, unknown>>,
): Required<ClaimHistory> {
  const fields = Object.keys(change).filter((field) => change[field] !== row[field]);
  const pick = (from: Readonly<Record<string, unknown>>) =>
    Object.fromEntries(fields.map((field) => [field, from[field]]));
  return { before: pick(row), after: pick(change) };
}

export const changesNotice = ({ after }: Required<ClaimHistory>): boolean =>
  NOTICE_FIELDS.some((field) => field in after);
