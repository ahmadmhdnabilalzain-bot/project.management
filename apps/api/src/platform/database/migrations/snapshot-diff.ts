import type { Snapshot } from './renumber.js';

/**
 * Compares the snapshot of the TS schema with the latest numbered snapshot, leaving out the
 * tables a waiting draft migration owns (`exempt`, snapshot keys like `public.person_data_key`,
 * from `tablesTouchedByStatements`). Returns the problems, empty when they match (RULINGS §11).
 *
 * - Every table that is not exempt must match exactly, and so must everything else in the
 *   snapshot (enums, schemas, sequences, roles). With no exempt tables the comparison is strict.
 * - An exempt table that the TS schema does not define is a problem and is named: a draft that
 *   touches a table nobody declared is a typo, or the schema was forgotten.
 */
export function compareToLatestSnapshot(
  current: Snapshot,
  latest: Snapshot,
  exempt: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const currentTables = tablesOf(current);
  const latestTables = tablesOf(latest);

  for (const name of [...exempt].sort()) {
    if (!(name in currentTables)) {
      problems.push(`A draft migration creates or alters ${name}, which is not in the TS schema.`);
    }
  }

  const compared = new Set([...Object.keys(currentTables), ...Object.keys(latestTables)]);
  for (const name of [...compared].sort()) {
    if (exempt.has(name)) continue;
    if (JSON.stringify(currentTables[name]) !== JSON.stringify(latestTables[name])) {
      problems.push(
        `${name} differs between the TS schema and the latest snapshot, and no draft migration creates or alters it.`,
      );
    }
  }

  const { id: _id, prevId: _prevId, tables: _tables, ...currentRest } = current;
  const { id: _lid, prevId: _lprevId, tables: _ltables, ...latestRest } = latest;
  if (JSON.stringify(currentRest) !== JSON.stringify(latestRest)) {
    problems.push('The TS schema and the latest snapshot differ outside their tables.');
  }
  return problems;
}

function tablesOf(snapshot: Snapshot): Record<string, unknown> {
  const tables = snapshot['tables'];
  return typeof tables === 'object' && tables !== null ? (tables as Record<string, unknown>) : {};
}
