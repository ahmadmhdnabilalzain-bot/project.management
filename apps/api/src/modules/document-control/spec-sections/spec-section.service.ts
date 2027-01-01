import type {
  CreateSpecSectionRequest,
  ListSpecSectionsQuery,
  SpecSection,
  SpecSectionImport,
  SpecSectionPage,
  SpecSectionRow,
  UpdateSpecSectionRequest,
} from '@pm/contracts';
import { z } from 'zod';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { CloseoutRepository } from '../closeout/closeout.repository.js';
import { loadPoints, unansweredOf } from '../closeout/closeout.points.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from '../submittals/submittal.model.js';
import { outcomeOf } from '../submittals/submittal.mapper.js';
import type { SubmittalRepository } from '../submittals/submittal.repository.js';
import { readSectionFile } from './domain/section-file.js';
import { progressOf, sectionCounts, type SectionCounts } from './domain/section-status.js';
import * as repository from './spec-section.repository.js';
import type { StoredSection } from './spec-section.repository.js';
import { sectionKey } from './section-key.js';
import { duplicateSection, sectionNotFound } from './spec-section.errors.js';

const SECTION_CURSOR: CursorList<{ after: string }> = {
  name: 'document-control.spec-sections',
  sort: 'sectionNo',
  position: z.strictObject({ after: z.string() }),
};

/** Submittals read at a time while the sections of one page are counted. */
const COUNT_BATCH = 200;

const RECORD_TYPE = 'spec_section';

export interface SpecSectionDependencies {
  readonly submittals: Pick<SubmittalRepository, 'page'>;
  readonly closeout: CloseoutRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly cursors: CursorSigner;
}

const toSection = (row: StoredSection): SpecSection => ({
  id: row.id,
  sectionNo: row.sectionNo,
  titleEn: row.titleEn,
  titleAr: row.titleAr,
  division: row.division,
  status: row.status,
  source: row.source,
  rowVersion: row.rowVersion,
});

/**
 * The index of specification sections (design 02 §2.5.1b). Every method runs inside the caller's
 * `withScope` transaction. The sections are the project's; the counts are the caller's own, from
 * the submittals row security and the policy let it read.
 */
export class SpecSectionService {
  constructor(private readonly deps: SpecSectionDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    query: ListSpecSectionsQuery,
  ): Promise<SpecSectionPage> {
    const { limit, cursor, q: search } = query;
    const scope = { tenantId: caller.tenantId, filters: { projectId, q: search } };
    const after =
      cursor === undefined
        ? undefined
        : this.deps.cursors.decode(SECTION_CURSOR, scope, cursor).after;
    const rows = await repository.page(tx, projectId, { after, search, limit: limit + 1 });
    const items = rows.slice(0, limit);
    const counts = sectionCounts(
      await this.submittalsOf(
        tx,
        projectId,
        access,
        items.map((row) => row.id),
      ),
    );
    const data: SpecSectionRow[] = [];
    for (const row of items) data.push(await this.row(tx, row, counts.get(row.id)));
    const last = items.at(-1);
    return {
      data,
      page: {
        limit,
        nextCursor:
          rows.length > limit && last !== undefined
            ? this.deps.cursors.encode(SECTION_CURSOR, scope, { after: last.sectionNo })
            : null,
      },
    };
  }

  async create(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    projectId: string,
    input: CreateSpecSectionRequest,
  ): Promise<SpecSection> {
    const [row] = await repository
      .insert(tx, [this.newRow(caller, projectId, input, 'manual')])
      .catch((error: unknown) => {
        throw isUniqueViolation(error, 'spec_sections_number_uq')
          ? duplicateSection(input.sectionNo)
          : error;
      });
    if (row === undefined) throw new Error('An inserted section returns its row.');
    await this.note(tx, caller, 'spec_section.created', row.id, { after: toSection(row) });
    return toSection(row);
  }

  async update(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    projectId: string,
    id: string,
    input: UpdateSpecSectionRequest,
    expectedRowVersion: number,
  ): Promise<SpecSection> {
    const before = await repository.find(tx, projectId, id);
    if (before === undefined) throw sectionNotFound();
    assertRowVersionMatches(expectedRowVersion, before.rowVersion);
    const row = await repository.update(tx, id, caller.userId, input);
    await this.note(tx, caller, 'spec_section.updated', id, {
      before: toSection(before),
      after: toSection(row),
    });
    return toSection(row);
  }

