import { downloadAttachmentRoute, getSubmittalRoute, type SubmittalDetail } from '@pm/contracts';
import { focusManager, noop, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { saveFile } from '../document-control/file-access';
import { submittalsKey } from './submittal-queries';

/** A document is usually there within seconds: ask often for a minute, then rarely, then stop. */
const QUICK_MS = 3_000;
const QUICK_ASKS = 20;
const SLOW_MS = 15_000;
const ALL_ASKS = QUICK_ASKS + 36;

/**
 * Reads the submittal again while one of its documents is being prepared, for about ten minutes.
 * Marked as asked by a timer: a screen nobody attends must not keep its session alive.
 */
export function useWatchDocuments(
  scope: ProjectScope,
  projectId: string,
  submittalId: string,
  isPreparing: boolean,
) {
  const client = useApiClient();
  const queries = useQueryClient();
  const [asks, setAsks] = useState(0);
  const [skipped, setSkipped] = useState(0);
  // The time as of the last look, for saying that a document is late.
  const [now, setNow] = useState(() => Date.now());
  const ask = async (isBackground: boolean) => {
    await queries
      .query({
        queryKey: [...submittalsKey(scope, projectId), submittalId],
        staleTime: 0,
        queryFn: async ({ signal }): Promise<SubmittalDetail> => {
          const { data, status } = await client.call(getSubmittalRoute, {
            signal,
            params: { projectId, submittalId },
            isBackground,
          });
          if (!('revisions' in data)) {
            throw unexpectedAnswer(getSubmittalRoute.operationId, status);
          }
          return data;
        },
      })
      // The failure, if any, lands in the query's state like any other.
      .catch(noop);
  };
  const askByTimer = useEffectEvent(() => {
    void ask(true);
  });
  const hasStopped = asks >= ALL_ASKS;
  useEffect(() => {
    if (!isPreparing || hasStopped) return undefined;
    // A hidden tab asks nothing and uses up none of its asks; it looks again later.
    const timer = setTimeout(
      () => {
        setNow(Date.now());
        if (!focusManager.isFocused()) {
          setSkipped((count) => count + 1);
          return;
        }
        askByTimer();
        setAsks(asks + 1);
      },
      asks < QUICK_ASKS ? QUICK_MS : SLOW_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [isPreparing, hasStopped, asks, skipped]);
  return {
    hasStopped,
    now,
    /** Asked for by the reader, who is therefore there. */
    checkNow: () => {
      setAsks(QUICK_ASKS);
      void ask(false);
    },
  };
}

/** Saves a file of the record by its id, with a link asked for at that moment. */
export function useSaveAttachment(projectId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (attachmentId: string): Promise<void> => {
      const { data, status } = await client.call(downloadAttachmentRoute, {
        params: { projectId, attachmentId },
      });
      if (!('download' in data)) {
        throw unexpectedAnswer(downloadAttachmentRoute.operationId, status);
      }
      saveFile({ url: data.download.url, filename: data.filename });
    },
  });
}
