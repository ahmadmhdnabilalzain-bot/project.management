import { putDrawingNoteRoute, type DrawingNotesResponse, type RouteContract } from '@pm/contracts';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../api/client';
import { id, MY_LAYER, noteLayer } from '../../../test/fake-notes';
import { noteIo, notesKey } from './note-queries';

const scope = { identityId: id('0aa01'), organisationId: id('0a001') };
const revision = { projectId: id('00001'), drawingId: id('0d001'), revisionId: id('0c202') };
const NOTHING: DrawingNotesResponse = {
  revisionId: revision.revisionId,
  canvasFileId: id('0f001'),
  editable: true,
  myDraftLayerId: null,
  data: [],
};

describe('saving notes while an older read is on its way', () => {
  it('cancels that read, which would put the older marks back', async () => {
    const saved = noteLayer({ layerId: MY_LAYER, state: 'draft', mine: true });
    const call = vi.fn((route: RouteContract) =>
      Promise.resolve({
        status: 200,
        data: route.operationId === putDrawingNoteRoute.operationId ? saved : NOTHING,
      }),
    );
    const queries = new QueryClient();
    const queryKey = notesKey(scope, revision);
    let answer: (notes: DrawingNotesResponse) => void = () => undefined;
    queries.setQueryData(queryKey, NOTHING);
    const older = queries
      .query({
        queryKey,
        queryFn: () =>
          new Promise<DrawingNotesResponse>((resolve) => {
            answer = resolve;
          }),
        staleTime: 0,
      })
      .catch(() => undefined);

    const io = noteIo({ call } as unknown as ApiClient, queries, scope, revision);
    await io.write(saved.document, 0);
    answer(NOTHING);
    await older;

    expect(queries.getQueryData<DrawingNotesResponse>(queryKey)?.myDraftLayerId).toBe(MY_LAYER);
  });
});
