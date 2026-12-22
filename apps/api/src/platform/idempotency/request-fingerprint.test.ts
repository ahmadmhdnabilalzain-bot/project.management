import { describe, expect, it } from 'vitest';
import { fingerprintRequest, type FingerprintInput } from './request-fingerprint.js';

const BASE: FingerprintInput = {
  method: 'POST',
  routeTemplate: '/v1/projects/{projectId}/wbs-nodes',
  pathParams: { projectId: 'p1' },
  body: { code: 'A', nameEn: 'Alpha', sortOrder: 1 },
};

describe('fingerprintRequest', () => {
  it('is lowercase hex SHA-256', () => {
    expect(fingerprintRequest(BASE)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is the same for the same request however the body keys are ordered', () => {
    const reordered = { ...BASE, body: { sortOrder: 1, nameEn: 'Alpha', code: 'A' } };
    expect(fingerprintRequest(reordered)).toBe(fingerprintRequest(BASE));
  });

  it('does not depend on the method case', () => {
    expect(fingerprintRequest({ ...BASE, method: 'post' })).toBe(fingerprintRequest(BASE));
  });

  it.each<[string, Partial<FingerprintInput>]>([
    ['another method', { method: 'PATCH' }],
    ['another route template', { routeTemplate: '/v1/projects/{projectId}/location-nodes' }],
    ['another path parameter value', { pathParams: { projectId: 'p2' } }],
    ['another body value', { body: { code: 'A', nameEn: 'Beta', sortOrder: 1 } }],
    ['an extra body field', { body: { code: 'A', nameEn: 'Alpha', sortOrder: 1, nameAr: null } }],
    ['no body', { body: undefined }],
    ['an acting company', { actingOrgId: 'org-a' }],
  ])('differs for %s', (_name, change) => {
    expect(fingerprintRequest({ ...BASE, ...change })).not.toBe(fingerprintRequest(BASE));
  });

  it('differs between two companies one person acts for', () => {
    expect(fingerprintRequest({ ...BASE, actingOrgId: 'org-a' })).not.toBe(
      fingerprintRequest({ ...BASE, actingOrgId: 'org-b' }),
    );
  });

  it('treats a missing body and a null body alike, since neither carries data', () => {
    expect(fingerprintRequest({ ...BASE, body: undefined })).toBe(
      fingerprintRequest({ ...BASE, body: null }),
    );
  });

  it('does not let a path value spill into the template', () => {
    const a = fingerprintRequest({ ...BASE, routeTemplate: '/a/{x}', pathParams: { x: 'b/c' } });
    const b = fingerprintRequest({ ...BASE, routeTemplate: '/a/{x}/b', pathParams: { x: 'c' } });
    expect(a).not.toBe(b);
  });
});
