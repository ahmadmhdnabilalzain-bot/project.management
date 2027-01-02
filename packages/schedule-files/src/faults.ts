import { ScheduleFileError, type RowFault } from './errors.js';
import { FILE_LIMITS } from './limits.js';
import type { FileWarning, WarningCode } from './model.js';

/** How a row is named in a report: its id when that is a number, never other text of the file. */
export const refOf = (id: string, row: number): string =>
  /^\d{1,12}$/.test(id) ? id : String(row);

/** Collects what is wrong with rows, so that one reading names all of it. */
export class Report {
  readonly warnings: FileWarning[] = [];
  private readonly faults: RowFault[] = [];

  warn(code: WarningCode, ref: string): void {
    this.warnings.push({ code, ref });
  }

  fault(table: string, ref: string, field: string): void {
    this.faults.push({ table, ref, field });
    if (this.faults.length >= FILE_LIMITS.faults) this.refuse();
  }

  /** For a fault that ends the reading at once. */
  fail(table: string, ref: string, field: string): never {
    this.faults.push({ table, ref, field });
    return this.refuse();
  }

  /** Faults every item whose key another item had before it. */
  unique<T>(
    items: readonly T[],
    keyOf: (item: T) => string,
    fault: (item: T, row: number) => readonly [table: string, ref: string, field: string],
  ): void {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      const key = keyOf(item);
      if (seen.has(key)) this.fault(...fault(item, index + 1));
      seen.add(key);
    });
  }

  /** Throws when any row was faulty. */
  check(): void {
    if (this.faults.length > 0) this.refuse();
  }

  private refuse(): never {
    throw new ScheduleFileError('FILE_ROW_INVALID', 'The file has faulty rows.', this.faults);
  }
}
