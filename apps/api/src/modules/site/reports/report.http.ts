import type { Dsr } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { principalOf } from '../site-request.js';
import type { SectionTarget } from './report-section.base.js';
import type { ReportFamily } from './report.repository.js';
import { toDsr } from './report.view.js';

/** What the controllers of the daily report share: the ids they parse and the answer they give. */
export const id = new ZodValidationPipe(z.uuid());

export const answer = (
  request: FastifyRequest,
  reply: FastifyReply,
  family: ReportFamily,
  created?: boolean,
): Dsr => {
  if (created !== undefined) reply.status(created ? 201 : 200);
  reply.header('etag', formatRowVersionEtag(family.report.rowVersion));
  return toDsr(family, principalOf(request).orgId);
};

export const sectionOf = (
  request: FastifyRequest,
  projectId: string,
  sectionId: string,
): SectionTarget => ({ principal: principalOf(request), projectId, sectionId });
