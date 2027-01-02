/** The write routes of the register. They live in `@pm/contracts`, which the web uses too. */
import { z } from 'zod';

export {
  createDrawingRequestSchema,
  createRevisionRequestSchema,
  shareRequestSchema,
  issueRequestSchema,
  publishRequestSchema,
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
  type PublishRequest,
} from '@pm/contracts';

export const projectIdParamSchema = z.uuid();
export const idParamSchema = z.uuid();
