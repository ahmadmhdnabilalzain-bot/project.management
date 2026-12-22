import type { DescribeRecords, RecordDescribers } from '../ports.js';

/**
 * The content ports by record type. Every record type a module registers for workflow or for
 * notifications needs one, or its notifications would never appear and nothing would say why, so
 * a missing port stops start-up.
 */
export function createRecordDescribers(
  recordTypes: readonly string[],
  ports: Iterable<readonly [recordType: string, describe: DescribeRecords]>,
): RecordDescribers {
  const describers = new Map<string, DescribeRecords>();
  for (const [recordType, describe] of ports) {
    if (typeof describe !== 'function') {
      throw new Error(`Record source with no visibility check: "${recordType}"`);
    }
    if (describers.has(recordType)) {
      throw new Error(`Two describers for record type "${recordType}"`);
    }
    describers.set(recordType, describe);
  }
  const missing = recordTypes.filter((recordType) => !describers.has(recordType)).sort();
  if (missing.length > 0) {
    throw new Error(`Record types with no describer: ${missing.join(', ')}`);
  }
  return describers;
}
