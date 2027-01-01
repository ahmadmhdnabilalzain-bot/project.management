/**
 * What the host says about the project, and the derivation of its requirements from it. The refresh
 * runs the generator job of M12-1a, which opens its own transaction: a failure there leaves the
 * stored facts as they are.
 */
import type { AuthorityProfile, AuthorityProfileView, AuthorityRefreshResult } from '@pm/contracts';
import {
  jurisdictionSchema,
  OBTAINER_PARTY_TYPES,
  type ObtainerPartyType,
  projectAttributesSchema,
  type ProjectAttributes,
} from '@pm/rules';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import { PreconditionRequiredError } from '../../../platform/concurrency/row-version.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { RefreshAuthorityRequirementsJob } from '../refresh-requirements.job.js';
import { type Caller, isHostOfficer } from './authority.access.js';
import { forbidden, profileMissing } from './authority.errors.js';
import type { AuthorityRegisterRepository, ProfileRow } from './authority-register.repository.js';

const toProfile = (row: ProfileRow): AuthorityProfile => ({
  jurisdiction:
    row.freeZone === null
      ? { level: 'emirate', emirate: row.emirate }
      : { level: 'free_zone', emirate: row.emirate, code: row.freeZone },
  attributes: row.attributes as AuthorityProfile['attributes'],
});

const toView = (row: ProfileRow | null): AuthorityProfileView => ({
  profile: row === null ? null : toProfile(row),
  rowVersion: row?.rowVersion ?? 0,
});

/** Each zod issue as the problem's field error, under the part of the body it came from. */
const fieldErrors = (
  root: string,
  error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } | undefined,
) =>
  (error?.issues ?? []).map(({ path, message }) => ({
    path: [root, ...path.map(String)].join('.'),
    message,
  }));

/** The rules own the words a jurisdiction and a fact may take; anything else is a bad request. */
function parseProfile(profile: AuthorityProfile) {
  const jurisdiction = jurisdictionSchema.safeParse(profile.jurisdiction);
  const attributes = projectAttributesSchema.safeParse(profile.attributes);
  if (!jurisdiction.success || !attributes.success) {
    throw new RequestValidationError([
      ...fieldErrors('jurisdiction', jurisdiction.error),
      ...fieldErrors('attributes', attributes.error),
    ]);
  }
  return { jurisdiction: jurisdiction.data, attributes: attributes.data as ProjectAttributes };
}

const byPartyType = (
  participants: readonly { organisationId: string; partyType: string }[],
): Partial<Record<ObtainerPartyType, string[]>> => {
  const result: Partial<Record<ObtainerPartyType, string[]>> = {};
  for (const { organisationId, partyType } of participants) {
    const type = OBTAINER_PARTY_TYPES.find((known) => known === partyType);
    if (type === undefined) continue;
    const held = (result[type] ??= []);
    if (!held.includes(organisationId)) held.push(organisationId);
  }
  return result;
};

export interface ProfileDependencies {
  readonly repository: AuthorityRegisterRepository;
  readonly database: Pick<Database, 'withScope'>;
  readonly job: Pick<RefreshAuthorityRequirementsJob, 'run'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export class AuthorityProfileService {
  constructor(private readonly deps: ProfileDependencies) {}

  async read(tx: TenantTransaction, projectId: string): Promise<AuthorityProfileView> {
    return toView(await this.deps.repository.profile(tx, projectId));
  }

  /** `expected` is the `If-Match` version, absent on the first save. */
  async save(
    tx: TenantTransaction,
    caller: Caller,
    expected: number | undefined,
    profile: AuthorityProfile,
  ): Promise<AuthorityProfileView> {
    this.assertHost(caller);
    const { jurisdiction, attributes } = parseProfile(profile);
    const { repository, audit } = this.deps;
    const { principal, projectId } = caller;
    const stored = await repository.profile(tx, projectId, { lock: true });
    if (stored !== null && expected === undefined) throw new PreconditionRequiredError();
    if (expected !== undefined && expected !== stored?.rowVersion) {
      throw new StaleVersionError(expected, stored?.rowVersion ?? 0);
    }
    const row = await repository.saveProfile(tx, {
      tenantId: principal.tenantId,
      projectId,
      jurisdictionLevel: jurisdiction.level,
      emirate: jurisdiction.level === 'federal' ? '' : jurisdiction.emirate,
      freeZone: jurisdiction.level === 'free_zone' ? jurisdiction.code : null,
      attributes,
      updatedBy: principal.userId,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_profile.saved',
      recordType: 'project',
      recordId: projectId,
      after: { jurisdiction, attributes },
    });
    return toView(row);
  }

  /** Reads the facts and the companies in one transaction, then runs the job in its own. */
  async refresh(caller: Caller, scope: RequestScope): Promise<AuthorityRefreshResult> {
    this.assertHost(caller);
    const { repository, database, job } = this.deps;
    const { projectId } = caller;
    const input = await database.withScope(scope, async (tx) => {
      const stored = await repository.profile(tx, projectId);
      if (stored === null) throw profileMissing();
      const { jurisdiction, attributes } = parseProfile(toProfile(stored));
      const participants = await repository.activeParticipants(tx, projectId);
      return {
        tenantId: caller.principal.tenantId,
        projectId,
        jurisdiction,
        attributes,
        organisationsByPartyType: byPartyType(participants),
      };
    });
    return job.run(input);
  }

  private assertHost(caller: Caller): void {
    if (!isHostOfficer(caller)) throw forbidden();
  }
}
