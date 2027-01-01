/** The one rule for the date of completion: a Dubai calendar day, `YYYY-MM-DD` (design 2.6). */
export interface CompletionWindow {
  readonly today: string;
  readonly projectStart: string | null;
}

export function completionDateProblem(
  date: string,
  { today, projectStart }: CompletionWindow,
): 'future' | 'before_project_start' | null {
  if (date > today) return 'future';
  if (projectStart !== null && date < projectStart) return 'before_project_start';
  return null;
}
