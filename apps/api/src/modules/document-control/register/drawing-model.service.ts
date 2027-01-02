/**
 * The 3D model of a drawing revision (docs/design/model-viewer.md). Who may see it is who may see
 * the revision: every call goes through the register's own checks first.
 */
import type { DrawingModelState, ModelPartLink } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  askForModelAgain,
  IFC_CONTENT_TYPE,
  MAX_MODEL_REQUESTS,
  readModelJob,
} from '../../../platform/documents/jobs/request-model-conversion.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { GLB_CONTENT_TYPE } from '../../../platform/documents/jobs/model-conversion.consumer.js';
import type { RecordFile } from '../../attachments/record-files.js';
import type { RecordFileLinks } from '../../attachments/record-file-links.js';
import { notFound, notTheModelOriginator } from './drawing.errors.js';
import type { DrawingCaller, DrawingService } from './drawing.service.js';

const jobOf = async (tx: TenantTransaction, file: RecordFile | undefined) =>
  file?.contentType === IFC_CONTENT_TYPE ? readModelJob(tx, file.id) : undefined;

async function stateOf(
  tx: TenantTransaction,
  file: RecordFile | undefined,
  isOriginator: boolean,
): Promise<DrawingModelState> {
  if (file?.contentType !== IFC_CONTENT_TYPE) return { model: null };
  const job = await jobOf(tx, file);
  if (job?.status !== 'failed' && job?.status !== 'succeeded') {
    return {
      model: {
        status: 'preparing',
        failureCode: null,
        manifest: null,
        mayPrepareAgain: false,
      },
    };
  }
  const mayPrepareAgain = isOriginator && job.requests < MAX_MODEL_REQUESTS;
  const model =
    job.status === 'failed'
      ? { status: 'failed' as const, failureCode: job.failureCode, manifest: null }
      : { status: 'ready' as const, failureCode: null, manifest: job.manifest };
  return { model: { ...model, mayPrepareAgain } };
}

export class DrawingModelService {
  constructor(
    private readonly drawings: Pick<DrawingService, 'withShownFile'>,
    private readonly links: Pick<RecordFileLinks, 'linkToDerived'>,
    private readonly outbox: Outbox,
  ) {}

  /** Whether the revision's file is a model, and once converted, the parts it is in. */
  async model(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
  ): Promise<DrawingModelState> {
    return this.drawings.withShownFile(caller, drawingId, revisionId, (tx, file, revision) =>
      stateOf(tx, file, revision.ownerOrgId === caller.orgId),
    );
  }

  /** Makes the parts again, for the company whose file it is. */
  async prepareAgain(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
  ): Promise<DrawingModelState> {
    return this.drawings.withShownFile(
      caller,
      drawingId,
      revisionId,
      async (tx, file, revision) => {
        if (file?.contentType !== IFC_CONTENT_TYPE) throw notFound();
        if (revision.ownerOrgId !== caller.orgId) throw notTheModelOriginator();
        await askForModelAgain(tx, this.outbox, {
          projectId: caller.projectId,
          attachmentId: file.id,
          orgId: caller.orgId,
        });
        return stateOf(tx, file, true);
      },
    );
  }

  async partLink(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
    part: number,
  ): Promise<ModelPartLink> {
    return this.drawings.withShownFile(caller, drawingId, revisionId, async (tx, file) => {
      const key = (await jobOf(tx, file))?.partKeys?.[part];
      if (key === undefined) throw notFound();
      return this.links.linkToDerived({
        key,
        filename: `part-${String(part)}.glb`,
        contentType: GLB_CONTENT_TYPE,
      });
    });
  }
}
