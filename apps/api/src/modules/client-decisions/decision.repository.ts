import { DECISION_SETTING_DEFAULTS, type ListDecisionsQuery } from '@pm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  clientDecisionFiles,
  clientDecisionLinks,
  clientDecisionOptions,
  clientDecisions,
  clientDecisionSettings,
  clientDecisionUpdates,
  contractParty,
  grtAttachments,
  locationNodes,
  organisations,
  participants,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Decision, DecisionAttributes } from './decision.model.js';
import { DECISION_RECORD_TYPE, SENDING_UPDATE_KINDS } from './decision.schema.js';
import { onSentPlace, sentPlace } from './decision.sent-place.js';
import { UNSENT_CHANGE_STATES } from './decision.sent-version.js';

/** One parameter whatever the number of combinations, matched by a hashed sub-query. */
function hasFactsOf(readable: readonly DecisionAttributes[], shown: Shown) {
  const facts = readable.map((fact) => ({
    o: fact.ownerOrgId,
    c: fact.createdBy ?? '',
    d: fact.disciplineCode ?? '',
    p: fact.locationPath ?? '',
  }));
  return sql`(
      ${clientDecisions.ownerOrgId}::text,
      coalesce(${clientDecisions.createdBy}::text, ''),
      coalesce(${shown.discipline}, ''),
      coalesce(${shown.locationPath}, '')
    ) in (
      select o, c, d, p
        from jsonb_to_recordset(${JSON.stringify(facts)}::jsonb) as fact(o text, c text, d text, p text)
    )`;
}

/**
 * The columns the list filters, sorts and decides reading by, as the company reads them: the value
 * last sent where the record holds changes that have not gone to this company.
 */
function shownTo(orgId: string) {
  const states = sql.join(
    UNSENT_CHANGE_STATES.map((state) => sql`${state}`),
    sql`, `,
  );
  const behind = sql`(${clientDecisions.sentContent} is not null
    and ${clientDecisions.ownerOrgId} <> ${orgId}::uuid
    and ${clientDecisions.status} in (${states}))`;
  const read = (key: string) => sql`(${clientDecisions.sentContent}->'fields'->>${key})`;
  return {
    behind,
    category: sql<string>`case when ${behind} then ${read('category')} else ${clientDecisions.category} end`,
    sourceKind: sql<string>`case when ${behind} then ${read('sourceKind')} else ${clientDecisions.sourceKind} end`,
    dueOn: sql<string>`case when ${behind} then ${read('dueOn')}::date else ${clientDecisions.dueOn} end`,
    critical: sql<boolean>`case when ${behind} then ${read('criticalToHandover')}::boolean else ${clientDecisions.criticalToHandover} end`,
    discipline: sql<
      string | null
    >`case when ${behind} then ${read('disciplineCode')} else ${clientDecisions.disciplineCode} end`,
    locationPath: sql<
      string | null
    >`case when ${behind} then ${sentPlace.path}::text else ${locationNodes.path}::text end`,
  };
}

type Shown = ReturnType<typeof shownTo>;

/**
 * Undecided with at least one working day behind it: exactly the rows the register marks overdue.
 * `before` is the latest working day up to today.
 */
const late = (dueOn: SQL, before: string) =>
  sql`(${clientDecisions.status} in ('open', 'returned') and ${dueOn} < ${before}::date)`;

export interface DecisionPosition {
  readonly dueOn: string;
  readonly id: string;
}

const raiser = alias(organisations, 'decision_raiser');
const affected = alias(organisations, 'decision_affected');
const addressed = alias(organisations, 'decision_addressed');

export interface ProjectParty {
  readonly participantId: string;
  readonly partyType: string;
}

