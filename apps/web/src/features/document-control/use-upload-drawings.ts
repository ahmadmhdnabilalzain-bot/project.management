import type { AttachmentResponse, DrawingType } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import {
  attemptFor,
  isSpent,
  uploadRecordFile,
  type UploadAttempt,
  type UploadStep,
} from '../../api/upload-record-file';
import { createDrawingRoute, createRevisionRoute, drawingsKey } from './add-queries';
import { titleField } from './drawing-files';

export const REVISION_RECORD_TYPE = 'drawing_revision';

/** What the drawings of one batch have in common. */
export interface NewDrawingFields {
  readonly disciplineCode: string;
  readonly drawingType: DrawingType;
  readonly locationNodeId?: string;
  readonly reasonForIssue: string;
}

/** For a drawing that exists, only the revision is new. */
export interface RevisionFields {
  readonly reasonForIssue: string;
  /** The suitability code; set when the person says what the revision is issued for. */
  readonly statusCode?: string;
}

export type UploadFields = NewDrawingFields | RevisionFields;

/** One drawing to make, or one revision to give files to. */
export interface UploadJob {
  readonly id: string;
  readonly title: string;
  readonly files: readonly File[];
  /** Left out for a drawing that does not exist yet. */
  readonly drawingId?: string;
  /** Left out for a revision that does not exist yet. */
  readonly revisionId?: string;
  /** What the sheet itself says, as the person confirmed it. */
  readonly sheet?: SheetFields;
}

export interface SheetFields {
  readonly number: string;
  readonly revision: string;
}

/** Only what was filled in goes with the revision. */
const printed = (sheet: SheetFields | undefined) => ({
  ...(sheet?.number.trim() ? { sheetNumber: sheet.number.trim() } : {}),
  ...(sheet?.revision.trim() ? { sheetRevision: sheet.revision.trim() } : {}),
});

export type JobState =
  | { readonly state: 'running'; readonly file?: string; readonly step?: UploadStep }
  | {
      readonly state: 'done';
      readonly drawingId: string;
      readonly revisionId: string;
      readonly refused?: AttachmentResponse;
    }
  /** `drawingId`: the drawing is registered, though not everything went up. */
  | { readonly state: 'failed'; readonly error: Error; readonly drawingId?: string | undefined };

/** How far a job got, so that trying again makes nothing twice. */
interface Progress {
  readonly drawingKey: string;
  readonly revisionKey: string;
  drawingId?: string | undefined;
  revisionId?: string | undefined;
  readonly uploads: Map<File, UploadAttempt>;
}

const isRefused = (file: AttachmentResponse) =>
  file.status === 'infected' || file.status === 'rejected' || file.refusalReason !== null;

export function useUploadDrawings(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const progress = useRef(new Map<string, Progress>());
  const [states, setStates] = useState<Readonly<Record<string, JobState>>>({});
  const [isRunning, setRunning] = useState(false);
  /** Files that are on their drawing. They are not sent again, and are not taken off here. */
  const [sent, setSent] = useState<ReadonlySet<File>>(new Set());
  // Leaving the page would cut an upload off: the browser asks first.
  useEffect(() => {
    if (!isRunning) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => {
      window.removeEventListener('beforeunload', ask);
    };
  }, [isRunning]);
  const say = (id: string, state: JobState) => {
    setStates((current) => ({ ...current, [id]: state }));
  };

  async function register(job: UploadJob, fields: UploadFields, at: Progress) {
    if (at.drawingId === undefined) {
      if (!('drawingType' in fields)) {
        throw new Error('A drawing is registered with its discipline and type.');
      }
      const { data, status } = await client.call(createDrawingRoute, {
        params: { projectId },
        body: {
          ...titleField(job.title),
          disciplineCode: fields.disciplineCode,
          drawingType: fields.drawingType,
          ...(fields.locationNodeId ? { locationNodeId: fields.locationNodeId } : {}),
        },
        idempotencyKey: at.drawingKey,
      });
      if (!('originatorOrgId' in data)) {
        throw unexpectedAnswer(createDrawingRoute.operationId, status);
      }
      at.drawingId = data.id;
    }
    return at.drawingId;
  }

  /** One file, from where its last try got to. */
  async function send(jobId: string, at: Progress, recordId: string, file: File) {
    const attempt = attemptFor(at.uploads.get(file), recordId, file);
    at.uploads.set(file, attempt);
    const record = { projectId, recordType: REVISION_RECORD_TYPE, recordId };
    try {
      return await uploadRecordFile(client, record, file, attempt, (step) => {
        say(jobId, { state: 'running', file: file.name, step });
      });
    } catch (error) {
      if (isSpent(error)) at.uploads.delete(file);
      throw error;
    }
  }

  async function run(job: UploadJob, fields: UploadFields): Promise<void> {
    const at = progress.current.get(job.id) ?? {
      drawingKey: crypto.randomUUID(),
      revisionKey: crypto.randomUUID(),
      drawingId: job.drawingId,
      revisionId: job.revisionId,
      uploads: new Map<File, UploadAttempt>(),
    };
    progress.current.set(job.id, at);
    say(job.id, { state: 'running' });
    try {
      const drawingId = await register(job, fields, at);
      if (at.revisionId === undefined) {
        const { data, status } = await client.call(createRevisionRoute, {
          params: { projectId, drawingId },
          body: {
            reasonForIssue: fields.reasonForIssue,
            ...('statusCode' in fields ? { statusCode: fields.statusCode } : {}),
            ...printed(job.sheet),
          },
          idempotencyKey: at.revisionKey,
        });
        if (!('container' in data)) {
          throw unexpectedAnswer(createRevisionRoute.operationId, status);
        }
        at.revisionId = data.id;
      }
      let refused: AttachmentResponse | undefined;
      // The newest file is the one the revision goes out with, so once one goes up, those that
      // come after it go up again: a PDF stays newer than a DXF added later.
      let isAfresh = false;
      for (const file of job.files) {
        if (isAfresh) at.uploads.delete(file);
        isAfresh ||= at.uploads.get(file)?.confirmed === undefined;
        const stored = await send(job.id, at, at.revisionId, file);
        setSent((current) => new Set(current).add(file));
        if (isRefused(stored)) refused = stored;
      }
      say(job.id, {
        state: 'done',
        drawingId,
        revisionId: at.revisionId,
        ...(refused ? { refused } : {}),
      });
    } catch (error) {
      say(job.id, {
        state: 'failed',
        error: error instanceof Error ? error : new Error('failed'),
        drawingId: at.drawingId,
      });
    }
  }

  /** One after another: a failed one does not stop the rest. */
  async function upload(jobs: readonly UploadJob[], fields: UploadFields): Promise<void> {
    setRunning(true);
    try {
      for (const job of jobs) await run(job, fields);
    } finally {
      setRunning(false);
      await queries.invalidateQueries({ queryKey: drawingsKey(scope, projectId) });
    }
  }

  /** Uploaded, with nothing chosen since that has still to go. */
  const isDone = (job: UploadJob) =>
    states[job.id]?.state === 'done' && job.files.every((file) => sent.has(file));

  return { states, sent, isDone, isRunning, upload };
}
