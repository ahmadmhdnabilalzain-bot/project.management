import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { PROBLEM_CODES, type RevealReason } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { ColumnEncryption } from '../../platform/crypto/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { type CompanyActor, companyScope } from './company-actor.js';
import { documentNumberBinding } from './person-document-number.js';
import { PersonDocumentService } from './person-document.service.js';
import { personDocuments } from './person.schema.js';
import { notFound, typeNotApplicable } from './staff-documents.errors.js';

/** Design staff documents 3.4, a product default: numbers one person may see in an hour. */
export const REVEALS_PER_HOUR = 30;
const SECONDS_PER_HOUR = 3600;
/**
 * The audit log keeps state as a hash, so the reason is the last part of the action, where an
 * auditor can read and filter it.
 */
const REVEALED = 'person_document.revealed';

/** 429: this person has seen as many numbers as an hour allows. */
export class RevealLimitError extends DomainError {
  readonly retryAfterSeconds = SECONDS_PER_HOUR;

  constructor() {
    super(
      PROBLEM_CODES.rateLimited,
      429,
      `No more than ${String(REVEALS_PER_HOUR)} numbers can be shown in an hour.`,
    );
  }
}

/**
 * The one way to read the full number of a person's document. Each reveal is written to the audit
 * log, with its reason and without the number, in the transaction that reads it: no answer leaves
 * unrecorded.
 */
@Injectable()
export class PersonDocumentRevealService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(ColumnEncryption) private readonly encryption: ColumnEncryption,
    @Inject(PersonDocumentService) private readonly documents: PersonDocumentService,
    @InjectPinoLogger(PersonDocumentRevealService.name) private readonly logger: PinoLogger,
  ) {}

  async reveal(
    actor: CompanyActor,
    personId: string,
    documentId: string,
    reasonCode: RevealReason,
  ): Promise<{ number: string }> {
    return this.database.withScope(companyScope(actor), async (tx) => {
      // Refuses another company's document, and a health one without the health permission.
      await this.documents.authorise(tx, actor, personId, documentId, 'view');
      await this.requireUnderLimit(tx, actor);
      const [row] = await tx
        .select({ sealed: personDocuments.numberEnc })
        .from(personDocuments)
        .where(and(eq(personDocuments.id, documentId), isNull(personDocuments.deletedAt)));
      if (row === undefined) throw notFound();
      if (row.sealed === null) throw typeNotApplicable('This document has no number.');
      const number = await this.encryption.decryptText(tx, {
        subjectId: personId,
        envelope: row.sealed,
        binding: documentNumberBinding(documentId),
      });
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: `${REVEALED}.${reasonCode}`,
        recordType: 'person_document',
        recordId: documentId,
        after: { personId },
      });
      this.logger.info({ documentId, reasonCode }, 'Document number revealed');
      return { number };
    });
  }

  /**
   * Opening the scan of a document shows its number too: the same reason, the same hourly limit
   * and the same line in the audit log, in the transaction that hands out the link.
   */
  async recordScanOpened(
    tx: TenantTransaction,
    actor: CompanyActor,
    { personId, documentId }: { readonly personId: string; readonly documentId: string },
    reasonCode: RevealReason,
  ): Promise<void> {
    await this.requireUnderLimit(tx, actor);
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: `${REVEALED}.scan.${reasonCode}`,
      recordType: 'person_document',
      recordId: documentId,
      after: { personId },
    });
  }

  private async requireUnderLimit(tx: TenantTransaction, actor: CompanyActor): Promise<void> {
    // Held to the end of the transaction, so that parallel requests are counted.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`pm.reveals:${actor.userId}`}, 0))`,
    );
    const { rows } = await tx.execute<{ shown: number }>(
      sql`select count(*)::int as shown from audit_event
           where actor_id = ${actor.userId} and starts_with(action, ${`${REVEALED}.`})
             and occurred_at > now() - interval '1 hour'`,
    );
    if ((rows[0]?.shown ?? 0) >= REVEALS_PER_HOUR) throw new RevealLimitError();
  }
}
