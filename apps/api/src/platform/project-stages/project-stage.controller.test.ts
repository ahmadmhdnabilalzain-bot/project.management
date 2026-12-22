import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from '../authz/require-permission.decorator.js';
import { ProjectStageController } from './project-stage.controller.js';

/**
 * Asserted on the declaration: the one role that may write also holds `reopen`, so a request
 * cannot tell the two permissions apart.
 */
describe('ProjectStageController permissions', () => {
  it.each([
    ['get', 'project_stage:view'],
    ['open', 'project_stage:admin'],
    ['markEarlyWorks', 'project_stage:admin'],
  ] as const)('%s requires %s', (handler, permission) => {
    const method = Reflect.getOwnPropertyDescriptor(ProjectStageController.prototype, handler)
      ?.value as object;

    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, method)).toMatchObject({ permission });
  });
});
