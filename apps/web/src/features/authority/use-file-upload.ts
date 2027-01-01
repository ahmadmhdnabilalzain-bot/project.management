import { getAttachmentRoute } from '@pm/contracts';
import { useRef, useState } from 'react';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';

const SCAN_POLL_MS = 1_000;
const SCAN_POLLS = 60;

export type UploadProblem = 'fileRefused' | 'fileSlow';

async function scanned(client: ApiClient, projectId: string, attachmentId: string) {
  for (let poll = 0; poll < SCAN_POLLS; poll += 1) {
    const answer = await client.call(getAttachmentRoute, { params: { projectId, attachmentId } });
    if (!('status' in answer.data)) {
      throw unexpectedAnswer(getAttachmentRoute.operationId, answer.status);
    }
    const { status } = answer.data;
    if (status !== 'quarantined' && status !== 'pending_upload') return status;
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
  }
  return 'quarantined';
}

/**
 * One file onto one record, before the change that names it. `needsScan` waits for the virus check,
 * for a change the server refuses until the file is clean.
 */
export function useFileUpload(projectId: string) {
  const client = useApiClient();
  const last = useRef<UploadAttempt>(undefined);
  const [isUploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<UploadProblem>();
  const [error, setError] = useState<unknown>();

  /** The id of the stored file, or `undefined` with the reason held here. */
  const upload = async (
    recordType: string,
    recordId: string,
    file: File,
    { needsScan = false } = {},
  ): Promise<string | undefined> => {
    setUploading(true);
    setProblem(undefined);
    setError(undefined);
    try {
      last.current = attemptFor(last.current, `${recordType}:${recordId}`, file);
      const record = { projectId, recordType, recordId };
      const stored = await uploadRecordFile(client, record, file, last.current, () => undefined);
      const status = needsScan ? await scanned(client, projectId, stored.id) : stored.status;
      if (status === 'clean' || (!needsScan && status === 'quarantined')) return stored.id;
      setProblem(status === 'quarantined' ? 'fileSlow' : 'fileRefused');
      return undefined;
    } catch (failure) {
      setError(failure);
      return undefined;
    } finally {
      setUploading(false);
    }
  };
  const reset = () => {
    setProblem(undefined);
    setError(undefined);
  };
  return { upload, reset, isUploading, problem, error };
}
