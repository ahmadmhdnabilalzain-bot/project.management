/**
 * The consumer names declared in this process (ADR-0013 D4). `defineConsumer` records each
 * name here, and telemetry reads the set as the closed list of valid `pm.consumer` metric labels
 * (ADR-0018 O8), so a label can never be a value no consumer declared.
 *
 * A leaf module with no imports, so both sides can use it without a dependency cycle.
 */
const names = new Set<string>();

export function recordConsumerName(name: string): void {
  names.add(name);
}

export function isRegisteredConsumerName(name: string): boolean {
  return names.has(name);
}

/** The recorded names, for tests and diagnostics. */
export function registeredConsumerNames(): readonly string[] {
  return [...names];
}
