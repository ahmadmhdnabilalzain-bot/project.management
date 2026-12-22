import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from '../../platform/authz/require-permission.decorator.js';
import { FormDefinitionController } from './form-definition.controller.js';
import { FormVersionController } from './form-version.controller.js';
import { ProjectFormController } from './project-form.controller.js';

// Which permission guards each route. A route guarded by a weaker one (publish by `edit`, retire by
// `view`) would pass every behaviour test whose caller holds the whole set, so it is pinned here.

const permissions = (controller: { prototype: object }): Record<string, string> =>
  Object.fromEntries(
    Object.getOwnPropertyNames(controller.prototype)
      .filter((name) => name !== 'constructor')
      .map((name) => {
        const handler = Reflect.get(controller.prototype, name) as object;
        const requirement = Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) as
          { permission: string } | undefined;
        return [name, requirement?.permission ?? 'none'];
      }),
  );

describe('the permission of each forms route', () => {
  it('matches what the route does', () => {
    expect({
      ...permissions(FormDefinitionController),
      ...Object.fromEntries(
        Object.entries(permissions(FormVersionController)).map(([name, p]) => [
          `version.${name}`,
          p,
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(permissions(ProjectFormController)).map(([name, p]) => [
          `project.${name}`,
          p,
        ]),
      ),
    }).toEqual({
      list: 'form_template:view',
      create: 'form_template:create',
      get: 'form_template:view',
      getDraft: 'form_template:edit',
      saveDraft: 'form_template:edit',
      lint: 'form_template:edit',
      publish: 'form_template:publish',
      'version.get': 'form_template:view',
      'version.retire': 'form_template:retire',
      'version.revoke': 'form_template:retire',
      'project.list': 'form_template:view',
      'project.get': 'form_template:view',
    });
  });
});
