/**
 * A company's own stamp placed by hand on a published drawing (M02-12b). The place is checked on
 * the file itself outside any transaction, then everything else is checked again in the one that
 * writes the row and its audit entry.
 *
 * What this is not: a sealed `stamp_application` signature event (design of signatures 9.4 step 3).
 * The audit chain holds the person, the stamp version, and the hashes of the picture and the file.
 */
import {
  DRAWING_STAMP_BOX,
  type DrawingStamp,
  type DrawingStampList,
  type PlaceDrawingStamp,
} from '@pm/contracts';
import { decide, type Principal, type ResourceContext } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type InkProbe, RecogniseError } from '../../../platform/documents/ocr/index.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ObjectStorage } from '../../../platform/storage/index.js';
import {
  type ApplicableStamp,
  applicableStamps,
} from '../../signatures/stamps/applicable-stamps.js';
import {
  type CanonicalFile,
  canonicalFileOf,
  readCanonicalBytes,
} from '../register/canonical-file.js';
import { notFound, printNotReady, printUnavailable } from '../register/drawing.errors.js';
import * as drawings from '../register/drawing.repository.js';
import type { PrintSlots } from '../register/print-slots.js';
import type { RevisionRow } from '../register/drawing.repository.js';
import { revisionContext } from '../register/drawing.resource.js';
import type { DrawingCaller } from '../register/drawing.service.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import {
  alreadyPlaced,
  mayNotStamp,
  noMoreStamps,
  onlyCurrentRevision,
  placeTaken,
  stampNotYours,
} from './drawing-stamps.errors.js';
import * as repository from './drawing-stamps.repository.js';
import { covers, type PlacedBox, placedBox } from './stamp-box.js';

/**
 * Every print copy draws them all, so their number is bounded: for each company apart, so that
 * one cannot take the room of another.
 */
export const MAX_STAMPS_PER_COMPANY = 10;

export interface DrawingStampDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  readonly inkProbe: InkProbe;
  readonly slots: PrintSlots;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
}

export interface StampTarget {
  readonly drawingId: string;
  readonly revisionId: string;
}

/** What was checked on the file, for the transaction that writes. */
export interface ClearPlace {
  readonly sourceSha256: string;
  readonly box: PlacedBox;
}

interface Standing {
  readonly revision: RevisionRow;
  /** Published, on a drawing that is not void: the only kind that takes a stamp. */
  readonly takesStamps: boolean;
  readonly mayApply: boolean;
}

export class DrawingStampService {
  constructor(private readonly deps: DrawingStampDependencies) {}

  list(
    caller: DrawingCaller,
    principal: Principal,
    target: StampTarget,
  ): Promise<DrawingStampList> {
    return this.inProject(caller, async (tx) => {
      const { takesStamps, mayApply } = await this.standing(tx, caller, principal, target);
      const placed = await repository.listStamps(tx, target.revisionId);
      const mine = takesStamps && mayApply ? await applicableStamps(tx, caller) : [];
      return {
        items: placed.map((row) => view(row, caller.orgId)),
        mine: mine.map(({ stampId, name, purpose }) => ({ stampId, name, purpose })),
      };
    });
  }

  image(
    caller: DrawingCaller,
    principal: Principal,
    target: StampTarget,
    id: string,
  ): Promise<Uint8Array> {
    return this.inProject(caller, async (tx) => {
      await this.standing(tx, caller, principal, target);
      const row = await repository.findStamp(tx, target.revisionId, id);
      if (row === undefined) throw notFound();
      return row.image;
    });
  }

  /** Before a stored answer is given again: the person may still stamp this drawing. */
  authorise(caller: DrawingCaller, principal: Principal, target: StampTarget): Promise<void> {
    return this.inProject(caller, async (tx) => {
      const { mayApply } = await this.standing(tx, caller, principal, target);
      if (!mayApply) throw mayNotStamp();
    });
  }

  /** Refuses, or says where on which bytes the stamp would stand. Writes nothing of the stamp. */
  async findPlace(
    caller: DrawingCaller,
    principal: Principal,
    target: StampTarget,
    request: PlaceDrawingStamp,
  ): Promise<ClearPlace> {
    const file = await this.inProject(caller, async (tx) => {
      const { revision } = await this.allowed(tx, caller, principal, target, request.stampId);
      return canonicalFileOf(tx, this.deps.outbox, caller, revision);
    });
    if (file === undefined) throw printNotReady();
    // Reading and drawing the file costs what a print copy costs: it waits in the same line.
    const box = await this.deps.slots(() => this.clearBox(file, request));
    return { sourceSha256: file.sha256, box };
  }

