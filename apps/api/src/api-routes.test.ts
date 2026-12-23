import 'reflect-metadata';
import { RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { buildOpenApiDocument } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { AccountController } from './modules/auth-session/account.controller.js';
import { AuthController } from './modules/auth-session/auth.controller.js';
import { BackchannelLogoutController } from './modules/auth-session/backchannel-logout.controller.js';
import { InvitationController } from './modules/auth-session/invitation.controller.js';
import { DYNAMIC_MODULES, MODULES } from './modules/registry.js';
import { API_ROUTES } from './api-routes.js';
import { ProjectStageController } from './platform/project-stages/project-stage.controller.js';

/** Routes served on purpose without a description, each with its reason. None today. */
const UNDESCRIBED: Readonly<Record<string, string>> = {};

const metadata = (key: string, target: object): unknown => Reflect.getMetadata(key, target);

/** `GET /v1/things/{thingId}` for each handler of the controllers of the modules. */
function registeredRoutes(): string[] {
  const controllers = [
    ...MODULES.flatMap(
      (module) => (metadata('controllers', module) as Type<unknown>[] | undefined) ?? [],
    ),
    // A dynamic module carries its controllers in what `register` returns, so it is named here.
    AccountController,
    AuthController,
    BackchannelLogoutController,
    InvitationController,
    // A platform module, so it is not in `MODULES`.
    ProjectStageController,
  ];
  return controllers.flatMap((controller) => {
    const base = (metadata(PATH_METADATA, controller) as string | undefined) ?? '';
    const prototype = controller.prototype as object;
    return Object.getOwnPropertyNames(prototype).flatMap((name) => {
      const handler = Reflect.getOwnPropertyDescriptor(prototype, name)?.value as unknown;
      if (name === 'constructor' || typeof handler !== 'function') return [];
      const method = metadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) return [];
      const path = `/${base}/${(metadata(PATH_METADATA, handler) as string | undefined) ?? ''}`
        .replaceAll(/\/+/g, '/')
        .replace(/(.)\/$/, '$1')
        .replaceAll(/:(\w+)/g, '{$1}');
      return [`${RequestMethod[method]} ${path}`];
    });
  });
}

const described = API_ROUTES.map((route) => `${route.method.toUpperCase()} ${route.path}`);

describe('the API description', () => {
  it('covers every dynamic module', () => {
    // A new dynamic module has to add its controllers to `registeredRoutes` above.
    expect(Object.keys(DYNAMIC_MODULES)).toEqual(['AuthSessionModule']);
  });

  it('describes every registered route, apart from the reasoned exceptions', () => {
    const missing = registeredRoutes().filter(
      (route) => !described.includes(route) && !Object.hasOwn(UNDESCRIBED, route),
    );
    expect(missing).toEqual([]);
  });

  it('describes no route that is not registered', () => {
    const registered = registeredRoutes();
    expect(described.filter((route) => !registered.includes(route))).toEqual([]);
  });

  it('gives every route its own operation id, and builds', () => {
    const ids = API_ROUTES.map((route) => route.operationId);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
    const document = buildOpenApiDocument(API_ROUTES, { title: 'test', version: '0' });
    const operations = Object.values(document.paths).flatMap((path) => Object.keys(path as object));
    expect(operations).toHaveLength(API_ROUTES.length);
  });
});
