import {
  type AcceptRequiredSubmittal,
  type BookQuery,
  type BookReadingResponse,
  DOCUMENT_CONTROL_PROBLEM_CODES,
  MAX_REQUIRED_SUBMITTALS,
  PROBLEM_CODES,
  type RequiredSubmittal,
  type RequiredSubmittals,
} from '@pm/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { filePartsOf } from '../../../platform/documents/jobs/file-text.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { sectionKey, sectionKeySql } from '../spec-sections/section-key.js';
import { specSections } from '../spec-sections/spec-section.schema.js';
import type { SubmittalRepository } from '../submittals/submittal.repository.js';
import { bookFiles, type BookReaderScope } from './book-source.js';
import { type BookLine, readBook } from './domain/read-book.js';
import { requiredSubmittals } from './required-submittal.schema.js';

/** Parts of at most 4,000 characters: some 8 million characters of one book. */
const MOST_PARTS = 2_000;

export interface BookCaller extends BookReaderScope {
  readonly userId: string;
}

export interface RequiredSubmittalDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly submittals: SubmittalRepository;
}

type Row = typeof requiredSubmittals.$inferSelect;

const toResponse = (row: Row): RequiredSubmittal => ({
  id: row.id,
  sectionNo: row.sectionNo,
  specSectionId: row.specSectionId,
  clause: row.clause,
  kind: row.kind,
  titleEn: row.titleEn,
  titleAr: row.titleAr,
  disciplineCode: row.disciplineCode,
  source: row.source,
  sourceId: row.sourceId,
  pageNo: row.pageNo,
  state: row.state,
  acceptedAt: row.acceptedAt.toISOString(),
});

const alreadyAccepted = () =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.requiredSubmittalAccepted,
    422,
    'This line is already on the list of what must be submitted.',
  );

interface Reading {
  readonly read: boolean;
  readonly truncated: boolean;
  readonly lines: readonly (BookLine & { readonly fileId: string })[];
}

export class RequiredSubmittalService {
  constructor(private readonly deps: RequiredSubmittalDependencies) {}

  read(caller: BookCaller, query: BookQuery): Promise<BookReadingResponse> {
    return this.scoped(caller, async (tx) => {
      const { read, truncated, lines } = await this.readingOf(tx, caller, query);
      const rows = await tx
        .select({ lineKey: requiredSubmittals.lineKey })
        .from(requiredSubmittals)
        .where(
          and(
            eq(requiredSubmittals.projectId, caller.projectId),
            eq(requiredSubmittals.state, 'accepted'),
          ),
        );
      const accepted = new Set(rows.map((row) => row.lineKey));
      return {
        read,
        truncated,
        lines: lines.map(({ fileId: _, ...line }) => ({
          ...line,
          accepted: accepted.has(line.key),
        })),
      };
    });
  }

  accept(
    caller: BookCaller,
    accept: AcceptRequiredSubmittal,
    mayWrite: (disciplineCode: string) => void,
  ): Promise<RequiredSubmittal> {
    return this.scoped(caller, async (tx) => {
      mayWrite(accept.disciplineCode);
      // The book is read again: clause, section and page are never the client's word.
      const { lines } = await this.readingOf(tx, caller, accept);
      const line = lines.find((one) => one.key === accept.key);
      if (line === undefined) {
        throw new DomainError(
          PROBLEM_CODES.referenceInvalid,
          422,
          'The file does not hold this line.',
          { fieldErrors: [{ path: 'key', message: 'Read the book again.' }] },
        );
      }
      const row = await this.insert(tx, {
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        ownerOrgId: caller.principal.orgId,
        sectionNo: line.sectionNo,
        specSectionId: await this.sectionOf(tx, caller.projectId, line.sectionNo),
        clause: line.clause,
        kind: accept.kind,
        titleEn: accept.titleEn,
        titleAr: accept.titleAr ?? null,
        disciplineCode: accept.disciplineCode,
        source: accept.source,
        sourceId: accept.sourceId,
        sourceFileId: line.fileId,
        pageNo: line.pageNo,
        lineKey: line.key,
        acceptedBy: caller.userId,
      });
      await this.note(tx, caller, 'required_submittal.accepted', row);
      return toResponse(row);
    });
  }

