/**
 * One installation serves one tenant (L-059, RULINGS §13). The database refuses a second one by
 * itself; this makes every process outside `local` and `demo` refuse to serve a database that
 * holds two anyway, or that would accept two.
 */
import type pg from 'pg';
import { z } from 'zod';
import type { DeploymentProfile } from '../../config/index.js';

/** Counting goes through definer functions: row-level security hides other tenants from us. */
const INSTALLATION_QUERY = `
  select public.installation_tenant_state() as tenants,
         public.installation_allows_many_tenants() as accepts_many,
         public.installation_has_demo_gates()
           or exists (select 1 from pg_roles where rolname = 'pm_attendance_demo') as demo
`;

const installationRow = z.object({
  tenants: z.enum(['none', 'one', 'many']),
  accepts_many: z.boolean(),
  demo: z.boolean(),
});

/** Every profile but `local` and `demo`, so that a new profile is guarded until someone says otherwise. */
export const isSingleTenantProfile = (profile: DeploymentProfile): boolean =>
  profile !== 'local' && profile !== 'demo';

const REFUSALS = {
  INSTALLATION_HAS_MANY_TENANTS:
    'Refusing to serve: this database holds more than one tenant, and an installation serves ' +
    'exactly one. Check that DATABASE_URL points at this client’s own database. If it does, ' +
    'restore it from the last backup that holds one tenant, or contact support.',
  INSTALLATION_ACCEPTS_MANY_TENANTS:
    'Refusing to serve: this database accepts more than one tenant, which only local and demo ' +
    'databases may. Connected as the schema owner, run: ' +
    'update installation set multiple_tenants_allowed = false',
  INSTALLATION_HOLDS_DEMO_DATA:
    'Refusing to serve: this database holds the demo’s simulated attendance gates (or the role ' +
    'pm_attendance_demo), which only a demo database may. Check that DATABASE_URL points at this ' +
    'client’s own database, not at a copy of the demo.',
} as const;

export type InstallationRefusalCode = keyof typeof REFUSALS;

/** The database was read, and it is not one this process may serve. */
export class InstallationRefusedError extends Error {
  constructor(readonly code: InstallationRefusalCode) {
    super(REFUSALS[code]);
    this.name = 'InstallationRefusedError';
  }
}

/** The database could not be asked, so nothing is known about its tenants. */
export class InstallationUnverifiedError extends Error {
  readonly code = 'INSTALLATION_UNVERIFIED';

  constructor(cause: unknown) {
    const sqlState = (cause as { code?: unknown } | null)?.code;
    super(
      'Refusing to serve: could not verify how many tenants this database holds' +
        `${typeof sqlState === 'string' ? ` (${sqlState})` : ''}. ` +
        'Check that the database is reachable and that every migration is applied.',
      { cause },
    );
    this.name = 'InstallationUnverifiedError';
  }
}

export async function assertSingleTenantInstallation(pool: pg.Pool): Promise<void> {
  let row: z.infer<typeof installationRow>;
  try {
    const { rows } = await pool.query(INSTALLATION_QUERY);
    row = installationRow.parse(rows[0]);
  } catch (error) {
    throw new InstallationUnverifiedError(error);
  }
  if (row.tenants === 'many') {
    throw new InstallationRefusedError('INSTALLATION_HAS_MANY_TENANTS');
  }
  if (row.accepts_many) {
    throw new InstallationRefusedError('INSTALLATION_ACCEPTS_MANY_TENANTS');
  }
  if (row.demo) {
    throw new InstallationRefusedError('INSTALLATION_HOLDS_DEMO_DATA');
  }
}
