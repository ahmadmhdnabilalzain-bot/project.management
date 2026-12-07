import { formatRecordNumber, type RecordNumber } from '../../platform/numbering/index.js';
import { QUALITY_SERIES, QualityNumbering, type QualityRecordType } from './quality.numbering.js';

/**
 * An in-memory `QualityNumbering` for tests of code that needs a number and no database. It counts
 * per project and series, like the real service, but never rolls back: a test that needs the
 * rollback rule uses the real service in an integration test.
 */
export class FakeQualityNumbering extends QualityNumbering {
  private readonly counters = new Map<string, number>();

  constructor(private readonly projectCode = 'TEST') {
    super();
  }

  allocate(_tx: unknown, projectId: string, recordType: QualityRecordType): Promise<RecordNumber> {
    const series = QUALITY_SERIES[recordType];
    const key = `${projectId}:${series}`;
    const value = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, value);
    return Promise.resolve({
      value,
      formatted: formatRecordNumber(series, this.projectCode, value),
    });
  }
}