  list(caller: BookCaller): Promise<RequiredSubmittals> {
    return this.scoped(caller, async (tx) => {
      const rows = await tx
        .select()
        .from(requiredSubmittals)
        .where(eq(requiredSubmittals.projectId, caller.projectId))
        .orderBy(
          asc(requiredSubmittals.sectionNo),
          asc(requiredSubmittals.clause),
          asc(requiredSubmittals.id),
        )
        .limit(MAX_REQUIRED_SUBMITTALS);
      return { data: rows.map(toResponse) };
    });
  }

  /** Asking twice leaves it withdrawn, by whoever did so first. */
  withdraw(
    caller: BookCaller,
    id: string,
    mayWrite: (disciplineCode: string) => void,
  ): Promise<RequiredSubmittal> {
    return this.scoped(caller, async (tx) => {
      const [row] = await tx
        .select()
        .from(requiredSubmittals)
        .where(
          and(eq(requiredSubmittals.projectId, caller.projectId), eq(requiredSubmittals.id, id)),
        )
        .for('update');
      if (row === undefined) {
        throw new DomainError(PROBLEM_CODES.notFound, 404, 'This line does not exist.');
      }
      if (row.ownerOrgId !== caller.principal.orgId) {
        throw new DomainError(
          PROBLEM_CODES.forbidden,
          403,
          'Only the company that accepted this line withdraws it.',
        );
      }
      mayWrite(row.disciplineCode);
      if (row.state === 'withdrawn') return toResponse(row);
      const [changed] = await tx
        .update(requiredSubmittals)
        .set({ state: 'withdrawn', withdrawnBy: caller.userId, withdrawnAt: sql`now()` })
        .where(eq(requiredSubmittals.id, id))
        .returning();
      if (changed === undefined) throw new Error('Withdrawing the line changed no row.');
      await this.note(tx, caller, 'required_submittal.withdrawn', changed);
      return toResponse(changed);
    });
  }

  /** The lines of every file the person may have read of this record, each line once. */
  private async readingOf(
    tx: TenantTransaction,
    caller: BookCaller,
    query: BookQuery,
  ): Promise<Reading> {
    const { recordType, files } = await bookFiles(tx, caller, query, this.deps.submittals);
    const parts = await filePartsOf(tx, recordType, files, MOST_PARTS + 1);
    let truncated = parts.length > MOST_PARTS || parts.some((part) => part.truncated);
    const lines = new Map<string, BookLine & { fileId: string }>();
    for (const [fileId, ofFile] of Map.groupBy(parts.slice(0, MOST_PARTS), (part) => part.fileId)) {
      const reading = readBook(ofFile.map((part) => ({ pageNo: part.pageNo, text: part.body })));
      truncated ||= reading.truncated;
      for (const line of reading.lines) {
        if (!lines.has(line.key)) lines.set(line.key, { ...line, fileId });
      }
    }
    return { read: parts.length > 0, truncated, lines: [...lines.values()] };
  }

  private async sectionOf(
    tx: TenantTransaction,
    projectId: string,
    sectionNo: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ id: specSections.id })
      .from(specSections)
      .where(
        and(
          eq(specSections.projectId, projectId),
          eq(sectionKeySql(specSections.sectionNo), sectionKey(sectionNo)),
        ),
      );
    return row?.id ?? null;
  }

  /** The one accepted row per line is the database's rule, so two people cannot both add it. */
  private async insert(
    tx: TenantTransaction,
    values: typeof requiredSubmittals.$inferInsert,
  ): Promise<Row> {
    try {
      const [row] = await tx.insert(requiredSubmittals).values(values).returning();
      if (row === undefined) throw new Error('The insert returned no row.');
      return row;
    } catch (error) {
      if (isUniqueViolation(error, 'required_submittals_line_uq')) throw alreadyAccepted();
      throw error;
    }
  }

  private async note(
    tx: TenantTransaction,
    caller: BookCaller,
    action: 'required_submittal.accepted' | 'required_submittal.withdrawn',
    row: Row,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'required_submittal',
      recordId: row.id,
      after: toResponse(row),
    });
  }

  private scoped<T>(caller: BookCaller, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    const { principal, projectId } = caller;
    return this.deps.database.withScope(
      { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId },
      work,
    );
  }
}
