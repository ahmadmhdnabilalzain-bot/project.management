/**
 * What the host says about the project, and the derivation of its requirements from it. The refresh
 * runs the generator job of M12-1a, which opens its own transaction: a failure there leaves the
 * stored facts as they are.
 */
import {
  AUTHORITY_GATES,
  type AuthorityProfile,
  type AuthorityProfileSave,
  type AuthorityProfileView,
  type AuthorityRefreshResult,
  authorityRequirementRemovedFromGateV1,
} from '@pm/contracts';
import { z } from 'zod';
import {
  type Jurisdiction,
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
import type { Outbox } from '../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { AuthorityRequirementGenerator } from '../authority-requirement.generator.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { DEFAULT_VISIT_NOTICE_DAYS } from '../domain/visit-window.js';
import type { RefreshAuthorityRequirementsJob } from '../refresh-requirements.job.js';
import { type Caller, isHostOfficer } from './authority.access.js';
import { forbidden, profileMissing, reasonRequired } from './authority.errors.js';
import type { AuthorityRegisterRepository, ProfileRow } from './authority-register.repository.js';

const toProfile = (row: ProfileRow): AuthorityProfile => ({
  jurisdiction:
    row.freeZone === null
      ? { level: 'emirate', emirate: row.emirate }
      : { level: 'free_zone', emirate: row.emirate, code: row.freeZone },
  attributes: row.attributes as AuthorityProfile['attributes'],
});

/** The jurisdiction of a stored profile, as the rules read it. */
export const jurisdictionOf = (row: ProfileRow): Jurisdiction =>
  jurisdictionSchema.parse(toProfile(row).jurisdiction);

const toView = (row: ProfileRow | null): AuthorityProfileView => ({
  profile: row === null ? null : toProfile(row),
  rowVersion: row?.rowVersion ?? 0,
  visitNoticeDays: row?.visitNoticeDays ?? DEFAULT_VISIT_NOTICE_DAYS,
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
  readonly planner: Pick<AuthorityRequirementGenerator, 'wouldDrop'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly outbox: Pick<Outbox, 'emit'>;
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
    { reason, visitNoticeDays, ...profile }: AuthorityProfileSave,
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
    if (stored !== null) {
      await this.takeOffGates(tx, caller, { jurisdiction, attributes }, reason);
    }
    const values = {
      tenantId: principal.tenantId,
      projectId,
      jurisdictionLevel: jurisdiction.level,
      emirate: jurisdiction.level === 'federal' ? '' : jurisdiction.emirate,
      freeZone: jurisdiction.level === 'free_zone' ? jurisdiction.code : null,
      attributes,
      // Left out, the stored setting stays.
      ...(visitNoticeDays === undefined ? {} : { visitNoticeDays }),
      updatedBy: principal.userId,
    };
    const row = await repository.saveProfile(tx, values, { first: stored === null });
    // Two first saves at once: the second one read no row and must not replace the first.
    if (row === null) throw new StaleVersionError(0, 1);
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

  /**
   * A required item that the new facts drop leaves its gate only with a reason, which stays on the
   * item and in the history, and the developer's approvers are told.
   */
  private async takeOffGates(
    tx: TenantTransaction,
    caller: Caller,
    facts: ReturnType<typeof parseProfile>,
    reason: string | undefined,
  ): Promise<void> {
    const { repository, planner, moneyGuard, audit, outbox } = this.deps;
    const { principal, projectId } = caller;
    const dropped = new Set(await planner.wouldDrop(tx, await this.factsInput(tx, caller, facts)));
    const leaving = (await repository.list(tx, projectId)).filter(
      (row) =>
        dropped.has(row.requirementKey) &&
        row.gateKey !== null &&
        row.ruleStatus === 'required' &&
        row.decision === 'open' &&
        row.applicability !== 'not_applicable',
    );
    if (leaving.length === 0) return;
    if (reason === undefined) throw reasonRequired(leaving.map((row) => row.ref));
    moneyGuard.checkAll({ reason });
    for (const row of leaving) {
      await repository.update(tx, row.id, { applicabilityReason: reason }, principal.userId);
      await audit.record(tx, {
        actorType: 'user',
        actorId: principal.userId,
        action: 'authority_requirement.removed_from_gate',
        recordType: 'authority_requirement',
        recordId: row.id,
        after: { gate: row.gateKey, reason },
      });
      await outbox.emit(tx, authorityRequirementRemovedFromGateV1, {
        aggregateId: row.id,
        aggregateVersion: row.rowVersion + 1,
        projectId,
        actor: { type: 'user', id: principal.userId },
        payload: {
          requirement_id: row.id,
          gate_key: z.enum(AUTHORITY_GATES).parse(row.gateKey),
        },
      });
    }
  }

  private async factsInput(
    tx: TenantTransaction,
    caller: Caller,
    facts: ReturnType<typeof parseProfile>,
  ) {
    const participants = await this.deps.repository.activeParticipants(tx, caller.projectId);
    return {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      ...facts,
      organisationsByPartyType: byPartyType(participants),
    };
  }

  /** Reads the facts and the companies in one transaction, then runs the job in its own. */
  async refresh(caller: Caller, scope: RequestScope): Promise<AuthorityRefreshResult> {
    this.assertHost(caller);
    const { repository, database, job } = this.deps;
    const { projectId } = caller;
    const input = await database.withScope(scope, async (tx) => {
      const stored = await repository.profile(tx, projectId);
      if (stored === null) throw profileMissing();
      return this.factsInput(tx, caller, parseProfile(toProfile(stored)));
    });
    return job.run(input, { userId: caller.principal.userId, scope });
  }

  private assertHost(caller: Caller): void {
    if (!isHostOfficer(caller)) throw forbidden();
  }
}
