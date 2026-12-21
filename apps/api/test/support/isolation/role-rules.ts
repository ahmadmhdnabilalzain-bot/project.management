import {
  APPLICATION_SCHEMA,
  REACH_CTE,
  reachParameters,
  type CatalogueContext,
} from './catalogue.js';
import type { IsolationViolation } from './types.js';

/** Superuser and BYPASSRLS switch row-level security off, directly or through SET ROLE. */
export async function privilegedRoleViolations({
  pool,
  runtimeRoles,
}: CatalogueContext): Promise<IsolationViolation[]> {
  const { rows } = await pool.query<{ login: string; through: string[] }>(
    `select login.rolname as login, array_agg(role.rolname::text order by role.rolname) as through
       from pg_roles login
       join pg_roles role on pg_has_role(login.oid, role.oid, 'MEMBER')
      where login.rolname = any ($1::text[])
        and (role.rolbypassrls or role.rolsuper)
        -- a superuser is a member of every role; report its own attribute only
        and (not login.rolsuper or role.oid = login.oid)
      group by 1
      order by 1`,
    [runtimeRoles],
  );
  return rows.map(({ login, through }) => ({
    object: login,
    rule: 'runtime-role-privileged',
    detail: `has superuser or BYPASSRLS through ${through.join(', ')}: ALTER ROLE ... NOSUPERUSER NOBYPASSRLS, or revoke the membership`,
  }));
}

/** An owner can drop policies, disable row-level security and grant to anyone. */
export async function ownedObjectViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const { rows } = await context.pool.query<{ object: string; holders: string[] }>(
    `with ${REACH_CTE}
     select o.type || ' ' || o.identity as object,
            array_agg(distinct reach.principal order by reach.principal) as holders
       from pg_shdepend d
       join pg_roles owner on d.refclassid = 'pg_authid'::regclass and d.refobjid = owner.oid
       join reach on reach.role = owner.rolname
      cross join lateral pg_identify_object(d.classid, d.objid, d.objsubid) as o
      where d.deptype = 'o'
        and d.dbid in (0, (select oid from pg_database where datname = current_database()))
        and coalesce(o.schema, '') not like 'pg\\_%'
      group by 1
      order by 1`,
    reachParameters(context),
  );
  return rows.map(({ object, holders }) => ({
    object,
    rule: 'runtime-role-owns-object',
    detail: `owned by a role that ${holders.join(', ')} can act as: change the owner to the schema owner`,
  }));
}

/** A role that can create objects owns them, outside every migration and review. */
export async function schemaCreateViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const { rows } = await context.pool.query<{ object: string; holders: string[] }>(
    `with ${REACH_CTE}
     select n.nspname as object,
            array_agg(distinct reach.principal order by reach.principal) as holders
       from pg_namespace n
      cross join reach
      where ${APPLICATION_SCHEMA} and has_schema_privilege(reach.role, n.oid, 'CREATE')
      group by 1
      order by 1`,
    reachParameters(context),
  );
  return rows.map(({ object, holders }) => ({
    object,
    rule: 'runtime-role-can-create',
    detail: `${holders.join(', ')} holds CREATE: REVOKE CREATE ON SCHEMA ${object} FROM ${holders.join(', ')}`,
  }));
}
