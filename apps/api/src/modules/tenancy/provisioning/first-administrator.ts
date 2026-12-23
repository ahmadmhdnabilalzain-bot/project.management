/**
 * The operator's way into an installation (L-059). Two steps, and a run that stops between them is
 * simply run again:
 * 1. the schema owner runs `install_first_admin`, which makes the tenant, the host company and the
 *    person, who has no login yet;
 * 2. the application's login issues their invitation, as for anyone else (ADR-0011 D7). The
 *    address is hashed under the person's own data key, which only that login can make.
 */
import { sql } from 'drizzle-orm';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { UserService } from '../services/user.service.js';

const REFUSALS = {
  provisioning_admin_exists: [
    'ADMIN_EXISTS',
    'An administrator with a login exists. Invite further people from the product.',
  ],
  provisioning_many_tenants: ['MANY_TENANTS', 'This database holds more than one tenant.'],
  installation_demo_only_when_empty: [
    'NOT_EMPTY',
    'This installation already holds a company, so it cannot be marked a demo.',
  ],
  provisioning_admin_removed: [
    'ADMIN_REMOVED',
    'The only administrator was removed, and this command cannot bring one back.',
  ],
  provisioning_company_type: [
    'COMPANY_TYPE_DIFFERS',
    'The company of that name is recorded as another kind. Use its own --party-type.',
  ],
  provisioning_request_differs: [
    'REQUEST_DIFFERS',
    'The installation was started with another company or person name. Use the same names, or --correct-names.',
  ],
} as const;

export type ProvisioningRefusalCode = (typeof REFUSALS)[keyof typeof REFUSALS][0];

/** Why the database said no, in words the operator can act on. */
export class ProvisioningRefused extends Error {
  constructor(
    readonly code: ProvisioningRefusalCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ProvisioningRefused';
  }
}

export interface FirstAdminRequest {
  readonly companyName: string;
  readonly partyType: string;
  readonly displayName: string;
  /** Where the person can be reached. Only its keyed hash is kept. */
  readonly address: string;
  /** Replaces mistyped names with these ones, while nobody has signed in yet. */
  readonly correctNames?: boolean;
  /** Marks a demo installation; possible only while it is empty. */
  readonly demo?: boolean;
}

export interface FirstAdminInvitation {
  readonly tenantId: string;
  readonly userId: string;
  readonly organisationId: string;
  /** False when an earlier run made the person and this one only issued the link again. */
  readonly created: boolean;
  /** Shown once. Never logged. */
  readonly token: string;
  readonly expiresInSeconds: number;
}

export interface Provisioning {
  /** Connects as the schema owner. */
  readonly owner: Database;
  /** Runs on the application's login. */
  readonly users: UserService;
  readonly audit?: AuditWriter;
  /** Runs once the records exist: the command proves its key store here. */
  readonly beforeInvitation?: () => Promise<void>;
}

export async function inviteFirstAdministrator(
  { owner, users, audit = new AuditWriter(), beforeInvitation }: Provisioning,
  request: FirstAdminRequest,
): Promise<FirstAdminInvitation> {
  const made = await makeRecords(owner, request, audit);
  await beforeInvitation?.();
  const invitation = await users.inviteUser(
    { tenantId: made.tenantId, actorUserId: null },
    made.userId,
    { organisationId: made.organisationId, address: request.address },
    {
      lifetime: 'firstAdministrator',
      alsoRecord: (tx) =>
        audit.record(tx, {
          actorType: 'system',
          action: 'installation.first_admin_invited',
          recordType: 'user',
          recordId: made.userId,
          after: { organisationId: made.organisationId, created: made.created },
        }),
    },
  );
  return { ...made, ...invitation };
}

/**
 * No tenant is known before the function runs: it binds its own. The all-zero id satisfies
 * `withTenant` and matches no row, so nothing is reachable if the function ever failed to bind one.
 */
const NO_TENANT_YET = '00000000-0000-0000-0000-000000000000';

async function makeRecords(owner: Database, request: FirstAdminRequest, audit: AuditWriter) {
  // Undefined unless names are to be corrected and there is an installation that holds some.
  const corrected = request.correctNames === true ? await installationId(owner) : undefined;
  try {
    return await owner.withTenant(corrected ?? NO_TENANT_YET, async (tx) => {
      // Before the company exists: the database refuses the mark afterwards. A repeat of a demo
      // run matches no row.
      if (request.demo === true)
        await tx.execute(sql`update installation set demo = true where not demo`);
      // In the same transaction, so a run that is then refused corrects nothing.
      if (corrected !== undefined) await correctNames(tx, corrected, request, audit);
      const result = await tx.execute<{
        tenant_id: string;
        user_id: string;
        organisation_id: string;
        created: boolean;
      }>(
        sql`select * from install_first_admin(
              ${request.companyName}, ${request.partyType}, ${request.displayName})`,
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error('install_first_admin returned no row.');
      return {
        tenantId: row.tenant_id,
        userId: row.user_id,
        organisationId: row.organisation_id,
        created: row.created,
      };
    });
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal === undefined) throw error;
    throw new ProvisioningRefused(refusal[0], refusal[1], { cause: error });
  }
}

async function installationId(owner: Database): Promise<string | undefined> {
  const found = await owner.withTenant(NO_TENANT_YET, (tx) =>
    tx.execute<{ id: string | null }>(sql`select installation_tenant_id() as id`),
  );
  return found.rows[0]?.id ?? undefined;
}

/**
 * Renames the company and the invited person, as the schema owner, while no user has a login:
 * after that the names are data people work with, and the command refuses the run anyway.
 */
async function correctNames(
  tx: TenantTransaction,
  tenantId: string,
  { companyName, displayName }: FirstAdminRequest,
  audit: AuditWriter,
): Promise<void> {
  const signedIn = await tx.execute(sql`select 1 from users where identity_id is not null limit 1`);
  if (signedIn.rows.length > 0) return;

  const changed = await tx.execute<{ record: string }>(sql`
    with company as (
      update organisations
         set legal_name_en = ${companyName}, updated_at = now(), version = version + 1
       where tenant_owned and legal_name_en <> ${companyName}
      returning 'organisation' as record
    ), tenant as (
      update tenants set name = ${companyName}
       where id = ${tenantId} and name <> ${companyName}
         and exists (select 1 from organisations where tenant_owned)
      returning 'tenant' as record
    ), person as (
      update users set display_name = ${displayName}, updated_at = now(), version = version + 1
       where display_name <> ${displayName}
         and id in (select m.user_id from memberships m
                      join organisation_member_roles r
                        on r.tenant_id = m.tenant_id and r.membership_id = m.id
                     where r.role_key = 'tenant_admin')
      returning 'user' as record
    )
    select record from company union all select record from tenant union all select record from person`);
  if (changed.rows.length === 0) return;
  await audit.record(tx, {
    actorType: 'system',
    action: 'installation.names_corrected',
    recordType: 'tenant',
    recordId: tenantId,
    after: { changed: changed.rows.map((row) => row.record).sort() },
  });
}

/** The driver's error is the cause of the query builder's one; its constraint names the refusal. */
function refusalOf(error: unknown): (typeof REFUSALS)[keyof typeof REFUSALS] | undefined {
  if (!(error instanceof Error)) return undefined;
  const constraint: unknown = (error as { constraint?: unknown }).constraint;
  if (typeof constraint === 'string' && Object.hasOwn(REFUSALS, constraint)) {
    return REFUSALS[constraint as keyof typeof REFUSALS];
  }
  return refusalOf(error.cause);
}