  /** Adds the new numbers and updates the changed ones. A row is never removed by a file. */
  async import(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    projectId: string,
    csv: string,
  ): Promise<SpecSectionImport> {
    const file = readSectionFile(csv);
    const held = new Map(
      (
        await repository.byNumbers(
          tx,
          projectId,
          file.rows.map((row) => row.sectionNo),
        )
      ).map((row) => [sectionKey(row.sectionNo), row]),
    );
    const added = file.rows.filter((row) => !held.has(sectionKey(row.sectionNo)));
    const changed = file.rows.flatMap((row) => {
      const old = held.get(sectionKey(row.sectionNo));
      // A column the file leaves empty keeps what the index holds.
      const { sectionNo: _, ...fields } = row;
      const differs =
        old !== undefined &&
        Object.entries(fields).some(([key, value]) => old[key as keyof typeof fields] !== value);
      return differs ? [{ old, fields }] : [];
    });
    await repository
      .insert(
        tx,
        added.map((row) => this.newRow(caller, projectId, row, 'imported')),
      )
      .catch((error: unknown) => {
        // Someone added one of these numbers since they were read.
        throw isUniqueViolation(error, 'spec_sections_number_uq')
          ? duplicateSection('of the file')
          : error;
      });
    for (const { old, fields } of changed) {
      await repository.update(tx, old.id, caller.userId, fields);
    }
    const result = {
      added: added.length,
      updated: changed.length,
      unchanged: file.rows.length - added.length - changed.length,
      ignoredColumns: [...file.ignoredColumns],
    };
    await this.note(tx, caller, 'spec_section.imported', projectId, { after: result });
    return result;
  }

  private async submittalsOf(
    tx: TenantTransaction,
    projectId: string,
    access: SubmittalAccess,
    sectionIds: readonly string[],
  ): Promise<Submittal[]> {
    const found: Submittal[] = [];
    if (sectionIds.length === 0) return found;
    let after: { at: string; id: string } | undefined;
    for (;;) {
      const page = await this.deps.submittals.page(tx, projectId, {
        specSectionIds: sectionIds,
        limit: COUNT_BATCH,
        ...(after === undefined ? {} : { after }),
      });
      found.push(...page.items.filter((row) => access.mayView(row)));
      const last = page.items.at(-1);
      if (!page.more || last === undefined) return found;
      after = { at: last.cursorAt, id: last.id };
    }
  }

  private async row(
    tx: TenantTransaction,
    section: StoredSection,
    counts: SectionCounts | undefined,
  ): Promise<SpecSectionRow> {
    const latest = counts?.latest;
    return {
      ...toSection(section),
      submittalCount: counts?.submittalCount ?? 0,
      relatedCount: counts?.relatedCount ?? 0,
      progress: progressOf(latest?.state),
      outcomeCode: latest === undefined ? null : outcomeOf(latest.state).outcomeCode,
      openPointCount: latest === undefined ? 0 : await this.openPoints(tx, latest),
    };
  }

  /** Points the contractor still has to answer: in its draft, or in the revision to come. */
  private async openPoints(tx: TenantTransaction, latest: Submittal): Promise<number> {
    const { id, revisionNo, state } = latest;
    const answered = ['returned', 'rejected', 'approved_with_comments'].includes(state);
    if (state !== 'draft' && !answered) return 0;
    const dueOn = state === 'draft' ? revisionNo : revisionNo + 1;
    return unansweredOf(await loadPoints(tx, this.deps.closeout, id, dueOn), dueOn);
  }

  private newRow(
    caller: SubmittalCaller,
    projectId: string,
    input: CreateSpecSectionRequest,
    source: 'manual' | 'imported',
  ) {
    return {
      ...input,
      tenantId: caller.tenantId,
      projectId,
      ownerOrgId: caller.orgId,
      source,
      createdBy: caller.userId,
      updatedBy: caller.userId,
    };
  }

  private async note(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    action: string,
    recordId: string,
    change: { before?: object; after: object },
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: RECORD_TYPE,
      recordId,
      ...(change as { before?: Record<string, unknown>; after: Record<string, unknown> }),
    });
  }
}
