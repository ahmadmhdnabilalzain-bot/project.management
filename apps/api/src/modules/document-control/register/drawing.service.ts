import { disciplineKey, PARTY_TYPE_CLASSES, type ResourceContext } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type {
  Drawing,
  DrawingConversionState,
  DrawingDetail,
  DrawingOptions,
  DrawingFile,
  DrawingPage,
  DrawingRevision,
  DrawingType,
} from '@pm/contracts';
import { DRAWING_TYPES } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  confirmDrawingConversion,
  DXF_CONTENT_TYPE,
  readDrawingConversion,
} from '../../../platform/documents/jobs/request-drawing-conversion.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import { findLocationPaths } from '../../../platform/database/location-paths.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { PartyShortCodes } from '../../../platform/numbering/party-short-codes.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { isViewable } from '../../attachments/attachment-filename.js';
import type { LinkDisposition, RecordFileLinks } from '../../attachments/record-file-links.js';
import { findRecordFiles, type RecordFile } from '../../attachments/record-files.js';
import type { DrawingApproval } from './drawing-approval.js';
import { revisionContext } from './drawing.resource.js';
import { seriesOf } from '../document-control.numbering.js';
import { decodeDrawingCursor, encodeDrawingCursor } from './drawing-cursor.js';
import {
  isContractRevisionPending,
  ISSUED_FOR_TENDER,
  mayIssueForConstruction,
  mayIssueForTender,
  mayMove,
  needsApproval,
  nextRevisionCode,
  revisionFile,
  type RevisionAction,
} from './drawing-rules.js';
import type { CreateDrawingRequest, CreateRevisionRequest } from './drawing.contract.js';
import {
  approvalRequired,
  conversionNotConfirmed,
  conversionNotReady,
  notTheOriginator,
  designByConsultantOnly,
  locationUnknown,
  notForConstruction,
  notForTender,
  notFound,
  recipientNotActive,
  referenceInvalid,
  revisionFileNotReady,
  revisionFileRequired,
  revisionInUse,
  submittalUnknown,
  revisionStateInvalid,
  saveNotPermitted,
} from './drawing.errors.js';
import { type PinHooks, carryPins as carryPinsBy } from '../pins/carry.js';
import { recordedSheets } from '../pins/sheet-sizes.js';
import { grantCopies } from './grant-copies.js';
import { currentFileOf, shownFileOf } from './current-file.js';
import * as repository from './drawing.repository.js';
import type { DrawingFilter, DrawingRecord, RevisionRow } from './drawing.repository.js';
import { toRevisionView } from './drawing.views.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';

/** The authenticated principal and the project of the route. Nothing here comes from a body. */
export interface DrawingCaller {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly orgId: string;
}

export interface ListQuery extends Omit<DrawingFilter, 'after'> {
  readonly cursor?: string | undefined;
}

export interface MoveBody {
  readonly recipientOrgIds?: readonly string[] | undefined;
  readonly reason?: string | undefined;
}

const TYPE_CODES: Record<DrawingType, string> = {
  concept: 'CON',
  schematic: 'SCH',
  detailed_design: 'DD',
  ifc: 'IFC',
  shop_drawing: 'SD',
  as_built: 'AB',
};
const TOKEN_CODE = /^[A-Z0-9]{1,16}$/;

/** One revision at a time: nothing starts while another is in progress or out for review. */
function requireNoOpenRevision(revisions: readonly { readonly container: string }[]): void {
  if (revisions.some((row) => row.container === 'wip' || row.container === 'shared')) {
    throw revisionInUse();
  }
}

/**
 * The drawing register (design 02 §2.3, §3.2). The register row is visible to the whole project; a
 * revision only to the companies it was granted to, and its grants follow its container. Only the
 * originating company changes a drawing.
 */
