import { EVENT_ERROR_CODES, EventError } from '../errors.js';

/** What the relay reads from Valkey: the memory report and the waiting depth of consumer queues. */
export interface ValkeyInspector {
  /** From `INFO memory`: `maxmemory_policy`, `maxmemory` and `used_memory`. */
  memoryReport(): Promise<ValkeyMemoryReport>;
  /** Waiting jobs of each consumer's queue, by consumer name. */
  waitingJobs(consumers: readonly string[]): Promise<Readonly<Record<string, number>>>;
}

export interface ValkeyMemoryReport {
  readonly maxmemoryPolicy: string;
  readonly maxmemoryBytes: number;
  readonly usedMemoryBytes: number;
}

/** A start-up refusal that names the setting and the value found (ADR-0013 D12). */
export class ValkeyPolicyError extends EventError {
  readonly setting: string;
  readonly found: string;

  constructor(setting: string, found: string, requirement: string) {
    super(EVENT_ERROR_CODES.valkeyPolicyInvalid);
    this.name = 'ValkeyPolicyError';
    this.setting = setting;
    this.found = found;
    this.message = `Valkey ${setting} is "${found}" but ${requirement}.`;
  }
}

/**
 * BullMQ documents `noeviction` as the only setting that guarantees correct queue
 * behaviour, and the memory ratio cannot be computed without a non-zero `maxmemory`.
 * Throws a {@link ValkeyPolicyError} naming the setting and the value found.
 */
export function assertValkeyPolicy(report: ValkeyMemoryReport): void {
  if (report.maxmemoryPolicy !== 'noeviction') {
    throw new ValkeyPolicyError(
      'maxmemory-policy',
      report.maxmemoryPolicy,
      'BullMQ needs "noeviction"',
    );
  }
  if (!Number.isFinite(report.maxmemoryBytes) || report.maxmemoryBytes <= 0) {
    throw new ValkeyPolicyError(
      'maxmemory',
      String(report.maxmemoryBytes),
      'it must be a non-zero limit so memory use can be watched',
    );
  }
}

/** Parses the `key:value` lines of an `INFO` reply. */
export function parseInfo(text: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator > 0 && !line.startsWith('#')) {
      fields.set(line.slice(0, separator), line.slice(separator + 1).trim());
    }
  }
  return fields;
}

export function toMemoryReport(info: ReadonlyMap<string, string>): ValkeyMemoryReport {
  return {
    maxmemoryPolicy: info.get('maxmemory_policy') ?? '(not reported)',
    maxmemoryBytes: Number(info.get('maxmemory') ?? Number.NaN),
    usedMemoryBytes: Number(info.get('used_memory') ?? Number.NaN),
  };
}
