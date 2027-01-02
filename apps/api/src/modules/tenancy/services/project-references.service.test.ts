import { describe, expect, it } from 'vitest';
import { ProjectReferencesService } from './project-references.service.js';

/** The route's permission refuses first; the service does not rely on it. */
describe('writing the official references', () => {
  it("is for the host's administrator, and touches nothing for anybody else", () => {
    const untouched = new Proxy({}, { get: () => () => expect.unreachable() });
    const service = new ProjectReferencesService(
      untouched as never,
      untouched as never,
      untouched as never,
    );
    const actor = {
      tenantId: 't',
      userId: 'u',
      orgId: 'o',
      isHostAdmin: false,
      isHostCompany: true,
    };
    const input = {
      plotNumber: null,
      area: null,
      permitReference: null,
      registrationReference: null,
    };

    expect(() => service.write(actor, 'p', 1, input)).toThrow(
      "Only the host's administrator sets a project up.",
    );
  });
});
