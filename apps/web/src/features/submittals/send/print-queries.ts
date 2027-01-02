import {
  createPrintRoute,
  getTransmittalRoute,
  type Print,
  type TransmittalDetail,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { unexpectedAnswer } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import type { ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';
import { submittalsKey } from '../submittal-queries';

/** Records the hand-over on paper; the server then makes the one file to print. */
export function useCreatePrint(projectId: string, submittalId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: {
      readonly revisionNo: number;
      readonly attachmentIds: string[];
    }): Promise<Print> => {
      const { data, status } = await client.call(createPrintRoute, {
        params: { projectId, submittalId },
        body,
        idempotencyKey: keyFor(['print', submittalId, body]),
      });
      if (!('transmittalId' in data)) throw unexpectedAnswer(createPrintRoute.operationId, status);
      return data;
    },
  });
}

/** The file is usually made within seconds; after that the person asks again. */
const ASK_MS = 4_000;
const ASKS = 15;

type Pack = Pick<TransmittalDetail, 'packAttachmentId' | 'packFailure'>;

/** Still being made: neither filed nor given up. */
const isPending = (pack: Pack | undefined) =>
  pack?.packAttachmentId === null && pack.packFailure === null;

/** The file of one hand-over: its attachment once made, or why it never will be. */
export function usePrintPack(scope: ProjectScope, projectId: string, transmittalId: string) {
  const client = useApiClient();
  const [asked, setAsked] = useState(0);
  const query = useQuery({
    queryKey: [...submittalsKey(scope, projectId), 'printPack', transmittalId],
    queryFn: async ({ signal }): Promise<Pack> => {
      const { data, status } = await client.call(getTransmittalRoute, {
        signal,
        params: { projectId, transmittalId },
        // Marked as asked by a timer: a screen nobody attends must not keep its session alive.
        isBackground: asked > 0,
      });
      if (!('packAttachmentId' in data)) {
        throw unexpectedAnswer(getTransmittalRoute.operationId, status);
      }
      setAsked((count) => count + 1);
      return { packAttachmentId: data.packAttachmentId, packFailure: data.packFailure };
    },
    refetchInterval: (state) => (isPending(state.state.data) && asked < ASKS ? ASK_MS : false),
  });
  return { ...query, isGivenUp: asked >= ASKS };
}
