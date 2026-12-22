import type { Database } from './database.js';

/** What code outside a request needs to open a scope of its own. */
export type ScopedDatabase = Pick<Database, 'withTenant' | 'withScope'>;

export interface DeferredDatabase extends ScopedDatabase {
  bind(database: ScopedDatabase): void;
  isBound(): boolean;
}

/**
 * A stand-in for a process's database, for code that is built before the pool exists (the
 * consumer definitions, which the relay also builds and never runs). Using it unbound throws.
 */
export function deferredDatabase(): DeferredDatabase {
  let bound: ScopedDatabase | undefined;
  const target = (): ScopedDatabase => {
    if (bound === undefined) throw new Error('This process bound no database for its consumers.');
    return bound;
  };
  return {
    bind: (database) => {
      bound = database;
    },
    isBound: () => bound !== undefined,
    withTenant: (tenantId, work) => target().withTenant(tenantId, work),
    withScope: (scope, work) => target().withScope(scope, work),
  };
}
