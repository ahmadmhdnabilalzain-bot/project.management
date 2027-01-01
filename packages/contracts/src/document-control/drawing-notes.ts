import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { markupLayerSchema } from './markup-api.js';

/**
 * Notes and marks on an issued drawing, outside a review (docs/design/markup-and-stamps.md §2b).
 * The shapes are those of a review's layers without the step:
 * - `draft`: the author's private layer on one revision, read by the author's company only;
 * - `sealed`: a shared copy, read by every company that holds the revision; nothing changes or
 *   removes it, and its author may go on with a new private layer.
 * A note stays on its revision. The next revision starts empty.
 */

export const DRAWING_NOTE_LIMITS = { sharedPerRevisionAndAuthor: 20 } as const;

export const drawingNoteLayerSchema = markupLayerSchema
  .omit({ stepId: true, stepKey: true })
  .extend({ organisationNameAr: z.string().nullable() });
export type DrawingNoteLayer = z.infer<typeof drawingNoteLayerSchema>;

export const drawingNotesSchema = z.object({
  revisionId: z.uuid(),
  /**
   * The file the notes lie on, which is the file of the revision itself (open it with the
   * revision's file route). Null when the revision has no PDF: nothing can then be drawn.
   */
  canvasFileId: z.uuid().nullable(),
  /**
   * The caller may save its own private layer now: the revision is the published one, its file is
   * a PDF and the caller holds `drawing_note:create` for the drawing. Offer no tools when false.
   */
  editable: z.boolean(),
  /** The caller's own private layer, or null. The same value is in `data` with `mine: true`. */
  myDraftLayerId: z.uuid().nullable(),
  /** Shared copies, oldest first, then the private layers of the caller's company. */
  data: z.array(drawingNoteLayerSchema),
});
export type DrawingNotesResponse = z.infer<typeof drawingNotesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const NOTES = '/v1/projects/{projectId}/drawings/{drawingId}/revisions/{revisionId}/notes';
const tags = ['drawing notes'];
const forbidden = problem('Not allowed');
const hidden = problem('Missing, or not shared with the caller’s company');
const stale = problem('Changed since it was read');

export const listDrawingNotesRoute = defineRoute({
  operationId: 'listDrawingNotes',
  method: 'get',
  path: NOTES,
  summary: 'The shared copies on a revision, and the private layers of the caller’s company.',
  tags,
  responses: {
    200: { description: 'The notes', schema: drawingNotesSchema },
    403: forbidden,
    404: hidden,
  },
});

const savedLayer = {
  description: 'The layer; the `ETag` is its row version',
  schema: drawingNoteLayerSchema,
};
const unwritable = problem('The revision cannot be noted on, or a text holds an amount');

export const putDrawingNoteRoute = defineRoute({
  operationId: 'putDrawingNote',
  method: 'put',
  path: `${NOTES}/me`,
  summary:
    'Start the caller’s private layer: the whole layer. A layer that exists is saved by its id.',
  tags,
  responses: {
    200: savedLayer,
    400: problem('Invalid request'),
    403: forbidden,
    404: hidden,
    422: unwritable,
    428: problem('A private layer exists already'),
  },
});

/** A new layer starts at version 1 again, so a later save names the layer it read as well. */
export const putDrawingNoteLayerRoute = defineRoute({
  operationId: 'putDrawingNoteLayer',
  method: 'put',
  path: `${NOTES}/{layerId}`,
  summary: 'Save the caller’s own private layer again: the whole layer. Needs `If-Match`.',
  tags,
  responses: {
    200: savedLayer,
    400: problem('Invalid request'),
    403: forbidden,
    404: hidden,
    409: stale,
    422: unwritable,
    428: problem('`If-Match` is missing'),
  },
});

export const deleteDrawingNoteRoute = defineRoute({
  operationId: 'deleteDrawingNote',
  method: 'delete',
  path: `${NOTES}/{layerId}`,
  summary:
    'Delete a private layer, one’s own or a colleague’s of the company. Needs `If-Match`. A shared copy is never deleted.',
  tags,
  responses: {
    200: { description: 'Deleted', schema: z.object({ layerId: z.uuid() }) },
    403: forbidden,
    404: hidden,
    409: stale,
    428: problem('`If-Match` is missing'),
  },
});

export const shareDrawingNoteRoute = defineRoute({
  operationId: 'shareDrawingNote',
  method: 'post',
  path: `${NOTES}/{layerId}/share`,
  summary:
    'Turn the caller’s own private layer into a shared copy that nobody can change. Needs `If-Match` (the layer as it was seen) and `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The shared copy', schema: drawingNoteLayerSchema },
    400: problem('Missing key'),
    403: forbidden,
    404: hidden,
    409: stale,
    422: problem('The revision cannot be shared on, the layer is empty, or there are too many'),
    428: problem('`If-Match` is missing'),
  },
});
