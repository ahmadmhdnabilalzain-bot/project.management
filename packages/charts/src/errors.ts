/** Stable codes for every way chart input can be unusable. */
export type ChartErrorCode =
  | 'CHART_INVALID_DATE'
  | 'CHART_INVALID_VALUE'
  | 'CHART_X_KIND_MISMATCH'
  | 'CHART_TOO_MANY_SERIES'
  | 'CHART_NO_DATA'
  | 'CHART_DUPLICATE_ID';

/**
 * Chart input is parsed upstream (contracts schemas), so bad input here is a programming error,
 * not a user error. It throws, so a host error boundary or the widget's error state shows it,
 * instead of drawing a wrong chart. The message names the series and the position but never
 * echoes a data value, so it is safe to log.
 */
export class ChartDataError extends Error {
  readonly code: ChartErrorCode;

  constructor(code: ChartErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ChartDataError';
    this.code = code;
  }
}
