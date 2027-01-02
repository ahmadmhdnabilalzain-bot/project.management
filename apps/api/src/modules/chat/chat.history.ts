/**
 * What the caller's company reads of a conversation (ADR-0020 D4), told from its windows of
 * message numbers: how much is unread, and where something is kept from them. Row security does
 * the keeping (`chat_history`); this only says so.
 */
import type { ChatHiddenPeriod } from '@pm/contracts';

export interface CompanyWindow {
  readonly fromSeq: number;
  readonly fromAt: string;
  /** The first number no longer read; `null` while the company is there. */
  readonly toSeq: number | null;
  readonly toAt: string | null;
}

const endOf = (window: CompanyWindow): number => window.toSeq ?? Number.POSITIVE_INFINITY;
const instant = (value: string): string => new Date(value).toISOString();

export const isShown = (windows: readonly CompanyWindow[], seq: number): boolean =>
  windows.some((window) => window.fromSeq <= seq && seq < endOf(window));

/** How many messages after `lastReadSeq` the company may read. */
export const unreadIn = (
  windows: readonly CompanyWindow[],
  lastReadSeq: number,
  lastSeq: number,
): number =>
  windows.reduce((total, window) => {
    const first = Math.max(window.fromSeq, lastReadSeq + 1);
    const end = Math.min(endOf(window), lastSeq + 1);
    return total + Math.max(0, end - first);
  }, 0);

/** The stretches that were written while the company was away, oldest first. */
export function hiddenPeriods(windows: readonly CompanyWindow[]): ChatHiddenPeriod[] {
  const periods: ChatHiddenPeriod[] = [];
  let readTo = 1;
  let leftAt: string | null = null;
  // An empty stay can begin at the same number as the next one: then the earlier comes first.
  const inOrder = [...windows].sort(
    (a, b) => a.fromSeq - b.fromSeq || a.fromAt.localeCompare(b.fromAt),
  );
  for (const window of inOrder) {
    if (window.fromSeq > readTo) {
      periods.push({
        beforeSeq: window.fromSeq,
        from: leftAt === null ? null : instant(leftAt),
        to: instant(window.fromAt),
      });
    }
    readTo = endOf(window);
    leftAt = window.toAt;
  }
  return periods;
}
