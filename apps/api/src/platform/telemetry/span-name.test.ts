import { describe, expect, it } from 'vitest';
import { sanitizeSpanName } from './span-name.js';

describe('span names (ADR-0018 T13)', () => {
  it.each([
    'GET /v1/projects/{projectId}',
    'GET /v1/projects/:projectId',
    'GET /v1/projects/{projectId}/files/*',
    'PATCH /v1/projects/{projectId}/wbs/{nodeId}/tasks/{taskId}',
    'GET /healthz',
    'GET /v1/oauth2/v123',
    'GET unmatched',
  ])('passes %s unchanged', (name) => {
    expect(sanitizeSpanName(name)).toBe(name);
  });

  it.each([
    [
      'GET /v1/projects/0b6f1c2e-8d4a-4f3b-9c1e-2a7d5e6f7a81/workflow/steps/3f2504e0-4f89-11d3-9a0c-0305e82c3301/decisions',
      'GET unmatched',
    ],
    ['GET /v1/projects/42/files/report.pdf', 'GET unmatched'],
    ['GET /v1/projects/42', 'GET unmatched'],
    ['GET /v1/users/user_12345678', 'GET unmatched'],
    ['GET /v1/ncr/ncr-2026/close', 'GET unmatched'],
    ['GET /v1/users/a@b.test', 'GET unmatched'],
    ['GET /v1/search?q=secretterm', 'GET unmatched'],
    ['GET /v1/items/id=5', 'GET unmatched'],
    ['GET /v1/projects/deadbeefcafe/files', 'GET unmatched'],
    ['GET /v1/projects/abcdef12-3456/x', 'GET unmatched'],
    ['POST /Upper/Case', 'POST unmatched'],
    ['GET not-a-path', 'GET unmatched'],
    ['GET /v1/accounts/ae070331234567890123456/balance', 'GET unmatched'],
    [`GET /v1/${'a'.repeat(41)}`, 'GET unmatched'],
    [`GET ${'/v1'.repeat(70)}`, 'GET unmatched'],
    ['SELECT pm_user', '_OTHER unmatched'.replace('_OTHER', 'SELECT')],
    ['plain name', '_OTHER unmatched'],
    ['', '_OTHER unmatched'],
    ['get /lower', '_OTHER unmatched'],
  ])('turns %s into %s', (name, expected) => {
    expect(sanitizeSpanName(name)).toBe(expected);
  });
});

describe('blocklist check on names (defence in depth)', () => {
  it('falls back when the value blocklist flags a name that passes the shape rules', () => {
    const name = 'GET /v1/projects/{projectId}';
    expect(sanitizeSpanName(name)).toBe(name);
    expect(sanitizeSpanName(name, () => true)).toBe('GET unmatched');
  });
});
