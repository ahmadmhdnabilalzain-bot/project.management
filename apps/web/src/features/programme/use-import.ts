/**
 * One file into the programme: an import, the file attached to it, the virus scan, and applying it.
 */
import {
  applyProgrammeImportRoute,
  createProgrammeImportRoute,
  listAttachmentsRoute,
  type ProgrammeCodePage,
  type ProgrammeImport,
} from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import type { ProjectScope } from '../../api/query-keys';
import { attemptFor, type UploadAttempt, uploadRecordFile } from '../../api/upload-record-file';
import { useOperationKey } from '../../api/use-operation-key';
import { useRefreshProgramme } from './queries';

export type ImportStep = 'sending' | 'scanning' | 'applying';

export class ScanFailedError extends Error {
  constructor(readonly outcome: 'rejected' | 'timedOut') {
    super(`The file's virus scan ended as ${outcome}.`);
    this.name = 'ScanFailedError';
  }
}

const SCAN_POLL_MS = 2000;
const SCAN_TRIES = 60;
/** A file at the size limit takes many seconds to read and calculate, more on a busy server. */
export const APPLY_TIMEOUT_MS = 120_000;

async function waitForScan(
  client: ApiClient,
  projectId: string,
  importId: string,
  attachmentId: string,
): Promise<void> {
  for (let attempt = 0; attempt < SCAN_TRIES; attempt += 1) {
    const { data, status } = await client.call(listAttachmentsRoute, {
      params: { projectId },
      query: { recordType: 'programme_import', recordId: importId },
    });
    if (!('items' in data)) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
    const state = data.items.find((item) => item.id === attachmentId)?.status;
    if (state === 'clean') return;
    if (state === 'rejected' || state === 'deleted') throw new ScanFailedError('rejected');
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
  }
  throw new ScanFailedError('timedOut');
}

export function useImportFile(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  const keyFor = useOperationKey();
  const upload = useRef<UploadAttempt>(undefined);
  const [step, setStep] = useState<ImportStep>('sending');
  const mutation = useMutation({
    mutationFn: async (input: {
      readonly file: File;
      readonly defaultWbsNodeId: string;
      readonly version: number;
      /** For an XER whose encoding the server could not tell. */
      readonly codePage?: ProgrammeCodePage | undefined;
      /** The planner has seen what would be lost and accepts it. */
      readonly discardUnmatched?: boolean;
    }): Promise<ProgrammeImport> => {
      const { file, defaultWbsNodeId, version, codePage, discardUnmatched } = input;
      const format = /\.xml$/i.test(file.name) ? 'xml' : 'xer';
      const operation = [file.name, file.size, file.lastModified, version, codePage ?? ''];
      setStep('sending');
      const opened = await client.call(createProgrammeImportRoute, {
        params: { projectId },
        body: { format },
        idempotencyKey: keyFor(['import', ...operation]),
      });
      if (!('status' in opened.data && 'format' in opened.data)) {
        throw unexpectedAnswer(createProgrammeImportRoute.operationId, opened.status);
      }
      const importId = opened.data.id;
      // Uploaded as plain text, which the file is; browsers know no type for an XER file.
      const text = new File([file], file.name, {
        type: 'text/plain',
        lastModified: file.lastModified,
      });
      upload.current = attemptFor(upload.current, importId, text);
      const attached = await uploadRecordFile(
        client,
        { projectId, recordType: 'programme_import', recordId: importId },
        text,
        upload.current,
        () => {
          setStep('sending');
        },
      );
      setStep('scanning');
      await waitForScan(client, projectId, importId, attached.id);
      setStep('applying');
      const applied = await client.call(applyProgrammeImportRoute, {
        params: { projectId, importId },
        body: {
          attachmentId: attached.id,
          defaultWbsNodeId,
          ...(codePage === undefined ? {} : { codePage }),
          ...(discardUnmatched === true ? { discardUnmatched } : {}),
        },
        ifMatch: version,
        timeoutMs: APPLY_TIMEOUT_MS,
        idempotencyKey: keyFor([
          'apply',
          ...operation,
          defaultWbsNodeId,
          discardUnmatched === true,
        ]),
      });
      if (!('status' in applied.data && 'format' in applied.data)) {
        throw unexpectedAnswer(applyProgrammeImportRoute.operationId, applied.status);
      }
      return applied.data;
    },
    onSettled: refresh,
  });
  return { ...mutation, step };
}
