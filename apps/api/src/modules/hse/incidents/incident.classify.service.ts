/**
 * Classifying an incident (design `04-hse-incidents.md` §4.2): the classes, their history and the
 * authority notices the rule packs name, in one write. A person classifies; nothing is guessed
 * from the text.
 */
import { type ClassifyIncident, containsPersonalIdentifier } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { AUTHORITY_AREAS, incidentClocks, type RuleRegistry } from '@pm/rules';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, dubaiDateOf } from '../../../platform/calendar/index.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { Caller } from '../hse.commands.js';
import { referenceInvalid } from '../hse.errors.js';
import { classFits } from './domain/classification.js';
import { plannedNotices, type PlannedNotice } from './domain/notice.js';
import { assertHandles } from './incident.access.js';
import { identifierInText, notClassifiable, reasonRequired } from './incident.errors.js';
import type { IncidentNoticeRepository, NoticeRow } from './incident.notice.repository.js';
import type { IncidentReads } from './incident.read.js';
import type { CaseRow, IncidentRepository, StoredIncident } from './incident.repository.js';

const CLASSIFIABLE: ReadonlySet<string> = new Set([
  'reported',
  'classified',
  'investigating',
  'actions_open',
]);

export interface ClassifyDependencies {
  readonly reads: IncidentReads;
  readonly incidents: IncidentRepository;
  readonly notices: IncidentNoticeRepository;
  readonly registry: RuleRegistry;
  readonly calendars: Pick<CalendarService, 'forTenant'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface ClassifyCommand {
  readonly caller: Caller;
  readonly id: string;
  readonly expectedRowVersion: number;
}

type Area = (typeof AUTHORITY_AREAS)[number];
const key = (notice: { ruleKey: string; step: number }) =>
  `${notice.ruleKey}#${String(notice.step)}`;

export class IncidentClassifyService {
  constructor(private readonly deps: ClassifyDependencies) {}

