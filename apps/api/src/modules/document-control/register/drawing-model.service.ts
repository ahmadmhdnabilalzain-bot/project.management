/**
 * The 3D model of a drawing revision (docs/design/model-viewer.md). Who may see it is who may see
 * the revision: every call goes through the register's own checks first.
 */
import type { DrawingModelState, ModelPartLink } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  IFC_CONTENT_TYPE,
  readModelJob,
} from '../../../platform/documents/jobs/request-model-conversion.js';
import { GLB_CONTENT_TYPE } from '../../../platform/documents/jobs/model-conversion.consumer.js';
import type { RecordFile } from '../../attachments/record-files.js';
import type { RecordFileLinks } from '../../attachments/record-file-links.js';
import { notFound } from './drawing.errors.js';
import type { DrawingCaller, DrawingService } from './drawing.service.js';

const jobOf = async (tx: TenantTransaction, file: RecordFile | undefined) =>
  file?.contentType === IFC_CONTENT_TYPE ? readModelJob(tx, file.id) : undefined;

export class DrawingModelService {
  constructor(
    private readonly drawings: Pick<DrawingService, 'withShownFile'>,
    private readonly links: Pick<RecordFileLinks, 'linkToDerived'>,
  ) {}

  /** Whether the revision's file is a model, and once converted, the parts it is in. */
  async model(
    caller: DrawingCaller,
    drawingId: string,
    revisionId: string,
  ): Promise<DrawingModelState> {
    return this.drawings.withShownFile(caller, drawingId, revisionId, async (tx, file) => {
      if (file?.contentType !== IFC_CONTENT_TYPE) return { model: null };
      const job = await jobOf(tx, file);
      if (job?.status === 'failed') {
        return { model: { status: 'failed', failureCode: job.failureCode, manifest: null } };
      }
      return job?.status === 'succeeded'
        ? { model: { status: 'ready', failureCode: null, manifest: job.manifest } }
        : { model: { status: 'preparing', failureCode: null, manifest: null } };
    });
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
