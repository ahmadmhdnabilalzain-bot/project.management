import { canonicalJson, sha256Hex } from '../../../platform/audit/canonical-json.js';
import type { ReportFamily } from './report.repository.js';

type Value = string | boolean | null | Value[] | { [key: string]: Value };

/** Timestamps in UTC with whole milliseconds, numbers as decimal strings (design 03 section 2.4). */
function plain(value: unknown): Value {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plain(entry)]));
}

/** What changes after the lock, or says nothing about the day. */
const NOT_CONTENT = new Set([
  'status',
  'rowVersion',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'lockDueAt',
  'countersignedAt',
  'lockedAt',
  'lockedHash',
  'workflowInstanceId',
  'locationKey',
]);

const content = (row: object) =>
  plain(Object.fromEntries(Object.entries(row).filter(([key]) => !NOT_CONTENT.has(key))));

const byId = <Row extends { readonly id: string }>(rows: readonly Row[]): Row[] =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));

/** What the database records of a file. It holds no hash of the bytes of a `WSH` record's file. */
export interface EvidenceFile {
  readonly name: string;
  readonly sizeBytes: number;
  readonly addedAt: Date;
}

const held = (name: string, rows: readonly Value[]): Record<string, Value> =>
  rows.length === 0 ? {} : { [name]: [...rows] };

/**
 * The hash of a report as it was locked: the header, the weather, every section, line and published
 * count, and what is recorded of every evidence file. A verifier gets the same value from the rows.
 */
export function reportHash(family: ReportFamily, files: ReadonlyMap<string, EvidenceFile>): string {
  const { report, weather, sections, workLines, equipmentLines, hindrances, notes } = family;
  const { evidence, manpower } = family;
  const body = {
    report: content(report),
    weather: weather === null ? null : content(weather),
    sections: [...sections]
      .sort((a, b) => (a.ownerOrgId < b.ownerOrgId ? -1 : 1))
      .map((section) => content(section)),
    workLines: byId(workLines).map((line) => content(line)),
    // A family added after the first release is hashed only when a report holds some of it, so that
    // the hash of a report locked before then stays what it was.
    // A machine's `status` is what was seen on site, not a workflow state.
    ...held(
      'equipmentLines',
      byId(equipmentLines).map((line) => ({
        ...(content(line) as Record<string, Value>),
        status: line.status,
      })),
    ),
    ...held(
      'hindrances',
      byId(hindrances).map((one) => content(one)),
    ),
    ...held(
      'notes',
      byId(notes).map((one) => content(one)),
    ),
    evidence: byId(evidence).map((item) => ({
      ...(content(item) as Record<string, Value>),
      file: plain(files.get(item.attachmentId)),
    })),
    manpower: byId(manpower).map((line) => content(line)),
  };
  return sha256Hex(canonicalJson(body));
}
