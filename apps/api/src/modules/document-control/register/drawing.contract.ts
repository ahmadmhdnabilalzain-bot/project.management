/** The write routes of the register. They live in `@pm/contracts`, which the web uses too. */
import { MAX_MODEL_PARTS } from '@pm/contracts';
import { z } from 'zod';

export {
  createDrawingRequestSchema,
  createRevisionRequestSchema,
  shareRequestSchema,
  issueRequestSchema,
  withdrawRequestSchema,
  emptyRequestSchema,
  createDrawingRoute,
  createRevisionRoute,
  shareRevisionRoute,
  withdrawToWipRoute,
  publishRevisionRoute,
  withdrawRevisionRoute,
  issueRevisionRoute,
  type CreateDrawingRequest,
  type CreateRevisionRequest,
  type IssueRequest,
} from '@pm/contracts';

export const projectIdParamSchema = z.uuid();
export const idParamSchema = z.uuid();
/** The place of a part of a model in its manifest. */
export const partParamSchema = z.coerce
  .number()
  .int()
  .min(0)
  .max(MAX_MODEL_PARTS - 1);
