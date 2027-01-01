import { ScheduleFileError, type RowFault } from './errors.js';
import { FILE_LIMITS } from './limits.js';
import type { FileWarning, WarningCode } from './model.js';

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

  /** Throws when any row was faulty. */
  check(): void {
    if (this.faults.length > 0) this.refuse();
  }

  private refuse(): never {
    throw new ScheduleFileError('FILE_ROW_INVALID', 'The file has faulty rows.', this.faults);
  }
}
