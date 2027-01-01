/**
 * The pure part of the acceptance walk: which reads the product publishes, which addresses they
 * have for the records seen so far, and whether an answer holds an amount. The route list is the
 * product's own OpenAPI document, so a new read is walked without anyone adding it here.
 */

/** Records of one list that are opened. Enough to meet every state, short enough to stay quick. */
const RECORDS_PER_LIST = 5;

/** Reads of the sign-in dance: they answer with a redirect to the identity provider. */
const REDIRECTS: ReadonlySet<string> = new Set(['/auth/login', '/auth/callback', '/auth/step-up']);

/** Parameters whose records are listed somewhere other than at the path before them. */
const LISTED_AT: Readonly<Record<string, string>> = { '{organisationId}': '/v1/companies' };

export interface ApiDocument {
  readonly paths: Readonly<Record<string, object>>;
}

const segmentsOf = (path: string) => path.split('/').length;

export function getPaths({ paths }: ApiDocument): string[] {
  return Object.entries(paths)
    .filter(([path, operations]) => 'get' in operations && !REDIRECTS.has(path))
    .map(([path]) => path)
    .sort((a, b) => segmentsOf(a) - segmentsOf(b) || a.localeCompare(b));
}

/** The records each list address has answered, to whoever asked. */
export class Pool {
  private readonly lists = new Map<string, Set<string>>();

  add(address: string, ids: readonly string[]): void {
    if (ids.length === 0) return;
    const known = this.lists.get(address) ?? new Set<string>();
    for (const id of ids) known.add(id);
    this.lists.set(address, known);
  }

  of(address: string): string[] {
    return [...(this.lists.get(address) ?? [])].slice(0, RECORDS_PER_LIST);
  }
}

export function expand(template: string, projects: readonly string[], pool: Pool): string[] {
  let addresses = [''];
  for (const segment of template.split('/').slice(1)) {
    addresses = addresses.flatMap((before) => {
      if (!segment.startsWith('{')) return [`${before}/${segment}`];
      const values = segment === '{projectId}' ? projects : pool.of(LISTED_AT[segment] ?? before);
      return values.map((value) => `${before}/${value}`);
    });
  }
  return addresses;
}

const idOf = (entry: unknown): string[] => {
  const id = (entry as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? [id] : [];
};

/** The ids of an answer that is a list, or that holds lists. */
export function idsOf(body: unknown): string[] {
  if (Array.isArray(body)) return body.flatMap(idOf);
  if (typeof body !== 'object' || body === null) return [];
  return Object.values(body).flatMap((value) => (Array.isArray(value) ? value.flatMap(idOf) : []));
}

/** The names of the amounts an answer holds: as digits (minor units included) or written out. */
export function tracesIn<Name extends string>(
  text: string,
  sums: Readonly<Record<Name, number>>,
): Name[] {
  return (Object.keys(sums) as Name[]).filter((name) =>
    [String(sums[name]), sums[name].toLocaleString('en-US')].some((form) => text.includes(form)),
  );
}
