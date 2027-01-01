import { type Permission, ROLE_GRANTS } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { documentAccess } from './document-access.js';

const holding =
  (...held: Permission[]) =>
  (permission: Permission) =>
    held.includes(permission);

const passport = { domain: 'identity', health: false };
const medical = { domain: 'medical', health: true };
const ticket = { domain: 'competency', health: false };

describe('the permission a document asks for', () => {
  it.each([
    ['a passport with person_document', holding('person_document:view'), passport, 'allowed'],
    ['a passport with certificates only', holding('person_certificate:view'), passport, 'hidden'],
    [
      'a certificate with person_certificate',
      holding('person_certificate:view'),
      ticket,
      'allowed',
    ],
    ['a certificate with documents only', holding('person_document:view'), ticket, 'hidden'],
    ['a health document without view_health', holding('person_document:view'), medical, 'hidden'],
    ['view_health alone', holding('person_document:view_health'), medical, 'hidden'],
    [
      'a health document with both',
      holding('person_document:view', 'person_document:view_health'),
      medical,
      'allowed',
    ],
  ])('answers for %s', (_case, may, kind, expected) => {
    expect(documentAccess(may, kind, 'view')).toBe(expected);
  });

  it('refuses an action of a document the caller can only see', () => {
    expect(documentAccess(holding('person_document:view'), passport, 'edit')).toBe('refused');
    expect(
      documentAccess(holding('person_document:view', 'person_document:edit'), passport, 'edit'),
    ).toBe('allowed');
  });

  it.each(['create', 'edit'] as const)(
    'hides a health document from %s without view_health',
    (action) => {
      const may = holding('person_document:view', 'person_document:create', 'person_document:edit');

      expect(documentAccess(may, medical, action)).toBe('hidden');
    },
  );
});

describe('adding a company paper and submitting it at once', () => {
  // The create route of a company document submits when asked, under the permission to create.
  // That holds only while no role creates one it may not also change. A person's paper needs no
  // such pin: its submission checks the permission to edit again.
  it('needs no second permission: every role that creates one may change it', () => {
    for (const [role, grants] of Object.entries(ROLE_GRANTS)) {
      const held = grants.permissions as readonly string[];
      if (held.includes('company_document:create')) {
        expect(held.includes('company_document:edit'), role).toBe(true);
      }
    }
  });
});
