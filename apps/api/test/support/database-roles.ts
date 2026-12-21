/**
 * The database roles every environment must provision, and the parsers that keep that list
 * honest. `database-roles.test.ts` compares it with what the migrations and drafts name, what
 * the local init scripts create and what the Neon script creates.
 */
export const REQUIRED_ROLES = ['pm_app', 'pm_migrator', 'pm_relay'] as const;

/** Never provisioned: keywords that stand for a role. `pg_*` roles are predefined by PostgreSQL. */
const PSEUDO_ROLES = new Set([
  'all',
  'public',
  'current_user',
  'current_role',
  'session_user',
  'none',
]);

const IDENTIFIER = String.raw`(?:"[^"]+"|[a-z_][a-z0-9_$]*)`;
const ROLE_LIST = `((?:group\\s+)?${IDENTIFIER}(?:\\s*,\\s*${IDENTIFIER})*)`;

/**
 * One token that can hide another's markers: a string (plain or `E'...'`), a quoted identifier or
 * a comment. Matching them in a single pass means `--` inside a string is not a comment and `'`
 * inside a comment or identifier does not start a string.
 */
const OPAQUE_TOKEN =
  /\b[eE]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\//g;

/** Comments become a space; strings are kept, or emptied with `strings: 'empty'`. */
function cleanSql(sql: string, strings: 'keep' | 'empty'): string {
  return sql.replace(OPAQUE_TOKEN, (token) => {
    if (token.startsWith('--') || token.startsWith('/*')) return ' ';
    if (token.startsWith('"') || strings === 'keep') return token;
    return "''";
  });
}

function roleNames(list: string): string[] {
  return list
    .replace(/^group\s+/i, '')
    .split(',')
    .map((name) => name.trim())
    .map((name) => (name.startsWith('"') ? name.slice(1, -1) : name.toLowerCase()))
    .filter((name) => !PSEUDO_ROLES.has(name) && !name.startsWith('pg_'));
}

/** Every place one SQL statement can name a role. */
function rolePatterns(statement: string): RegExp[] {
  const patterns = [
    `\\bowner\\s+to\\s+${ROLE_LIST}`,
    `\\bset\\s+(?:local\\s+|session\\s+)?role\\s+(?:to\\s+)?${ROLE_LIST}`,
    `\\bauthorization\\s+${ROLE_LIST}`,
    `\\bfor\\s+(?:role|user)\\s+${ROLE_LIST}`,
    `\\breassign\\s+owned\\s+by\\s+${ROLE_LIST}`,
    `\\breassign\\s+owned\\s+by\\s+[\\s\\S]+?\\bto\\s+${ROLE_LIST}`,
    `\\balter\\s+(?:role|user)\\s+${ROLE_LIST}`,
  ];
  if (/\b(create|alter)\s+policy\b/i.test(statement))
    patterns.push(`(?<!rename\\s+)\\bto\\s+${ROLE_LIST}`);
  if (/\bcreate\s+(?:role|user)\b/i.test(statement)) {
    patterns.push(`\\bin\\s+(?:role|group)\\s+${ROLE_LIST}`);
  }
  if (/\bgrant\b/i.test(statement)) patterns.push(`\\bto\\s+${ROLE_LIST}`);
  if (/\brevoke\b/i.test(statement)) patterns.push(`\\bfrom\\s+${ROLE_LIST}`);
  // `GRANT role TO role` and `REVOKE role FROM role` (no ON clause) name roles on both sides.
  if (!/\bon\b/i.test(statement)) {
    patterns.push(`\\b(?:grant|revoke)\\s+${ROLE_LIST}\\s+(?:to|from)\\b`);
  }
  return patterns.map((source) => new RegExp(source, 'gi'));
}

/**
 * Roles a migration or draft depends on. String literals are ignored, so a role named only
 * inside dynamic SQL (`EXECUTE format(...)`) is not seen; the Neon integration test, which runs
 * every migration against the roles the script creates, covers that case.
 */
export function referencedRoles(sql: string): Set<string> {
  const code = cleanSql(sql, 'empty');
  const found = new Set<string>();
  for (const statement of code.split(';')) {
    const lists = rolePatterns(statement).flatMap((pattern) => [...statement.matchAll(pattern)]);
    for (const role of lists.flatMap((match) => roleNames(match[1] ?? ''))) found.add(role);
  }
  return found;
}

/** Roles a provisioning script creates, including `SELECT 'CREATE ROLE ...' \gexec` forms. */
export function createdRoles(sql: string): Set<string> {
  const pattern = new RegExp(`\\bcreate\\s+(?:role|user)\\s+(${IDENTIFIER})`, 'gi');
  return new Set(
    [...cleanSql(sql, 'keep').matchAll(pattern)].flatMap((match) => roleNames(match[1] ?? '')),
  );
}

/** One line per role that a source has too many or too few of, compared with `REQUIRED_ROLES`. */
export function roleDrift(sources: Readonly<Record<string, ReadonlySet<string>>>): string[] {
  const required = new Set<string>(REQUIRED_ROLES);
  return Object.entries(sources).flatMap(([source, roles]) => [
    ...[...required].filter((role) => !roles.has(role)).map((role) => `${source} lacks ${role}`),
    ...[...roles]
      .filter((role) => !required.has(role))
      .map((role) => `${source} names ${role}, which is not in REQUIRED_ROLES`),
  ]);
}