export class DrawingService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly numbering: NumberingService,
    private readonly grants: RecordGrantService,
    private readonly audit: AuditWriter,
    private readonly links: RecordFileLinks,
    private readonly approval: DrawingApproval,
    private readonly pins: PinHooks = {
      shared: () => Promise.resolve(),
      published: carryPinsBy(recordedSheets),
    },
    private readonly shortCodes: Pick<PartyShortCodes, 'issue'> = new PartyShortCodes(),
  ) {}

  /** What the form that adds or sends a drawing offers this caller. */
  async options(caller: DrawingCaller, acceptsDxf: boolean): Promise<DrawingOptions> {
    return this.inProject(caller, undefined, async (tx) => {
      const designs = await this.isConsultant(tx, caller);
      const others = (await repository.companiesWithLogin(tx, caller.projectId)).filter(
        (orgId) => orgId !== caller.orgId,
      );
      return {
        drawingTypes: DRAWING_TYPES.filter((type) => designs || needsApproval(type)),
        locations: await repository.listLocations(tx, caller.projectId),
        recipients: await repository.companyNames(tx, others),
        acceptsDxf,
      };
    });
  }

  async create(
    caller: DrawingCaller,
    body: CreateDrawingRequest,
    tx?: TenantTransaction,
  ): Promise<Drawing> {
    return this.inProject(caller, tx, async (scoped) => {
      if (!needsApproval(body.drawingType)) await this.requireConsultant(scoped, caller);
      const { locationNodeId } = body;
      if (locationNodeId !== undefined) {
        const known = await findLocationPaths(scoped, caller.projectId, [locationNodeId]);
        if (!known.has(locationNodeId)) throw locationUnknown();
      }
      const disciplineCode = disciplineKey(body.disciplineCode);
      const originatorCode = await this.shortCodes.issue(scoped, {
        projectId: caller.projectId,
        organisationId: caller.orgId,
      });
      const number = await this.numbering.allocateNumber(scoped, {
        projectId: caller.projectId,
        series: seriesOf('drawing'),
        values: {
          originatorCode,
          typeCode: TYPE_CODES[body.drawingType],
          ...(TOKEN_CODE.test(disciplineCode) ? { disciplineCode } : {}),
        },
      });
      const id = randomUUID();
      await repository.insertDrawing(scoped, {
        id,
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        ownerOrgId: caller.orgId,
        ref: number.formatted,
        titleEn: body.titleEn ?? null,
        titleAr: body.titleAr ?? null,
        disciplineCode,
        drawingType: body.drawingType,
        phase: body.phase ?? null,
        locationNodeId: body.locationNodeId ?? null,
        createdBy: caller.userId,
        updatedBy: caller.userId,
      });
      await this.record(scoped, caller, 'drawing.created', 'drawing', id, {
        ref: number.formatted,
      });
      return this.drawingOf(await this.require(scoped, id), caller);
    });
  }

  async list(caller: DrawingCaller, query: ListQuery): Promise<DrawingPage> {
    return this.inProject(caller, undefined, async (tx) => {
      const { cursor, limit, ...filter } = query;
      const rows = await repository.listDrawings(tx, {
        ...filter,
        limit: limit + 1,
        ...(cursor === undefined ? {} : { after: decodeDrawingCursor(cursor) }),
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > limit && last !== undefined
          ? encodeDrawingCursor({ updatedAt: last.position, number: last.drawing.ref })
          : null;
      return { data: page.map((row) => this.drawingOf(row, caller)), page: { limit, nextCursor } };
    });
  }

  async get(caller: DrawingCaller, drawingId: string): Promise<DrawingDetail> {
    return this.inProject(caller, undefined, async (tx) => {
      const drawing = await this.require(tx, drawingId);
      const revisions = await repository.listRevisions(tx, drawingId);
      return {
        ...this.drawingOf(drawing, caller),
        // Under row security a current revision the company was not given reads as none.
        publishedRevisionWithheld:
          drawing.drawing.currentPublishedRevisionId !== null && drawing.current === null,
        currentRevisionMissing: await this.companiesWithoutCurrent(tx, caller, drawing),
        revisions: revisions.map((row) => toRevisionView(row, caller.orgId)),
        constructionIssue: await this.constructionIssueOf(tx, caller, drawing),
      };
    });
  }

  /**
   * Who could be given the current revision and holds none of it: for the originator alone, who
   * sees every grant on its record and decides whom to give it to (RULINGS, late companies).
   */
  private async companiesWithoutCurrent(
    tx: TenantTransaction,
    caller: DrawingCaller,
    { drawing }: DrawingRecord,
  ) {
    const current = drawing.currentPublishedRevisionId;
    if (current === null || drawing.ownerOrgId !== caller.orgId || drawing.status === 'void') {
      return [];
    }
    const active = await repository.companiesWithLogin(tx, caller.projectId, ['active']);
    const held = await repository.holders(tx, DRAWING_REVISION_RECORD_TYPE, current);
    return repository.companyNames(
      tx,
      active.filter((id) => id !== caller.orgId && !held.includes(id)),
    );
  }

  /**
   * The file of a revision: the newest one while it is work in progress, the pinned one once
   * issued. An archived revision has none to give: an unmarked superseded sheet looks valid, and
   * its watermarked copy cannot be made yet.
   *
   * A file is opened on screen or saved. Saving needs its own right, asked of `maySave` for the
   * revision, and leaves a line in the audit chain. A type that cannot be shown is a saved one.
   */
  async file(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    disposition: LinkDisposition,
    maySave: (revision: ResourceContext) => boolean,
  ): Promise<DrawingFile> {
    return this.inProject(caller, undefined, async (tx) => {
      const revisions = await repository.listRevisions(tx, drawingId);
      const revision = revisions.find((row) => row.id === revisionId);
      if (revision === undefined || revision.container === 'archived') throw notFound();
      const file = await shownFileOf(tx, await this.currentFile(tx, revision));
      const saved = disposition === 'attachment' || !isViewable(file.contentType);
      if (saved) {
        const context = await revisionContext(tx, caller, revision.id);
        if (context === undefined || !maySave({ ...context, assignedOrgId: caller.orgId })) {
          throw saveNotPermitted();
        }
      }
      const link = await this.links.linkTo(
        tx,
        { recordType: DRAWING_REVISION_RECORD_TYPE, recordId: revision.id, fileId: file.id },
        saved ? 'attachment' : 'inline',
      );
      if (link === undefined) throw notFound();
      if (saved) {
        await this.record(
          tx,
          caller,
          'drawing.file_save_link_issued',
          DRAWING_REVISION_RECORD_TYPE,
          revision.id,
          { drawingId, fileId: file.id },
        );
      }
      return link;
    });
  }

  /** Whether this revision's PDF was converted from a drawing file, and how that went. */
  async conversion(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
  ): Promise<DrawingConversionState> {
    return this.inProject(caller, undefined, async (tx) => {
      const revision = await this.visibleRevision(tx, drawingId, revisionId);
      return this.conversionOf(tx, caller, revision);
    });
  }

  /** The originating company says it compared the converted PDF with its drawing. */
  async confirmConversion(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    fileId: string,
    existing?: TenantTransaction,
  ): Promise<DrawingConversionState> {
    return this.inProject(caller, existing, async (tx) => {
      await repository.lockRevision(tx, revisionId);
      const revision = await this.visibleRevision(tx, drawingId, revisionId);
      if (revision.ownerOrgId !== caller.orgId) throw notTheOriginator();
      if (revision.container !== 'wip') throw revisionStateInvalid();
      const file = await this.drawingFile(tx, revision);
      // Another file since the page was read: what was compared is not what would be confirmed.
      if (file !== undefined && file.id !== fileId) {
        throw new StaleVersionError(revision.version, revision.version);
      }
      const job =
        file?.contentType === DXF_CONTENT_TYPE
          ? await readDrawingConversion(tx, file.id)
          : undefined;
      if (job?.status !== 'succeeded') throw conversionNotReady();
      if (job.confirmedAt === null) {
        await confirmDrawingConversion(tx, job.jobId, caller.userId);
        await this.record(
          tx,
          caller,
          'drawing.conversion_confirmed',
          DRAWING_REVISION_RECORD_TYPE,
          revision.id,
          { drawingId, fileId: job.resultAttachmentId ?? file?.id ?? '' },
        );
      }
      return this.conversionOf(tx, caller, revision);
    });
  }

  private async visibleRevision(tx: TenantTransaction, drawingId: string, revisionId: string) {
    const revisions = await repository.listRevisions(tx, drawingId);
    const revision = revisions.find((row) => row.id === revisionId);
    if (revision === undefined || revision.container === 'archived') throw notFound();
    return revision;
  }

  /** The newest file while work is in progress, the pinned one once it has left. */
  private async drawingFile(tx: TenantTransaction, revision: RevisionRow) {
    const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
    if (revision.container !== 'wip') {
      return files.find((file) => file.id === revision.attachmentId);
    }
    const newest = revisionFile(files);
    return newest.state === 'ready' ? files.find((file) => file.id === newest.id) : undefined;
  }

  private async conversionOf(
    tx: TenantTransaction,
    caller: DrawingCaller,
    revision: RevisionRow,
  ): Promise<DrawingConversionState> {
    const file = await this.drawingFile(tx, revision);
    if (file?.contentType !== DXF_CONTENT_TYPE) return { conversion: null };
    const job = await readDrawingConversion(tx, file.id);
    const status =
      job?.status === 'succeeded' ? 'ready' : job?.status === 'failed' ? 'failed' : 'preparing';
    return {
      conversion: {
        status,
        fileId: file.id,
        failureCode: status === 'failed' ? (job?.failureCode ?? null) : null,
        problems: job?.report?.problems ?? [],
        fitted: job?.report?.pages.some((page) => page.scale === 'fitted') ?? false,
        confirmedAt: job?.confirmedAt?.toISOString() ?? null,
        mayConfirm:
          status === 'ready' &&
          job?.confirmedAt === null &&
          revision.container === 'wip' &&
          revision.ownerOrgId === caller.orgId,
      },
    };
  }

  /** A drawing file is shown as the PDF made from it, once there is one. */
  private async currentFile(tx: TenantTransaction, revision: RevisionRow): Promise<RecordFile> {
    const file = await currentFileOf(tx, revision);
    if (file === undefined) throw notFound();
    return file;
  }

  async createRevision(
    caller: DrawingCaller,
    drawingId: string,
    body: CreateRevisionRequest,
    tx?: TenantTransaction,
  ): Promise<DrawingRevision> {
    return this.inProject(caller, tx, async (scoped) => {
      const drawing = await this.lockOwn(scoped, caller, drawingId);
      // The originator holds a grant on every revision of its drawing, so this sees them all.
      const revisions = await repository.listRevisions(scoped, drawingId);
      requireNoOpenRevision(revisions);
      const source = body.sourceSubmittalRevisionId;
      if (source !== undefined) {
        const fits =
          needsApproval(drawing.drawingType) &&
          (await repository.isDrawingSubmittal(scoped, caller, source));
        if (!fits) throw submittalUnknown();
      }
      if (body.statusCode === ISSUED_FOR_TENDER) {
        const current = revisions.find((row) => row.id === drawing.currentPublishedRevisionId);
        const currentStatusCode = current?.statusCode ?? null;
        if (!mayIssueForTender({ ...drawing, currentStatusCode })) throw notForTender();
      }
      const id = randomUUID();
      const seq = (revisions[0]?.seq ?? 0) + 1;
      await repository.insertRevision(scoped, {
        id,
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        drawingId,
        ownerOrgId: caller.orgId,
        seq,
        code: nextRevisionCode(
          drawing.revisionPhase,
          revisions.map((row) => row.code),
        ),
        reasonForIssue: body.reasonForIssue,
        sheetNumber: body.sheetNumber ?? null,
        sheetRevision: body.sheetRevision ?? null,
        statusCode: body.statusCode ?? null,
        supersedesRevisionId: drawing.currentPublishedRevisionId,
        sourceSubmittalRevisionId: source ?? null,
        createdBy: caller.userId,
        updatedBy: caller.userId,
      });
      await this.grant(scoped, caller, id, caller.orgId, 'originator');
      await this.record(
        scoped,
        caller,
        'drawing_revision.created',
        DRAWING_REVISION_RECORD_TYPE,
        id,
        {
          drawingId,
          seq,
          ...(source === undefined ? {} : { sourceSubmittalRevisionId: source }),
        },
      );
      return this.revisionView(scoped, caller, drawingId, id);
    });
  }

  /**
   * A design drawing becomes a contract drawing (design 02 §2.3): its next revision is C01. The
   * consultant that originates it says so, once, and never while a revision is on its way.
   */
  async issueForConstruction(
    caller: DrawingCaller,
    drawingId: string,
    expectedRowVersion: number,
    existing?: TenantTransaction,
  ): Promise<Drawing> {
    return this.inProject(caller, existing, async (tx) => {
      // The same lock a new revision takes, so a code is never given in the phase just left.
      const drawing = await this.lockOwn(tx, caller, drawingId);
      await this.requireConsultant(tx, caller);
      assertRowVersionMatches(expectedRowVersion, drawing.version);
      if (!mayIssueForConstruction(drawing)) throw notForConstruction();
      const revisions = await repository.listRevisions(tx, drawingId);
      requireNoOpenRevision(revisions);
      await repository.issueForConstruction(tx, drawingId, caller.userId);
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'drawing.issued_for_construction',
        recordType: 'drawing',
        recordId: drawingId,
        before: { drawingType: drawing.drawingType, revisionPhase: drawing.revisionPhase },
        after: { drawingType: 'ifc', revisionPhase: 'contract' },
      });
      return this.drawingOf(await this.require(tx, drawingId), caller);
    });
  }

  /** One move between containers; the grants change in the same transaction. */
  async move(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    action: RevisionAction,
    expectedRowVersion: number,
    body: MoveBody,
    existing?: TenantTransaction,
  ): Promise<DrawingRevision> {
    return this.inProject(caller, existing, async (tx) => {
      const drawing = await this.lockOwn(tx, caller, drawingId);
      await repository.lockRevision(tx, revisionId);
      const revisions = await repository.listRevisions(tx, drawingId);
      const revision = revisions.find((row) => row.id === revisionId);
      if (revision === undefined) throw notFound();
      assertRowVersionMatches(expectedRowVersion, revision.version);
      const container = mayMove(action, revision.container);
      if (container === undefined) throw revisionStateInvalid();

      const others = (await repository.companiesWithLogin(tx, caller.projectId)).filter(
        (orgId) => orgId !== caller.orgId,
      );
      const now = new Date();
      switch (action) {
        case 'share': {
          await this.share(tx, caller, revisionId, others, body.recipientOrgIds);
          const file = await this.readyFile(tx, revisionId);
          await repository.updateRevision(
            tx,
            revisionId,
            {
              container,
              issuedAt: now,
              issuedBy: caller.userId,
              attachmentId: file.id,
              fileSha256: file.sha256,
            },
            caller.userId,
          );
          const version = revision.version + 1;
          await this.pins.shared(tx, { ...caller, drawingId, revisionId, version });
          break;
        }
        case 'withdraw-to-wip':
          await this.revokeAllButOwn(tx, caller, revisionId);
          await repository.updateRevision(tx, revisionId, { container }, caller.userId);
          break;
        case 'publish':
          await this.publish(tx, caller, drawing.drawingType, revision, revisions, others, now);
          break;
        case 'withdraw':
          await repository.updateRevision(
            tx,
            revisionId,
            { container, archiveReason: 'withdrawn', archivedAt: now },
            caller.userId,
          );
          if (drawing.currentPublishedRevisionId === revisionId) {
            await repository.setCurrentRevision(tx, drawingId, null, caller.userId);
          }
          break;
      }
      await this.record(
        tx,
        caller,
        `drawing_revision.${action.replaceAll('-', '_')}`,
        DRAWING_REVISION_RECORD_TYPE,
        revisionId,
        {
          from: revision.container,
          to: container,
          ...(body.reason ? { reason: body.reason } : {}),
        },
      );
      return this.revisionView(tx, caller, drawingId, revisionId);
    });
  }

  /**
   * Gives the current published revision to companies that were not on the project, or not active,
   * when it was published. A company that already holds it is passed over, so a repeat changes and
   * records nothing.
   */
  async issue(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    recipientOrgIds: readonly string[],
    existing?: TenantTransaction,
  ): Promise<DrawingRevision> {
    return this.inProject(caller, existing, async (tx) => {
      const drawing = await this.lockOwn(tx, caller, drawingId);
      const revisions = await repository.listRevisions(tx, drawingId);
      const revision = revisions.find((row) => row.id === revisionId);
      if (revision === undefined) throw notFound();
      if (drawing.currentPublishedRevisionId !== revision.id) throw revisionStateInvalid();
      await this.requireStillClean(tx, revision);

      const active = await repository.companiesWithLogin(tx, caller.projectId, ['active']);
      if (recipientOrgIds.some((id) => id === caller.orgId || !active.includes(id))) {
        throw recipientNotActive();
      }
      const writers = { grants: this.grants, audit: this.audit };
      await grantCopies(tx, writers, caller, revision, recipientOrgIds);
      return toRevisionView(revision, caller.orgId);
    });
  }

  private async share(
    tx: TenantTransaction,
    caller: DrawingCaller,
    revisionId: string,
    others: readonly string[],
    recipients: readonly string[] | undefined,
  ): Promise<void> {
    if (!recipients?.length || recipients.some((orgId) => !others.includes(orgId))) {
      throw referenceInvalid();
    }
    for (const orgId of new Set(recipients)) {
      await this.grant(tx, caller, revisionId, orgId, 'reviewer');
    }
  }

  /**
   * From whoever holds a grant, not from today's participants: a company removed since the share
   * would otherwise keep it and see the revision again when it is added back.
   */
  private async revokeAllButOwn(
    tx: TenantTransaction,
    caller: DrawingCaller,
    revisionId: string,
  ): Promise<void> {
    const held = await repository.holders(tx, DRAWING_REVISION_RECORD_TYPE, revisionId);
    for (const orgId of held.filter((id) => id !== caller.orgId)) {
      await this.grants.revoke(tx, caller, {
        recordType: DRAWING_REVISION_RECORD_TYPE,
        recordId: revisionId,
        orgId,
      });
    }
  }

  /** Archives the published revision first: a drawing has one at a time. */
  private async publish(
    tx: TenantTransaction,
    caller: DrawingCaller,
    drawingType: DrawingType,
    revision: RevisionRow,
    revisions: readonly RevisionRow[],
    others: readonly string[],
    now: Date,
  ): Promise<void> {
    await this.requireStillClean(tx, revision);
    await this.requireMayPublish(tx, caller, drawingType, revision);
    const previous = revisions.find((row) => row.container === 'published');
    if (previous !== undefined) {
      await repository.updateRevision(
        tx,
        previous.id,
        {
          container: 'archived',
          archiveReason: 'superseded',
          supersededByRevisionId: revision.id,
          archivedAt: now,
        },
        caller.userId,
      );
    }
    await repository.updateRevision(
      tx,
      revision.id,
      { container: 'published', publishedAt: now },
      caller.userId,
    );
    await repository.setCurrentRevision(tx, revision.drawingId, revision.id, caller.userId);
    // A company that reviewed it already holds a role, and keeps it.
    const held = await repository.holders(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
    for (const orgId of others.filter((id) => !held.includes(id))) {
      await this.grant(tx, caller, revision.id, orgId, 'copy');
    }
    const { tenantId, projectId, userId } = caller;
    const { drawingId, id: revisionId } = revision;
    await this.pins.published(tx, { tenantId, projectId, drawingId, revisionId, userId });
  }

  private async requireMayPublish(
    tx: TenantTransaction,
    caller: DrawingCaller,
    drawingType: DrawingType,
    revision: RevisionRow,
  ): Promise<void> {
    if (!needsApproval(drawingType)) return this.requireConsultant(tx, caller);
    const approved = await this.approval.isApproved(tx, {
      projectId: caller.projectId,
      drawingId: revision.drawingId,
      revisionId: revision.id,
    });
    if (!approved) throw approvalRequired();
  }

  private async isConsultant(tx: TenantTransaction, caller: DrawingCaller): Promise<boolean> {
    const types = await repository.activePartyTypes(tx, caller.projectId, caller.orgId);
    return types.some((type) => PARTY_TYPE_CLASSES[type] === 'consultant');
  }

  private async requireConsultant(tx: TenantTransaction, caller: DrawingCaller): Promise<void> {
    if (!(await this.isConsultant(tx, caller))) throw designByConsultantOnly();
  }

  /** The file the revision goes out with, or the reason it cannot. */
  private async readyFile(tx: TenantTransaction, revisionId: string) {
    const file = revisionFile(await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revisionId));
    if (file.state === 'missing') throw revisionFileRequired();
    if (file.state === 'not-ready') throw revisionFileNotReady();
    await this.requireConfirmed(tx, revisionId, file.id);
    return file;
  }

  /** A converted drawing goes out only after its company compared the PDF with it. */
  private async requireConfirmed(tx: TenantTransaction, revisionId: string, fileId: string) {
    const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revisionId);
    if (files.find((file) => file.id === fileId)?.contentType !== DXF_CONTENT_TYPE) return;
    const job = await readDrawingConversion(tx, fileId);
    if (!job?.confirmedAt) throw conversionNotConfirmed();
  }

  /** The file pinned at the share may since have been removed. */
  private async requireStillClean(tx: TenantTransaction, revision: RevisionRow): Promise<void> {
    const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
    const pinned = files.find((file) => file.id === revision.attachmentId);
    if (pinned?.status !== 'clean') throw revisionFileNotReady();
  }

  private grant(
    tx: TenantTransaction,
    caller: DrawingCaller,
    recordId: string,
    orgId: string,
    grantRole: 'originator' | 'reviewer' | 'copy',
  ) {
    return this.grants.grant(tx, caller, {
      recordType: DRAWING_REVISION_RECORD_TYPE,
      recordId,
      orgId,
      grantRole,
    });
  }

  private record(
    tx: TenantTransaction,
    caller: DrawingCaller,
    action: string,
    recordType: string,
    recordId: string,
    after: Record<string, string | number>,
  ) {
    return this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType,
      recordId,
      after,
    });
  }

  /** The person is named inside their own company; others know the company. */
  private async constructionIssueOf(
    tx: TenantTransaction,
    caller: DrawingCaller,
    { drawing }: DrawingRecord,
  ): Promise<DrawingDetail['constructionIssue']> {
    const { constructionIssuedAt: at, constructionIssuedBy: by } = drawing;
    if (at === null || by === null) return null;
    const isOwn = drawing.ownerOrgId === caller.orgId;
    const byName = isOwn ? ((await repository.displayNameOf(tx, by)) ?? null) : null;
    return { at: at.toISOString(), byName };
  }

  private drawingOf(row: DrawingRecord, caller: DrawingCaller): Drawing {
    const { drawing } = row;
    const isFree = drawing.ownerOrgId === caller.orgId && !row.hasOpenRevision;
    const actions = [
      ...(isFree ? ['add-revision'] : []),
      ...(isFree && mayIssueForConstruction(drawing) ? ['issue-for-construction'] : []),
      // Goes with the next revision, which is sent with the suitability code `IFT`.
      ...(isFree &&
      mayIssueForTender({ ...drawing, currentStatusCode: row.current?.statusCode ?? null })
        ? ['issue-for-tender']
        : []),
    ];
    return {
      id: drawing.id,
      ref: drawing.ref,
      titleEn: drawing.titleEn,
      titleAr: drawing.titleAr,
      disciplineCode: drawing.disciplineCode,
      drawingType: drawing.drawingType,
      phase: drawing.phase,
      locationNodeId: drawing.locationNodeId,
      originatorOrgId: drawing.ownerOrgId,
      originatorName: row.originatorName,
      status: drawing.status,
      contractRevisionPending: isContractRevisionPending(drawing),
      sheetNumber: row.sheetNumber,
      currentRevision:
        row.current === null
          ? null
          : { ...row.current, publishedAt: row.current.publishedAt?.toISOString() ?? null },
      rowVersion: drawing.version,
      updatedAt: drawing.updatedAt.toISOString(),
      actions,
    };
  }

  private async require(tx: TenantTransaction, drawingId: string): Promise<DrawingRecord> {
    const found = await repository.findDrawing(tx, drawingId);
    if (found === undefined) throw notFound();
    return found;
  }

  /** The drawing, locked, if it is the caller's company's; otherwise it does not exist for them. */
  private async lockOwn(tx: TenantTransaction, caller: DrawingCaller, drawingId: string) {
    const drawing = await repository.lockDrawing(tx, drawingId);
    if (drawing?.ownerOrgId !== caller.orgId) throw notFound();
    return drawing;
  }

  private async revisionView(
    tx: TenantTransaction,
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
  ): Promise<DrawingRevision> {
    const rows = await repository.listRevisions(tx, drawingId);
    const row = rows.find((candidate) => candidate.id === revisionId);
    if (row === undefined) throw notFound();
    return toRevisionView(row, caller.orgId);
  }

  /** Runs `fn` for a company that takes part in the project, in its own or the given transaction. */
  private inProject<T>(
    caller: DrawingCaller,
    existing: TenantTransaction | undefined,
    fn: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const run = async (tx: TenantTransaction): Promise<T> => {
      if (!(await repository.takesPart(tx, caller.projectId, caller.orgId))) throw notFound();
      return fn(tx);
    };
    return existing === undefined
      ? this.database.withScope(
          { tenantId: caller.tenantId, projectId: caller.projectId, partyOrgId: caller.orgId },
          run,
        )
      : run(existing);
  }
}
