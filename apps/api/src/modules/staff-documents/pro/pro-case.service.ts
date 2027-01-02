import type {
  ListProCasesQuery,
  ProCaseAction,
  ProCaseCommand,
  ProCaseDetailResponse,
  ProCaseList,
  ProCaseResponse,
} from '@pm/contracts';
import { recordParamSchema } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { forbidden } from '../../../platform/authz/authz-errors.js';
import { type CompanyActor, companyScope, mayCompany } from '../company-actor.js';
import { assertCompanyCurrent } from '../company-currency.js';
import { companyDocuments } from '../company-document.schema.js';
import { decodeCursor, pageOf } from '../cursor.js';
import { personDocuments } from '../person.schema.js';
import { notFound, proCaseStateInvalid, proRenewalMissing } from '../staff-documents.errors.js';
import { isLive, needsRenewal, TRANSITIONS } from './pro-case-rules.js';
import { ProCaseLog } from './pro-case-log.js';
import { ProCaseNotices } from './pro-case-notices.js';
import {
  caseDetail,
  caseResponse,
  caseResponses,
  namedBy,
  type ProCaseRow,
  reachableBy,
  seesEveryCase,
} from './pro-case.reads.js';
import { proCaseItems, proCases } from './pro-case.schema.js';

const cursorShape = recordParamSchema.array().length(1);
const NO_TARGET = '9999-12-31';

/** The cases of a company, and the moves that take one from open to closed (design 6.3, 6.6). */
@Injectable()
export class ProCaseService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProCaseLog) private readonly log: ProCaseLog,
    @Inject(ProCaseNotices) private readonly notices: ProCaseNotices,
  ) {}

  /** Soonest target first; those without a date last. */
  async list(actor: CompanyActor, query: ListProCasesQuery): Promise<ProCaseList> {
    const after =
      query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorShape)[0];
    const target = sql`coalesce(${proCases.targetDate}, ${NO_TARGET}::date)`;
    return this.database.withScope(companyScope(actor), async (tx) => {
      const rows = await tx
        .select()
        .from(proCases)
        .where(
          and(
            reachableBy(actor),
            query.status === undefined ? undefined : eq(proCases.status, query.status),
            after === undefined
              ? undefined
              : sql`(${target}, ${proCases.id}) > (
                  select coalesce(a.target_date, ${NO_TARGET}::date), a.id from pro_case a
                   where a.id = ${after})`,
          ),
        )
        .orderBy(target, proCases.id)
        .limit(query.limit + 1);
      const { data, page } = pageOf(rows, query.limit, (row) => [row.id]);
      return { data: await caseResponses(tx, data), page };
    });
  }

  /** A PRO reads the papers of a live case only; each such read is audited. */
  async get(actor: CompanyActor, caseId: string): Promise<ProCaseDetailResponse> {
    return this.database.withScope(companyScope(actor), async (tx) => {
      const row = await this.find(tx, actor, caseId);
      const withItems = seesEveryCase(actor) || isLive(row.status);
      const detail = await caseDetail(tx, row, withItems);
      if (withItems) await this.log.seen(tx, actor, row, 'pro_case.viewed');
      return detail;
    });
  }

  /** Throws 404 unless the caller reaches the case. */
  async find(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    lock = false,
  ): Promise<ProCaseRow> {
    const query = tx
      .select()
      .from(proCases)
      .where(and(eq(proCases.id, caseId), reachableBy(actor)));
    const [row] = await (lock ? query.for('update') : query);
    if (row === undefined) throw notFound();
    return row;
  }

  async commandIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    command: ProCaseCommand,
    expected: number,
    note: string | undefined,
  ): Promise<ProCaseResponse> {
    const move = TRANSITIONS[command];
    const before = await this.find(tx, actor, caseId, true);
    this.requireMover(actor, move.by);
    assertRowVersionMatches(expected, before.rowVersion);
    if (!(move.from as readonly string[]).includes(before.status)) throw proCaseStateInvalid();
    if (move.needsNote === true && note === undefined) {
      throw RequestValidationError.fromZod(
        new z.ZodError([{ code: 'custom', path: ['note'], message: 'A reason is required.' }]),
      );
    }
    // Cancelling only ends the PRO's access, so it is done for a company that left as well.
    if (command !== 'cancel') await assertCompanyCurrent(tx, actor, before.companyOrgId);
    if (command === 'complete' && needsRenewal(before.requestedAction as ProCaseAction)) {
      await this.addRenewals(tx, actor, before);
    }
    const closes = !isLive(move.to);
    const [after] = await tx
      .update(proCases)
      .set({
        status: move.to,
        ...(move.by === 'pro' ? { assignedPro: actor.userId } : {}),
        ...(closes ? { closedAt: sql`now()` } : {}),
        updatedAt: sql`now()`,
        updatedBy: actor.userId,
        rowVersion: before.rowVersion + 1,
      })
      .where(eq(proCases.id, caseId))
      .returning();
    if (after === undefined) throw notFound();
    const lineId = await this.log.changed(tx, actor, after, 'status_changed', note);
    if (after.status === 'blocked' || after.status === 'completed') {
      await this.notices.tell(tx, actor, after.status, { caseId, lineId });
    }
    return caseResponse(tx, after);
  }

  private requireMover(actor: CompanyActor, by: 'pro' | 'company'): void {
    if (!mayCompany(actor, by === 'pro' ? 'pro_case:process' : 'pro_case:assign')) {
      throw forbidden();
    }
  }

  /** The renewed paper of each subject joins the case; while one is missing it is not done. */
  private async addRenewals(
    tx: TenantTransaction,
    actor: CompanyActor,
    row: ProCaseRow,
  ): Promise<void> {
    const subjects = await tx
      .select()
      .from(proCaseItems)
      .where(and(namedBy(row.id), eq(proCaseItems.itemRole, 'subject')));
    const ofPeople = subjects.flatMap((item) => item.personDocumentId ?? []);
    const ofCompany = subjects.flatMap((item) => item.companyDocumentId ?? []);
    const people =
      ofPeople.length === 0
        ? []
        : await tx
            .select({ id: personDocuments.id, supersedesId: personDocuments.supersedesId })
            .from(personDocuments)
            .where(
              and(
                inArray(personDocuments.supersedesId, ofPeople),
                ne(personDocuments.state, 'draft'),
                isNull(personDocuments.deletedAt),
              ),
            );
    const company =
      ofCompany.length === 0
        ? []
        : await tx
            .select({ id: companyDocuments.id, supersedesId: companyDocuments.supersedesId })
            .from(companyDocuments)
            .where(
              and(
                inArray(companyDocuments.supersedesId, ofCompany),
                ne(companyDocuments.state, 'draft'),
                isNull(companyDocuments.deletedAt),
              ),
            );
    const renewals = [
      ...people.map(({ id }) => ({ personDocumentId: id })),
      ...company.map(({ id }) => ({ companyDocumentId: id })),
    ];
    const renewed = new Set([...people, ...company].map((paper) => paper.supersedesId));
    // A case with no paper left has nothing to show as renewed.
    if (subjects.length === 0 || [...ofPeople, ...ofCompany].some((id) => !renewed.has(id))) {
      throw proRenewalMissing();
    }
    await tx
      .insert(proCaseItems)
      .values(
        renewals.map((paper) => ({
          tenantId: actor.tenantId,
          ownerOrgId: actor.orgId,
          caseId: row.id,
          itemRole: 'renewal',
          addedBy: actor.userId,
          ...paper,
        })),
      )
      .onConflictDoNothing();
  }
}
