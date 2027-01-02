/**
 * The warnings of documents that are about to expire or have (design
 * `docs/design/staff-and-company-documents.md` section 5). No step happens when a date passes, so
 * a job looks: company by company, inside that company's own scope, so row security decides what
 * it reads and writes and no login of its own is needed. A warning is a note to the people who
 * keep the papers; it blocks nothing.
 */
import { complianceExpiryAlertDueV1, compliancePapersUnkeptV1 } from '@pm/contracts';
import {
  addDays,
  type CivilDate,
  civilDate,
  daysBetween,
  dubaiDateOf,
} from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { JobContext, JobRun } from '../../../platform/jobs/define-job.js';
import {
  DEFAULT_ALERT_OFFSETS_DAYS,
  DEFAULT_EXPIRED_REPEAT_DAYS,
} from '../staff-documents.schema.js';
import { alertStep } from './alert-step.js';
import { ExpiryWarningRepository, type NewNotice } from './expiry-warning.repository.js';
import { paperKeepers } from './paper-keepers.js';

/** The most days ahead any type may warn (the database holds the same limit). */
const FURTHEST_DAYS = 365;

interface Rules {
  readonly today: CivilDate;
  readonly offsetsDays: readonly number[];
  readonly expiredRepeatDays: number;
}

export interface ExpiryWarningDependencies {
  readonly database: Database;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly logger: EventLogger;
  readonly now?: () => Date;
}

export function expiryWarningRun(deps: ExpiryWarningDependencies): JobRun {
  const { database, outbox, logger, now = () => new Date() } = deps;
  const repository = new ExpiryWarningRepository();

  /**
   * Nobody to warn: the company's administrators are asked to appoint someone, once a month. No
   * warning is recorded, so the first run after an appointment sends what is owed.
   */
  const askToAppoint = async (
    tx: TenantTransaction,
    tenantId: string,
    ownerOrgId: string,
    today: CivilDate,
  ): Promise<void> => {
    const month = `${today.slice(0, 7)}-01`;
    const id = await repository.askToAppoint(tx, tenantId, ownerOrgId, month);
    if (id === undefined) return;
    await outbox.emit(tx, compliancePapersUnkeptV1, {
      aggregateId: id,
      aggregateVersion: 1,
      projectId: null,
      actor: { type: 'organisation', id: ownerOrgId },
      payload: { owner_org_id: ownerOrgId },
    });
  };

  /** One company in one transaction: its notices and their events are written together. */
  const warn = async (
    tx: TenantTransaction,
    tenantId: string,
    ownerOrgId: string,
    rules: Rules,
  ): Promise<number> => {
    const due = await repository.dueDocuments(tx, ownerOrgId, addDays(rules.today, FURTHEST_DAYS));
    const notices: NewNotice[] = due.flatMap(({ offsetsDays, ...document }) => {
      const step = alertStep(
        daysBetween(rules.today, civilDate(document.dueOn)),
        offsetsDays.length > 0 ? offsetsDays : rules.offsetsDays,
        rules.expiredRepeatDays,
      );
      return step === undefined ? [] : [{ ...document, tenantId, ownerOrgId, step }];
    });
    if (notices.length === 0) return 0;
    if ((await paperKeepers(tx, ownerOrgId)).length === 0) {
      await askToAppoint(tx, tenantId, ownerOrgId, rules.today);
      return 0;
    }
    const added = await repository.addNew(tx, notices);
    const dueOn = new Map(due.map((document) => [document.documentId, document.dueOn]));
    for (const notice of added) {
      await outbox.emit(tx, complianceExpiryAlertDueV1, {
        aggregateId: notice.id,
        aggregateVersion: 1,
        projectId: null,
        actor: { type: 'organisation', id: ownerOrgId },
        payload: {
          owner_org_id: ownerOrgId,
          document_kind: notice.documentKind,
          document_id: notice.documentId,
          // The expiry date itself is the last valid day.
          state: (dueOn.get(notice.documentId) ?? '') < rules.today ? 'expired' : 'expiring',
        },
      });
    }
    return added.length;
  };

  return async ({ signal, state }: JobContext) => {
    const counts = { companies: 0, warnings: 0, failed: 0 };
    const tenantId = await tenantOfInstallation(database);
    if (tenantId === undefined) {
      logger.warn({ job: 'staff-documents.expiry-warnings' }, 'no single tenant: nothing warned');
      return counts;
    }
    const after = await state.read();
    const { companies, settings } = await database.withTenant(tenantId, async (tx) => ({
      companies: await repository.companiesAfter(tx, after),
      settings: await repository.settings(tx),
    }));
    const rules: Rules = {
      today: dubaiDateOf(now()),
      offsetsDays: settings?.offsetsDays ?? DEFAULT_ALERT_OFFSETS_DAYS,
      expiredRepeatDays: settings?.expiredRepeatDays ?? DEFAULT_EXPIRED_REPEAT_DAYS,
    };
    let reached = after;
    for (const organisationId of companies) {
      if (signal.aborted) {
        await state.write(reached);
        return counts;
      }
      counts.companies += 1;
      try {
        counts.warnings += await database.withScope(
          { tenantId, partyOrgId: organisationId },
          (tx) => warn(tx, tenantId, organisationId, rules),
        );
      } catch (error) {
        // One company that fails does not hold up the rest; the next run tries it again.
        counts.failed += 1;
        logger.warn(
          { organisationId, code: 'EXPIRY_WARNING_FAILED', cause: errorClassName(error) },
          'the expiry warnings of a company could not be written; the next run tries again',
        );
      }
      reached = organisationId;
    }
    await state.write(undefined);
    return counts;
  };
}
