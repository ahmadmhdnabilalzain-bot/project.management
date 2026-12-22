/** The names of declared jobs: the closed set behind the `pm.job` metric label (ADR-0018 O8). */
const names = new Set<string>();

export function recordJobName(name: string): void {
  names.add(name);
}

export function isDeclaredJobName(name: string): boolean {
  return names.has(name);
}
