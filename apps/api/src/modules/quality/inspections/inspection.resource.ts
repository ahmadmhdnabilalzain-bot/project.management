import type { Permission } from '@pm/policy';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';
import { anywhereResource } from './inspection.access.js';

/** For a route that names no location: the service narrows to the record. */
export const inspectionRoute =
  (permission: Permission): ResourceResolver =>
  (request) => {
    const principal = getRequestPrincipal(request);
    const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
    return principal === undefined || !projectId.success
      ? undefined
      : anywhereResource(principal, projectId.data, permission);
  };
