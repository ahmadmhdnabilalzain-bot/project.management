import type { ResourceContext } from '@pm/policy';
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { grtAttachments, organisations, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  readCanonicalCopy,
  requestCanonicalCopy,
} from '../../../platform/documents/jobs/request-canonical-copy.js';
import { readDrawingConversion } from '../../../platform/documents/jobs/request-drawing-conversion.js';
import { OverlayError } from '../../../platform/documents/overlay/errors.js';
import type { PrintCopy, PrintFonts } from '../../../platform/documents/overlay/print-copy.js';
import type { PrintCompositor } from '../../../platform/documents/overlay/sandbox.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../../platform/storage/index.js';
import { assertOwnKey } from '../../attachments/attachment.storage.js';
import { callStorage } from '../../attachments/storage-call.js';
import {
  changedWhilePrinting,
  notFound,
  notIssued,
  printBusy,
  printNotReady,
  printUnavailable,
  saveNotPermitted,
} from './drawing.errors.js';
import { revisionContext } from './drawing.resource.js';
import * as repository from './drawing.repository.js';
import type { RevisionRow } from './drawing.repository.js';
import type { DrawingCaller } from './drawing.service.js';
import { printMark } from './print-mark.js';
import { insertScanToken } from '../drawing-qr/drawing-qr.repository.js';
import { newScanToken, scanTokenHash } from '../drawing-qr/scan-token.js';
import type { PrintSlots } from './print-slots.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';

/** A larger drawing is not read into the API process. */
const MAX_PRINTED_BYTES = 100 * 1024 * 1024;

export interface DrawingPrintDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  readonly compositor: PrintCompositor;
  readonly fonts: () => Promise<PrintFonts>;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
  readonly slots: PrintSlots;
  readonly clock: Clock;
  /** Where people open the app; the QR code points there. */
  readonly webOrigin: string | undefined;
}

export interface PrintedDrawing {
  readonly pdf: Uint8Array;
  readonly filename: string;
  readonly stripPages: number;
  /** `841x594`: what paper to choose. */
  readonly sheetMm: string;
}

/** What is read before the copy is made, outside any transaction. */
interface Source {
  readonly revision: RevisionRow;
  readonly drawingNumber: string;
  readonly voided: boolean;
  readonly supersededByCode: string | null;
  readonly personName: string;
  readonly companyName: string;
  readonly storageKey: string;
  readonly sha256: string;
}

/**
 * The controlled print copy of a drawing (design 02 R-20). It is made from the canonical copy,
 * for the person who asks, stored nowhere, and recorded in the audit log before it is handed out.
 * A grant on the revision decides what is seen, and `mayPrint` decides who takes a copy of it.
 */
export class DrawingPrintService {
  constructor(private readonly deps: DrawingPrintDependencies) {}

  async print(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    mayPrint: (revision: ResourceContext) => boolean,
  ): Promise<PrintedDrawing> {
    const { webOrigin } = this.deps;
    if (webOrigin === undefined) {
      throw printUnavailable('Printing needs the address of the app, which is not configured.');
    }
    const source = await this.source(caller, drawingId, revisionId, mayPrint);
    const { revision } = source;
    // Each copy has a code of its own; it counts only once the print is recorded.
    const token = newScanToken();
    const url = `${webOrigin}/q/${token}`;
    const copy = await this.deps.slots(() => this.compose(source, url));
    await this.record(caller, drawingId, source, copy, token);
    return {
      pdf: copy.pdf,
      filename: `${source.drawingNumber}-${revision.code}-print.pdf`.replace(/[^\w.-]+/g, '-'),
      stripPages: copy.stripPages,
      sheetMm: [copy.sheet.width, copy.sheet.height]
        .map((points) => Math.round((points * 25.4) / 72))
        .join('x'),
    };
  }

  private async source(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    mayPrint: (revision: ResourceContext) => boolean,
  ): Promise<Source> {
    const found = await this.inProject(caller, async (tx) => {
      const [row] = await repository.selectRevisionWithDrawing(tx, revisionId).limit(1);
      if (row?.drawing.id !== drawingId) throw notFound();
      const { revision, drawing } = row;
      const context = await revisionContext(tx, caller, revision.id);
      if (context === undefined || !mayPrint({ ...context, assignedOrgId: caller.orgId })) {
        throw saveNotPermitted();
      }
      if (revision.container !== 'published' && revision.container !== 'archived') {
        throw notIssued();
      }
      const file = await this.canonicalOf(tx, caller, revision);
      // Committed, with the request for the copy when one was just made.
      if (file === undefined) return undefined;
      const revisions = await repository.listRevisions(tx, drawingId);
      const newer = revisions.find((other) => other.id === revision.supersededByRevisionId);
      return {
        revision,
        drawingNumber: drawing.ref,
        voided: drawing.status === 'void',
        supersededByCode: newer?.code ?? null,
        ...(await this.names(tx, caller)),
        ...file,
      };
    });
    if (found === undefined) throw printNotReady();
    return found;
  }

