/**
 * The one rule for the date of completion: a Dubai calendar day, `YYYY-MM-DD` (design 2.6). No
 * start date of a project or of its contract is recorded, so the earliest accepted day is that of
 * the project's first record.
 */
export interface CompletionWindow {
  readonly today: string;
  readonly firstRecordOn: string;
}

export function completionDateProblem(
  date: string,
  { today, firstRecordOn }: CompletionWindow,
): 'future' | 'before_first_record' | null {
  if (date > today) return 'future';
  if (date < firstRecordOn) return 'before_first_record';
  return null;
}
