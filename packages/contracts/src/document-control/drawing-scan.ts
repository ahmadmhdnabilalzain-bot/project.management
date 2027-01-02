import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/** The code read from a printed drawing. Any other text gets the same answer as an unknown one. */
export const drawingScanRequestSchema = z.strictObject({ token: z.string().min(1).max(64) });
export type DrawingScanRequest = z.infer<typeof drawingScanRequestSchema>;

/** Where the code leads. Whether the revision is current is said by the drawing's own page. */
export const drawingScanSchema = z.object({
  projectId: z.uuid(),
  drawingId: z.uuid(),
  revisionId: z.uuid(),
});
export type DrawingScan = z.infer<typeof drawingScanSchema>;

export const scanDrawingCodeRoute = defineRoute({
  operationId: 'scanDrawingCode',
  method: 'post',
  path: '/v1/me/drawing-scans',
  summary: 'Open the drawing a printed QR code names, if the caller may view it',
  tags: ['drawings'],
  requestBody: drawingScanRequestSchema,
  responses: {
    200: { description: 'The revision the code was printed on.', schema: drawingScanSchema },
    404: {
      description: 'No such code, or not one the caller may open.',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
  },
});
