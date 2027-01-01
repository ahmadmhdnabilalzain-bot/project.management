import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from '../../platform/authz/require-permission.decorator.js';
import { PersonDocumentController } from './person-document.controller.js';

describe('the reveal route', () => {
  // Today every company role that sees a person also holds this, so no session can tell them
  // apart. The pin keeps a later role that only lists people from reading numbers.
  it('asks for the permission to see an identity number, not merely the person', () => {
    const handler = Object.getOwnPropertyDescriptor(PersonDocumentController.prototype, 'reveal');

    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler?.value as object)).toMatchObject({
      permission: 'worker:view_identity',
    });
  });
});
