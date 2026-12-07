/**
 * Which tables a draft migration creates or alters (RULINGS §11). The schema-versus-snapshot
 * check uses it to leave exactly those tables out of the comparison while a draft is waiting
 * for its number: the draft is the only description of them until renumber writes the snapshot.
 *
 * Only `CREATE TABLE` and `ALTER TABLE` count, schema-qualified or bare, quoted or not, in any
 * case. A table named only by an index, policy or trigger statement is not exempt, so a slice
 * that changes a table must say so with an `ALTER TABLE` or a `CREATE TABLE`.
 */

const IDENTIFIER = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const TABLE_STATEMENT = new RegExp(
  String.raw`\b(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE(?:\s+IF\s+EXISTS)?(?:\s+ONLY)?)\s+(${IDENTIFIER})(?:\s*\.\s*(${IDENTIFIER}))?`,
  'gi',
);

/** `"Foo"` becomes `Foo`; a bare identifier is folded to lower case, as PostgreSQL does. */
function unquote(identifier: string): string {
  return identifier.startsWith('"')
    ? identifier.slice(1, -1).replaceAll('""', '"')
    : identifier.toLowerCase();
}

/**
 * Snapshot keys (`public.person_data_key`) of every table the statements create or alter.
 * A bare name is in `public`, which is where drizzle puts every table of this project.
 */
export function tablesTouchedByStatements(statements: readonly string[]): Set<string> {
  const tables = new Set<string>();
  for (const statement of statements) {
    for (const match of statement.matchAll(TABLE_STATEMENT)) {
      const first = match[1];
      const second = match[2];
      if (first === undefined) continue;
      tables.add(
        second === undefined ? `public.${unquote(first)}` : `${unquote(first)}.${unquote(second)}`,
      );
    }
  }
  return tables;
}
