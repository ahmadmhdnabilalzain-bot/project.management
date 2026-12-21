import { APPLICATION_SCHEMA, type CatalogueContext } from './catalogue.js';
import type { DefinerEntry, IsolationRule, IsolationViolation } from './types.js';

interface DefinerRow {
  readonly signature: string;
  readonly owner: string;
  readonly config: string[] | null;
  readonly public_execute: boolean;
  readonly callers: string[];
  readonly input_arguments: string[];
}

/**
 * `pg_temp` must be named, and only last: its first appearance decides when it is searched
 * (ADR-0005). `$user` would let the schema name depend on who calls.
 */
function pinsSearchPath(config: readonly string[] | null): boolean {
  const setting = config?.find((entry) => entry.startsWith('search_path='));
  const schemas = setting
    ?.slice('search_path='.length)
    .split(',')
    .map((schema) => schema.trim().replaceAll('"', ''));
  if (schemas === undefined || schemas.includes('$user')) {
    return false;
  }
  return schemas.indexOf('pg_temp') === schemas.length - 1;
}

async function loadDefiners({ pool }: CatalogueContext): Promise<DefinerRow[]> {
  const { rows } = await pool.query<DefinerRow>(
    `select n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as signature,
            owner.rolname as owner,
            p.proconfig as config,
            has_function_privilege('public', p.oid, 'EXECUTE') as public_execute,
            array(
              select r.rolname::text from pg_roles r
               where not r.rolsuper and r.oid <> p.proowner and r.rolname not like 'pg\\_%'
                 and exists (select 1 from pg_roles held
                              where pg_has_role(r.oid, held.oid, 'MEMBER') and not held.rolsuper
                                and has_function_privilege(held.oid, p.oid, 'EXECUTE'))
               order by 1
            ) as callers,
            array(
              select arg.name from unnest(p.proargnames) with ordinality as arg(name, position)
               where coalesce(p.proargmodes[arg.position], 'i') in ('i', 'b', 'v')
            ) as input_arguments
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_roles owner on owner.oid = p.proowner
      where p.prosecdef and ${APPLICATION_SCHEMA}
      order by 1`,
  );
  return rows;
}

/** Rules every definer obeys, listed or not (RULINGS §3). */
function hardeningViolations(definer: DefinerRow): IsolationViolation[] {
  const found: IsolationViolation[] = [];
  const report = (rule: IsolationRule, detail: string): void => {
    found.push({ object: definer.signature, rule, detail });
  };
  if (!pinsSearchPath(definer.config)) {
    report(
      'definer-search-path',
      'SECURITY DEFINER without a safe search_path: SET search_path = pg_catalog, pg_temp (pg_temp once and last, no "$user")',
    );
  }
  if (definer.public_execute) {
    report(
      'definer-public-execute',
      `PUBLIC may execute it: REVOKE ALL ON FUNCTION ${definer.signature} FROM PUBLIC and grant EXECUTE to the listed callers`,
    );
  }
  if (definer.input_arguments.some((name) => name.includes('tenant'))) {
    report(
      'definer-tenant-argument',
      "takes a tenant argument: read the transaction's tenant from app.tenant_id instead",
    );
  }
  return found;
}

function registryViolations(definer: DefinerRow, entry: DefinerEntry): IsolationViolation[] {
  const found: IsolationViolation[] = [];
  if (definer.owner !== entry.owner) {
    found.push({
      object: definer.signature,
      rule: 'definer-owner-mismatch',
      detail: `owned by ${definer.owner}, registry says ${entry.owner}: ALTER FUNCTION ... OWNER TO ${entry.owner}, or review the registry row`,
    });
  }
  // With PUBLIC execute every role is a caller; that is reported once, by its own rule.
  const listed = [...entry.callers].sort().join(', ');
  const actual = [...definer.callers].sort().join(', ');
  if (!definer.public_execute && actual !== listed) {
    found.push({
      object: definer.signature,
      rule: 'definer-callers-mismatch',
      detail: `executable by [${actual}], registry says [${listed}]: fix the GRANTs, or review the registry row`,
    });
  }
  return found;
}

export async function definerViolations(
  context: CatalogueContext,
  registry: readonly DefinerEntry[],
): Promise<IsolationViolation[]> {
  for (const entry of registry) {
    if (entry.reason.trim() === '') {
      throw new Error(`Definer registry entry "${entry.signature}" needs a reason.`);
    }
  }
  const definers = await loadDefiners(context);
  const found: IsolationViolation[] = [];
  for (const definer of definers) {
    found.push(...hardeningViolations(definer));
    const entry = registry.find((candidate) => candidate.signature === definer.signature);
    if (entry === undefined) {
      found.push({
        object: definer.signature,
        rule: 'definer-unlisted',
        detail:
          'SECURITY DEFINER function not in the registry: add it to definer-registry.ts with owner, callers and reason, or make it SECURITY INVOKER',
      });
    } else {
      found.push(...registryViolations(definer, entry));
    }
  }
  const existing = new Set(definers.map((definer) => definer.signature));
  for (const { signature } of registry) {
    if (!existing.has(signature)) {
      found.push({
        object: signature,
        rule: 'definer-registry-stale',
        detail: 'listed in the registry but no such SECURITY DEFINER function: delete the row',
      });
    }
  }
  return found;
}
