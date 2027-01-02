import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from './openapi.js';
import { ALL_ROUTES } from './all-routes.js';

const info = { title: 'Test API', version: '1.2.3' } as const;

describe('buildOpenApiDocument', () => {
  const document = buildOpenApiDocument(ALL_ROUTES, info);

  it('declares OpenAPI 3.1 and carries the supplied info', () => {
    expect(document.openapi).toBe('3.1.0');
    expect(document.info).toEqual(info);
  });

  it('declares the /api server, so route paths are relative to it', () => {
    expect(document['servers']).toEqual([{ url: '/api' }]);
  });

  it('emits one path per route contract', () => {
    expect(Object.keys(document.paths).sort()).toEqual([
      '/auth/backchannel-logout',
      '/auth/callback',
      '/auth/draft-key',
      '/auth/invitations/preview',
      '/auth/invitations/start',
      '/auth/login',
      '/auth/logout',
      '/auth/organisation',
      '/auth/projects',
      '/auth/projects/{projectId}',
      '/auth/session',
      '/auth/sessions',
      '/auth/sessions/{sessionRef}',
      '/auth/step-up',
      '/health',
      '/health/details',
      '/modules',
      '/openapi.json',
      '/ready',
      '/v1/ai-settings/assistant',
      '/v1/org-stamp-candidates',
      '/v1/org-stamps',
      '/v1/org-stamps/{stampId}',
      '/v1/org-stamps/{stampId}/activate',
      '/v1/org-stamps/{stampId}/revoke',
      '/v1/org-stamps/{stampId}/signatories',
      '/v1/org-stamps/{stampId}/signatories/{userId}',
      '/v1/org-stamps/{stampId}/versions',
      '/v1/org-stamps/{stampId}/versions/{versionNo}/image',
      '/v1/org-stamps/{stampId}/versions/{versionNo}/revoke',
      '/v1/projects/{projectId}/ai-settings/assistant',
      '/v1/projects/{projectId}/assistant/conversations',
      '/v1/projects/{projectId}/assistant/conversations/{conversationId}',
      '/v1/projects/{projectId}/assistant/status',
      '/v1/projects/{projectId}/assistant/turns',
      '/v1/projects/{projectId}/assistant/turns/{turnId}/feedback',
      '/v1/projects/{projectId}/attachments',
      '/v1/projects/{projectId}/attachments/{attachmentId}',
      '/v1/projects/{projectId}/attachments/{attachmentId}/complete',
      '/v1/projects/{projectId}/attachments/{attachmentId}/download',
      '/v1/projects/{projectId}/attendance-devices',
      '/v1/projects/{projectId}/attendance-devices/{deviceId}',
      '/v1/projects/{projectId}/attendance-devices/{deviceId}/approve',
      '/v1/projects/{projectId}/attendance-devices/{deviceId}/resume',
      '/v1/projects/{projectId}/attendance-devices/{deviceId}/revoke',
      '/v1/projects/{projectId}/attendance-devices/{deviceId}/suspend',
      '/v1/projects/{projectId}/attendance/absent',
      '/v1/projects/{projectId}/attendance/events',
      '/v1/projects/{projectId}/attendance/events/{eventId}/cosign',
      '/v1/projects/{projectId}/attendance/gate-locations',
      '/v1/projects/{projectId}/attendance/headcount',
      '/v1/projects/{projectId}/attendance/late',
      '/v1/projects/{projectId}/attendance/manpower',
      '/v1/projects/{projectId}/attendance/muster',
      '/v1/projects/{projectId}/attendance/presence',
      '/v1/projects/{projectId}/attendance/review-queue',
      '/v1/projects/{projectId}/blocker-choices',
      '/v1/projects/{projectId}/blocker-directory',
      '/v1/projects/{projectId}/blockers',
      '/v1/projects/{projectId}/blockers/{blockerId}',
      '/v1/projects/{projectId}/blockers/{blockerId}/acknowledge',
      '/v1/projects/{projectId}/blockers/{blockerId}/cancel',
      '/v1/projects/{projectId}/blockers/{blockerId}/confirm',
      '/v1/projects/{projectId}/blockers/{blockerId}/escalate',
      '/v1/projects/{projectId}/blockers/{blockerId}/reassign',
      '/v1/projects/{projectId}/blockers/{blockerId}/redate',
      '/v1/projects/{projectId}/blockers/{blockerId}/reopen',
      '/v1/projects/{projectId}/blockers/{blockerId}/resolve',
      '/v1/projects/{projectId}/chat/channels',
      '/v1/projects/{projectId}/chat/channels/{conversationId}/members/{userId}',
      '/v1/projects/{projectId}/chat/conversations',
      '/v1/projects/{projectId}/chat/conversations/{conversationId}/members',
      '/v1/projects/{projectId}/chat/conversations/{conversationId}/messages',
      '/v1/projects/{projectId}/chat/conversations/{conversationId}/read',
      '/v1/projects/{projectId}/chat/dms',
      '/v1/projects/{projectId}/chat/messages/{messageId}',
      '/v1/projects/{projectId}/chat/recipients',
      '/v1/projects/{projectId}/exports',
      '/v1/projects/{projectId}/exports/{exportId}',
      '/v1/projects/{projectId}/exports/{exportId}/download',
      '/v1/projects/{projectId}/responsibility-rows',
      '/v1/projects/{projectId}/responsibility-rows/directory',
      '/v1/projects/{projectId}/responsibility-rows/resolve',
      '/v1/projects/{projectId}/responsibility-rows/{rowId}',
      '/v1/projects/{projectId}/responsibility-rows/{rowId}/retire',
      '/v1/projects/{projectId}/search',
      '/v1/projects/{projectId}/signatures/challenges',
      '/v1/projects/{projectId}/signatures/verify-file',
      '/v1/projects/{projectId}/signatures/{signatureId}/evidence-bundle',
      '/v1/projects/{projectId}/signatures/{signatureId}/verify',
      '/v1/projects/{projectId}/workflow/steps/{stepId}/decisions',
      '/v1/projects/{projectId}/workflow/steps/{stepId}/reassign',
    ]);
  });

  it('describes the liveness response from its Zod schema', () => {
    const health = document.paths['/health'] as {
      get: { responses: Record<string, { content: Record<string, { schema: unknown }> }> };
    };
    expect(health.get.responses['200']?.content['application/json']?.schema).toMatchObject({
      type: 'object',
      properties: { status: { const: 'ok' } },
    });
  });

  it('adds a Problem Details default response to every operation', () => {
    const health = document.paths['/health'] as {
      get: { responses: Record<string, { content: Record<string, unknown> }> };
    };
    expect(health.get.responses['default']?.content).toHaveProperty('application/problem+json');
    expect(document['components']).toHaveProperty('schemas.ProblemDetails');
  });

  it('is deterministic', () => {
    expect(buildOpenApiDocument(ALL_ROUTES, info)).toEqual(document);
  });
});