/** Reads of the decision family. Row security decides what each company gets back. */
export class DecisionRepository {
  private rows(tx: TenantTransaction) {
    return tx
      .select({
        ...getTableColumns(clientDecisions),
        raisedByOrgName: raiser.legalNameEn,
        affectedOrgName: affected.legalNameEn,
        addressedOrgName: addressed.legalNameEn,
        locationPath: locationNodes.path,
        sentLocationPath: sentPlace.path,
      })
      .from(clientDecisions)
      .innerJoin(raiser, eq(raiser.id, clientDecisions.ownerOrgId))
      .innerJoin(affected, eq(affected.id, clientDecisions.affectedOrgId))
      .innerJoin(addressed, eq(addressed.id, clientDecisions.addressedOrgId))
      .leftJoin(locationNodes, eq(locationNodes.id, clientDecisions.locationNodeId))
      .leftJoin(sentPlace, onSentPlace);
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<Decision | null> {
    const [row] = await this.rows(tx).where(
      and(eq(clientDecisions.projectId, projectId), eq(clientDecisions.id, id)),
    );
    return row ?? null;
  }

  async defaultLeadTime(tx: TenantTransaction, projectId: string): Promise<number> {
    const [settings] = await tx
      .select({ days: clientDecisionSettings.defaultLeadTimeWorkingDays })
      .from(clientDecisionSettings)
      .where(eq(clientDecisionSettings.projectId, projectId));
    return settings?.days ?? DECISION_SETTING_DEFAULTS.defaultLeadTimeWorkingDays;
  }

  /** Those of the named decisions that this company holds. */
  async named(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<readonly Decision[]> {
    return this.rows(tx).where(
      and(eq(clientDecisions.projectId, projectId), inArray(clientDecisions.id, [...ids])),
    );
  }

  /** By id alone, for a caller bound to the project already: the engine and its hooks. */
  async findById(tx: TenantTransaction, id: string): Promise<Decision | null> {
    const [row] = await this.rows(tx).where(eq(clientDecisions.id, id));
    return row ?? null;
  }

  /** The first lock of every write, so that two of them never pass each other. */
  async lock(tx: TenantTransaction, id: string): Promise<void> {
    await tx
      .select({ id: clientDecisions.id })
      .from(clientDecisions)
      .where(eq(clientDecisions.id, id))
      .for('update');
  }

  /** The facts the reading rule looks at, once per combination this company is shown. */
  async readingFacts(
    tx: TenantTransaction,
    projectId: string,
    callerOrgId: string,
  ): Promise<readonly DecisionAttributes[]> {
    const shown = shownTo(callerOrgId);
    return tx
      .selectDistinct({
        ownerOrgId: clientDecisions.ownerOrgId,
        createdBy: clientDecisions.createdBy,
        disciplineCode: shown.discipline,
        locationPath: shown.locationPath,
      })
      .from(clientDecisions)
      .leftJoin(locationNodes, eq(locationNodes.id, clientDecisions.locationNodeId))
      .leftJoin(sentPlace, onSentPlace)
      .where(eq(clientDecisions.projectId, projectId));
  }

  /**
   * By due date, the soonest first. `readable`, when given, keeps the rows whose facts are one of
   * these combinations.
   */
  async page(
    tx: TenantTransaction,
    projectId: string,
    query: Omit<ListDecisionsQuery, 'cursor' | 'limit'>,
    callerOrgId: string,
    after: DecisionPosition | undefined,
    limit: number,
    lateBefore: string,
    readable?: readonly DecisionAttributes[],
  ): Promise<readonly Decision[]> {
    const when = <T>(value: T | undefined, condition: (value: T) => ReturnType<typeof eq>) =>
      value === undefined ? undefined : condition(value);
    const shown = shownTo(callerOrgId);
    return this.rows(tx)
      .where(
        and(
          eq(clientDecisions.projectId, projectId),
          when(query.status, (status) => eq(clientDecisions.status, status)),
          when(query.category, (category) => eq(shown.category, category)),
          when(query.sourceKind, (kind) => eq(shown.sourceKind, kind)),
          when(query.addressedOrgId, (id) => eq(clientDecisions.addressedOrgId, id)),
          when(query.affectedOrgId, (id) => eq(clientDecisions.affectedOrgId, id)),
          when(query.raisedByOrgId, (id) => eq(clientDecisions.ownerOrgId, id)),
          when(query.dueBefore, (day) => lte(shown.dueOn, day)),
          when(query.dueAfter, (day) => gte(shown.dueOn, day)),
          when(query.overdue, (flag) =>
            flag === 'true' ? late(shown.dueOn, lateBefore) : not(late(shown.dueOn, lateBefore)),
          ),
          when(query.criticalToHandover, (flag) => eq(shown.critical, flag === 'true')),
          readable === undefined ? undefined : hasFactsOf(readable, shown),
          query.mine === undefined ? undefined : eq(clientDecisions.addressedOrgId, callerOrgId),
          after === undefined
            ? undefined
            : sql`(${shown.dueOn}, ${clientDecisions.id}) > (${after.dueOn}::date, ${after.id}::uuid)`,
        ),
      )
      .orderBy(asc(shown.dueOn), asc(clientDecisions.id))
      .limit(limit);
  }

  /** What the summary counts: every sent and undecided one, and those decided late lately. */
  async standing(
    tx: TenantTransaction,
    projectId: string,
    decidedSince: Date,
    callerOrgId: string,
    readable?: readonly DecisionAttributes[],
  ): Promise<readonly Decision[]> {
    return this.rows(tx).where(
      and(
        eq(clientDecisions.projectId, projectId),
        or(
          inArray(clientDecisions.status, ['open', 'returned']),
          and(
            eq(clientDecisions.status, 'decided'),
            gte(clientDecisions.decidedAt, decidedSince),
            gt(clientDecisions.decidedLateWorkingDays, 0),
          ),
        ),
        readable === undefined ? undefined : hasFactsOf(readable, shownTo(callerOrgId)),
      ),
    );
  }

  /** The decisions raised from this record, or linked to it, in the version this company reads. */
  async referring(
    tx: TenantTransaction,
    { projectId, kind, id }: { projectId: string; kind: string; id: string },
    callerOrgId: string,
  ): Promise<readonly Decision[]> {
    const linked = tx
      .select({ id: clientDecisionLinks.decisionId })
      .from(clientDecisionLinks)
      .where(and(eq(clientDecisionLinks.linkedKind, kind), eq(clientDecisionLinks.linkedId, id)));
    const live = or(
      and(eq(clientDecisions.sourceKind, kind), eq(clientDecisions.sourceRefId, id)),
      inArray(clientDecisions.id, linked),
    );
    // A link added or removed on a returned decision has not gone out yet.
    const links = JSON.stringify([{ linkedKind: kind, linkedId: id }]);
    const sent = sql`(
      (${clientDecisions.sentContent}->'fields'->>'sourceKind' = ${kind}
        and ${clientDecisions.sentContent}->'fields'->>'sourceRefId' = ${id})
      or ${clientDecisions.sentContent}->'links' @> ${links}::jsonb)`;
    const shown = shownTo(callerOrgId);
    return this.rows(tx)
      .where(
        and(
          eq(clientDecisions.projectId, projectId),
          sql`case when ${shown.behind} then ${sent} else ${live} end`,
        ),
      )
      .orderBy(asc(shown.dueOn), asc(clientDecisions.id));
  }

  async options(tx: TenantTransaction, decisionId: string) {
    return tx
      .select()
      .from(clientDecisionOptions)
      .where(eq(clientDecisionOptions.decisionId, decisionId))
      .orderBy(asc(clientDecisionOptions.optionNo));
  }

  async links(tx: TenantTransaction, decisionId: string) {
    return tx
      .select()
      .from(clientDecisionLinks)
      .where(eq(clientDecisionLinks.decisionId, decisionId))
      .orderBy(asc(clientDecisionLinks.createdAt), asc(clientDecisionLinks.id));
  }

  async files(tx: TenantTransaction, decisionId: string) {
    return tx
      .select()
      .from(clientDecisionFiles)
      .where(eq(clientDecisionFiles.decisionId, decisionId))
      .orderBy(asc(clientDecisionFiles.createdAt), asc(clientDecisionFiles.id));
  }

  async lastSentAt(tx: TenantTransaction, decisionId: string): Promise<Date | null> {
    const [row] = await tx
      .select({ at: clientDecisionUpdates.at })
      .from(clientDecisionUpdates)
      .where(
        and(
          eq(clientDecisionUpdates.decisionId, decisionId),
          inArray(clientDecisionUpdates.kind, [...SENDING_UPDATE_KINDS]),
        ),
      )
      .orderBy(desc(clientDecisionUpdates.at))
      .limit(1);
    return row?.at ?? null;
  }

  async updates(tx: TenantTransaction, decisionId: string) {
    return tx
      .select()
      .from(clientDecisionUpdates)
      .where(eq(clientDecisionUpdates.decisionId, decisionId))
      .orderBy(asc(clientDecisionUpdates.at), asc(clientDecisionUpdates.id));
  }

  /** Whether the file hangs on this decision. */
  async hasAttachment(tx: TenantTransaction, decisionId: string, attachmentId: string) {
    const [row] = await tx
      .select({ id: grtAttachments.id })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.id, attachmentId),
          eq(grtAttachments.recordType, DECISION_RECORD_TYPE),
          eq(grtAttachments.recordId, decisionId),
        ),
      );
    return row !== undefined;
  }

  /** The parts the company plays on the project now; none when it does not take part. */
  async partiesOf(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly ProjectParty[]> {
    return tx
      .select({ participantId: participants.id, partyType: participants.partyType })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(participants.createdAt), asc(participants.id));
  }

  /** The companies that take part in the project as one of these party types. */
  async companiesOfType(
    tx: TenantTransaction,
    projectId: string,
    partyTypes: readonly string[],
  ): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.partyType, [...partyTypes]),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.organisationId);
  }

  async companiesWithoutLogin(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .selectDistinct({ organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.accessMode, 'record_only'),
          isNull(participants.deletedAt),
        ),
      );
    return new Set(rows.map((row) => row.organisationId));
  }

  /** Record-only and login subcontractors this company appointed on the project. */
  async appointedSubcontractors(
    tx: TenantTransaction,
    projectId: string,
    employerOrgId: string,
  ): Promise<ReadonlySet<string>> {
    const employed = alias(contractParty, 'employed');
    const employing = alias(contractParty, 'employing');
    const appointee = alias(participants, 'appointee');
    const employer = alias(participants, 'employer');
    const rows = await tx
      .selectDistinct({ organisationId: appointee.organisationId })
      .from(employed)
      .innerJoin(
        employing,
        and(eq(employing.contractId, employed.contractId), eq(employing.role, 'employer')),
      )
      .innerJoin(appointee, eq(appointee.id, employed.participantId))
      .innerJoin(employer, eq(employer.id, employing.participantId))
      .where(
        and(
          eq(employed.role, 'contractor'),
          eq(appointee.projectId, projectId),
          eq(appointee.status, 'active'),
          isNull(appointee.deletedAt),
          eq(employer.organisationId, employerOrgId),
        ),
      );
    return new Set(rows.map((row) => row.organisationId));
  }

  async locationPath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const [row] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.id, id)));
    return row?.path ?? null;
  }

  async wbsExists(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.id, id)));
    return row !== undefined;
  }

  /** Every company active on the project, once for each part it holds, by name. */
  async companies(tx: TenantTransaction, projectId: string) {
    return tx
      .select({
        organisationId: participants.organisationId,
        name: organisations.legalNameEn,
        partyType: participants.partyType,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(organisations.legalNameEn, participants.organisationId);
  }
}
