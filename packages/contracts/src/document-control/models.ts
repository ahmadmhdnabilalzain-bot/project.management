/**
 * The 3D model of a drawing revision whose file is IFC (docs/design/model-viewer.md). The server
 * converts the file once into parts, one or more for each storey, and the browser loads those.
 * The original file is not served by these routes.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

const BASE = '/v1/projects/{projectId}/drawings/{drawingId}/revisions/{revisionId}/model';
const tags = ['drawings'];
const hidden = {
  description: 'Not found, or not visible to your company.',
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
};

const corner = z.tuple([z.number(), z.number(), z.number()]);

export const modelPartSchema = z.object({
  /** The storey's name in the model; `null` for elements on no storey. */
  storey: z.string().nullable(),
  /** The height of the storey's lowest point, in metres from the manifest's offset. */
  level: z.number(),
  elements: z.int().nonnegative(),
  triangles: z.int().nonnegative(),
  bytes: z.int().positive(),
  min: corner,
  max: corner,
});
export type ModelPart = z.infer<typeof modelPartSchema>;

/** A model of more parts than this is too large to show. */
export const MAX_MODEL_PARTS = 500;

/** What the converter writes. Lengths are metres, y is up, and `offset` was subtracted. */
export const modelManifestSchema = z.object({
  version: z.literal(1),
  offset: corner,
  elements: z.int().positive(),
  triangles: z.int().positive(),
  parts: z.array(modelPartSchema).min(1).max(MAX_MODEL_PARTS),
});
export type ModelManifest = z.infer<typeof modelManifestSchema>;

/** What a part says about its elements: `GlobalId`, class, name, tag. */
export const modelElementSchema = z.tuple([z.string(), z.string(), z.string(), z.string()]);
export type ModelElement = z.infer<typeof modelElementSchema>;

export const drawingModelSchema = z.object({
  /** `null`: the file of this revision is not a model. */
  model: z
    .object({
      status: z.enum(['preparing', 'ready', 'failed']),
      failureCode: z.string().nullable(),
      /** Present once the status is `ready`. */
      manifest: modelManifestSchema.nullable(),
      /** Whether the caller's company may ask for the parts to be made again, now. */
      mayPrepareAgain: z.boolean(),
    })
    .nullable(),
});
export type DrawingModelState = z.infer<typeof drawingModelSchema>;

export const modelPartLinkSchema = z.object({
  url: z.url(),
  expiresAt: z.iso.datetime(),
});
export type ModelPartLink = z.infer<typeof modelPartLinkSchema>;

export const getDrawingModelRoute = defineRoute({
  operationId: 'getDrawingModel',
  method: 'get',
  path: BASE,
  summary: 'The 3D model of a revision: whether it is ready, and the parts it is in',
  tags,
  responses: {
    200: { description: 'The model, or `null`.', schema: drawingModelSchema },
    404: hidden,
  },
});

export const getDrawingModelPartRoute = defineRoute({
  operationId: 'getDrawingModelPart',
  method: 'get',
  path: `${BASE}/parts/{part}`,
  summary: 'A short-lived link to one part of a model, by its place in the manifest',
  tags,
  responses: { 200: { description: 'The link.', schema: modelPartLinkSchema }, 404: hidden },
});

export const prepareDrawingModelAgainRoute = defineRoute({
  operationId: 'prepareDrawingModelAgain',
  method: 'post',
  path: `${BASE}/prepare-again`,
  summary: 'The company that uploaded the model asks for its parts to be made again',
  tags,
  responses: {
    200: {
      description:
        'The model, being prepared. Unchanged if it already was, or was asked too often.',
      schema: drawingModelSchema,
    },
    403: {
      description: 'Only the company that uploaded the model asks for this (`FORBIDDEN`).',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
    404: hidden,
  },
});