  /**
   * The canonical copy of the revision's file. `undefined` while it is being made. A revision from
   * before copies were made has none: its own company asks for one by printing.
   */
  private async canonicalOf(
    tx: TenantTransaction,
    caller: DrawingCaller,
    revision: RevisionRow,
  ): Promise<{ storageKey: string; sha256: string } | undefined> {
    const { attachmentId, ownerOrgId, id, projectId } = revision;
    if (attachmentId === null) throw printUnavailable('This revision has no file.');
    // The PDF made from a drawing file is our own: it is printed as it is.
    const converted = await readDrawingConversion(tx, attachmentId);
    const job = converted ?? (await readCanonicalCopy(tx, attachmentId));
    if (job?.status === 'succeeded' && job.resultAttachmentId !== null) {
      const [file] = await tx
        .select()
        .from(grtAttachments)
        .where(and(eq(grtAttachments.id, job.resultAttachmentId), eq(grtAttachments.recordId, id)));
      if (file?.status !== 'clean' || file.sha256 === null) {
        throw printUnavailable('The print copy of this file was removed.');
      }
      assertOwnKey(file);
      return { storageKey: file.storageKey, sha256: file.sha256 };
    }
    if (job?.status === 'failed') {
      throw printUnavailable('No print copy can be made of this file. Ask for a new revision.');
    }
    if (job !== undefined) return undefined;
    const [upload] = await tx
      .select()
      .from(grtAttachments)
      .where(eq(grtAttachments.id, attachmentId));
    const printable =
      upload?.status === 'clean' &&
      upload.declaredContentType === 'application/pdf' &&
      upload.sha256 !== null;
    if (!printable) throw printUnavailable('Only a PDF drawing can be printed with its mark.');
    if (ownerOrgId !== caller.orgId) {
      throw printUnavailable(
        'No print copy of this file exists yet. The company that issued it makes one by printing.',
      );
    }
    await requestCanonicalCopy(tx, this.deps.outbox, {
      projectId,
      recordType: DRAWING_REVISION_RECORD_TYPE,
      recordId: id,
      attachmentId,
      orgId: caller.orgId,
      sourceSha256: upload.sha256 ?? '',
    });
    return undefined;
  }

  private async names(tx: TenantTransaction, caller: DrawingCaller) {
    const [person] = await tx
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, caller.userId));
    const [company] = await tx
      .select({ name: organisations.legalNameEn })
      .from(organisations)
      .where(eq(organisations.id, caller.orgId));
    if (person === undefined || company === undefined) throw notFound();
    return { personName: person.name, companyName: company.name };
  }

  private async compose(source: Source, url: string): Promise<PrintCopy> {
    const canonical = await this.read(source);
    const { revision } = source;
    const mark = printMark({
      drawingNumber: source.drawingNumber,
      code: revision.code,
      container: revision.container === 'archived' ? 'archived' : 'published',
      archiveReason: revision.archiveReason,
      supersededByCode: source.supersededByCode,
      voided: source.voided,
      printedAt: this.deps.clock.now(),
      personName: source.personName,
      companyName: source.companyName,
      url,
    });
    try {
      return await this.deps.compositor.printCopy({
        canonical,
        mark,
        fonts: await this.deps.fonts(),
      });
    } catch (error) {
      if (!(error instanceof OverlayError)) throw error;
      if (error.code === 'INTERRUPTED') throw printBusy();
      if (error.code === 'TIME_LIMIT' || error.code === 'MEMORY_LIMIT') {
        throw printUnavailable('This drawing is too large to mark for printing.');
      }
      // A canonical copy is our own file: anything else is our defect.
      throw error;
    }
  }

  private async read({ storageKey, sha256 }: Source): Promise<Uint8Array> {
    const bytes = await callStorage(async () => {
      try {
        return await this.deps.storage.readBytes(storageKey, MAX_PRINTED_BYTES);
      } catch (error) {
        if (error instanceof ObjectTooLargeError) {
          throw printUnavailable('This drawing is too large to mark for printing.');
        }
        throw error;
      }
    });
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
      throw new Error('The stored print copy does not match its hash.');
    }
    return bytes;
  }

  /** The entry is written only if what was marked still holds. */
  private async record(
    caller: DrawingCaller,
    drawingId: string,
    { revision }: Source,
    copy: PrintCopy,
    token: string,
  ): Promise<void> {
    await this.inProject(caller, async (tx) => {
      const [row] = await repository.selectRevisionWithDrawing(tx, revision.id).limit(1);
      if (row === undefined) throw notFound();
      if (row.revision.container !== revision.container) throw changedWhilePrinting();
      await insertScanToken(tx, {
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        revisionId: revision.id,
        tokenHash: scanTokenHash(token),
        createdBy: caller.userId,
      });
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'drawing.printed',
        recordType: DRAWING_REVISION_RECORD_TYPE,
        recordId: revision.id,
        after: {
          drawingId,
          copySha256: createHash('sha256').update(copy.pdf).digest('hex'),
          stripPages: copy.stripPages,
        },
      });
    });
  }

  private inProject<T>(
    caller: DrawingCaller,
    fn: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, projectId, orgId } = caller;
    return this.deps.database.withScope({ tenantId, projectId, partyOrgId: orgId }, async (tx) => {
      if (!(await repository.takesPart(tx, projectId, orgId))) throw notFound();
      return fn(tx);
    });
  }
}