  /** In the transaction the caller owns, which also keeps the idempotency key. */
  async place(
    tx: TenantTransaction,
    caller: DrawingCaller,
    principal: Principal,
    target: StampTarget,
    request: PlaceDrawingStamp,
    place: ClearPlace,
  ): Promise<DrawingStamp> {
    await repository.lockPlacing(tx, target.revisionId);
    // The drawing, then the revision, as a move takes them: neither changes until this commits.
    await drawings.holdDrawing(tx, target.drawingId);
    await drawings.holdRevision(tx, target.revisionId);
    const { revision, stamp } = await this.allowed(tx, caller, principal, target, request.stampId);
    // The words go to everybody who holds the drawing: they carry no amount.
    this.deps.moneyGuard.checkAll({ textEn: stamp.textEn, textAr: stamp.textAr });
    const file = await canonicalFileOf(tx, this.deps.outbox, caller, revision);
    if (file?.sha256 !== place.sourceSha256) throw onlyCurrentRevision();
    const placedAlready = await repository.listStamps(tx, revision.id);
    const own = placedAlready.filter((row) => row.orgId === caller.orgId);
    if (own.length >= MAX_STAMPS_PER_COMPANY) throw noMoreStamps();
    const onPage = placedAlready.filter((row) => row.pageNo === request.page);
    if (onPage.some((row) => row.stampId === stamp.stampId)) throw alreadyPlaced();
    if (onPage.some((row) => covers(row, place.box))) throw placeTaken();
    const id = await repository.insertStamp(tx, {
      tenantId: caller.tenantId,
      projectId: caller.projectId,
      revisionId: revision.id,
      orgId: caller.orgId,
      stampId: stamp.stampId,
      stampVersionId: stamp.versionId,
      purpose: stamp.purpose,
      image: Buffer.from(stamp.image),
      imageSha256: stamp.imageSha256,
      textEn: stamp.textEn,
      textAr: stamp.textAr,
      sourceSha256: place.sourceSha256,
      pageNo: request.page,
      ...place.box,
      appliedBy: caller.userId,
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'drawing_revision.stamped',
      recordType: DRAWING_REVISION_RECORD_TYPE,
      recordId: revision.id,
      after: {
        drawingId: target.drawingId,
        placementId: id,
        stampId: stamp.stampId,
        stampVersionId: stamp.versionId,
        imageSha256: stamp.imageSha256,
        sourceSha256: place.sourceSha256,
        page: request.page,
        x: place.box.x,
        y: place.box.y,
      },
    });
    const placed = (await repository.listStamps(tx, revision.id)).find((row) => row.id === id);
    if (placed === undefined) throw new Error('A placed stamp cannot be read back.');
    return view(placed, caller.orgId);
  }

  /** The permission, the company, the stamp and the revision, as they are in this transaction. */
  private async allowed(
    tx: TenantTransaction,
    caller: DrawingCaller,
    principal: Principal,
    target: StampTarget,
    stampId: string,
  ): Promise<{ revision: RevisionRow; stamp: ApplicableStamp }> {
    const { revision, takesStamps, mayApply } = await this.standing(tx, caller, principal, target);
    if (!mayApply) throw mayNotStamp();
    if (!takesStamps) throw onlyCurrentRevision();
    const [stamp] = await applicableStamps(tx, caller, { stampId, lock: true });
    if (stamp === undefined) throw stampNotYours();
    return { revision, stamp };
  }

  private async standing(
    tx: TenantTransaction,
    caller: DrawingCaller,
    principal: Principal,
    { drawingId, revisionId }: StampTarget,
  ): Promise<Standing> {
    // Row security shows the revision only to a company that holds a grant on it.
    const [row] = await drawings.selectRevisionWithDrawing(tx, revisionId).limit(1);
    if (row?.drawing.id !== drawingId) throw notFound();
    const context: ResourceContext | undefined = await revisionContext(tx, caller, revisionId);
    if (context === undefined) throw notFound();
    const resource = { ...context, assignedOrgId: caller.orgId };
    return {
      revision: row.revision,
      takesStamps: row.revision.container === 'published' && row.drawing.status !== 'void',
      mayApply: decide({ principal, permission: 'stamp:apply', resource }).effect === 'allow',
    };
  }

  private async clearBox(file: CanonicalFile, request: PlaceDrawingStamp): Promise<PlacedBox> {
    const bytes = await readCanonicalBytes(this.deps.storage, file);
    const answer = await this.deps
      .inkProbe(bytes, request.page, { x: request.x, y: request.y, ...DRAWING_STAMP_BOX })
      .catch((error: unknown) => {
        const tooBig =
          error instanceof RecogniseError &&
          (error.code === 'TIME_LIMIT' || error.code === 'MEMORY_LIMIT');
        if (tooBig) throw printUnavailable('This drawing is too large to place a stamp on.');
        throw error;
      });
    if (answer.found !== 'clear') throw placeTaken();
    return placedBox(request, DRAWING_STAMP_BOX, answer.page);
  }

  private inProject<T>(
    caller: DrawingCaller,
    fn: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, projectId, orgId } = caller;
    return this.deps.database.withScope({ tenantId, projectId, partyOrgId: orgId }, async (tx) => {
      if (!(await drawings.takesPart(tx, projectId, orgId))) throw notFound();
      return fn(tx);
    });
  }
}

function view(row: repository.ListedStamp, readerOrgId: string): DrawingStamp {
  return {
    id: row.id,
    companyName: row.companyName,
    purpose: row.purpose as DrawingStamp['purpose'],
    page: row.pageNo,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    appliedAt: row.appliedAt.toISOString(),
    appliedBy: row.orgId === readerOrgId ? row.appliedBy : null,
  };
}