  async classify(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: ClassifyCommand,
    input: ClassifyIncident,
  ): Promise<void> {
    const { principal } = caller;
    const incident = await this.deps.reads.visible(tx, caller, id);
    assertHandles(principal, incident, 'incident:investigate');
    if (!CLASSIFIABLE.has(incident.status)) throw notClassifiable('Its stage takes no new class.');
    assertRowVersionMatches(expectedRowVersion, incident.rowVersion);
    const cases = await this.deps.incidents.cases(tx, id);
    const area = this.checked(incident, cases, input);
    const now = this.deps.clock.now();

    for (const one of input.cases) {
      await this.deps.notices.classifyCase(tx, one.caseId, one.injuryClass, one.lostDays);
    }
    const saved = await this.deps.notices.classify(tx, id, expectedRowVersion, {
      class: input.class,
      occurrenceType: input.occurrenceType ?? null,
      siteEmirate: input.emirate,
      siteAuthorityArea: area,
      status: incident.status === 'reported' ? 'classified' : incident.status,
      lostDaysTotal: input.cases.reduce((total, one) => total + one.lostDays, 0),
      updatedBy: principal.userId,
      updatedAt: now,
    });
    // Lost the race after the check above: the version moved on while this call ran.
    if (!saved) throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
    await this.deps.notices.history(tx, changedClasses(principal, incident, cases, input, now));
    await this.replaceNotices(tx, incident, input, area, now);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'incident.classified',
      recordType: 'incident',
      recordId: id,
      before: { class: incident.class },
      after: { class: input.class, emirate: input.emirate, authorityArea: area },
    });
  }

  /** Every rule of the body that needs no write. Returns the authority area. */
  private checked(
    incident: StoredIncident,
    cases: readonly CaseRow[],
    input: ClassifyIncident,
  ): Area | null {
    const given = new Set(input.cases.map((one) => one.caseId));
    if (
      given.size !== input.cases.length ||
      given.size !== cases.length ||
      cases.some((one) => !given.has(one.id))
    ) {
      throw referenceInvalid('cases');
    }
    if (
      !classFits(
        input.class,
        input.cases.map((one) => one.injuryClass),
      )
    ) {
      throw notClassifiable('The class is not the class of the gravest case.');
    }
    if (input.cases.some((one) => one.lostDays > 0 && one.injuryClass !== 'lost_time')) {
      throw notClassifiable('Only a lost time case has lost days.');
    }
    if (
      (input.class === 'dangerous_occurrence' || input.class === 'property_damage') &&
      input.occurrenceType === undefined
    ) {
      throw notClassifiable('Say what kind of occurrence it was.');
    }
    const area = AUTHORITY_AREAS.find((one) => one === input.authorityArea) ?? null;
    if (input.authorityArea !== undefined && area === null) {
      throw referenceInvalid('authorityArea');
    }
    const changes =
      incident.class !== null &&
      (incident.class !== input.class ||
        input.cases.some(
          (one) =>
            cases.find((stored) => stored.id === one.caseId)?.injuryClass !== one.injuryClass,
        ));
    if (changes && input.reason === undefined) throw reasonRequired();
    if (input.reason !== undefined) {
      if (containsPersonalIdentifier(input.reason)) throw identifierInText('reason');
      this.deps.moneyGuard.checkAll({ reason: input.reason });
    }
    return area;
  }

  /** What a person answered stays; a pending notice the new facts do not name is superseded. */
  private async replaceNotices(
    tx: TenantTransaction,
    incident: StoredIncident,
    input: ClassifyIncident,
    area: Area | null,
    now: Date,
  ): Promise<void> {
    const clocks = incidentClocks(this.deps.registry, {
      classes: [input.class, ...input.cases.map((one) => one.injuryClass)],
      dangerousOccurrence: input.class === 'dangerous_occurrence',
      emirate: input.emirate,
      authorityArea: area,
      at: dubaiDateOf(incident.occurredAt),
    });
    const calendar = await this.deps.calendars.forTenant(tx);
    const planned = new Map(
      plannedNotices(clocks, incident.occurredAt, calendar).map((one) => [key(one), one]),
    );
    const live = (await this.deps.notices.list(tx, incident.id)).filter(
      (notice) => notice.status !== 'superseded',
    );
    for (const notice of live) {
      if (notice.status === 'pending' && !planned.has(key(notice))) {
        await this.supersede(tx, notice, now);
      }
    }
    const answered = new Set(live.map(key));
    await this.deps.notices.insert(
      tx,
      [...planned.values()]
        .filter((one: PlannedNotice) => !answered.has(key(one)))
        .map((one) => ({
          ...one,
          tenantId: incident.tenantId,
          projectId: incident.projectId,
          incidentId: incident.id,
          triggerAt: incident.occurredAt,
          updatedAt: now,
        })),
    );
  }

  private async supersede(tx: TenantTransaction, notice: NoticeRow, now: Date): Promise<void> {
    const done = await this.deps.notices.change(tx, notice.id, notice.rowVersion, {
      status: 'superseded',
      updatedAt: now,
    });
    if (!done) throw new StaleVersionError(notice.rowVersion, notice.rowVersion + 1);
  }
}

function changedClasses(
  principal: Principal,
  incident: StoredIncident,
  cases: readonly CaseRow[],
  input: ClassifyIncident,
  now: Date,
) {
  const base = {
    tenantId: incident.tenantId,
    projectId: incident.projectId,
    incidentId: incident.id,
    reason: input.reason,
    byUserId: principal.userId,
    at: now,
  };
  const ofCases = input.cases.flatMap((one) => {
    const before = cases.find((stored) => stored.id === one.caseId)?.injuryClass ?? null;
    return before === one.injuryClass
      ? []
      : [{ ...base, caseId: one.caseId, classBefore: before, classAfter: one.injuryClass }];
  });
  return incident.class === input.class
    ? ofCases
    : [{ ...base, caseId: null, classBefore: incident.class, classAfter: input.class }, ...ofCases];
}
