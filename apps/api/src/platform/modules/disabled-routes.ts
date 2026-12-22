import { Controller, type DynamicModule, RequestMapping, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import type { ProductModuleId } from '@pm/contracts';
import { Public } from '../authz/public.decorator.js';
import { ModuleDisabledError } from './module-disabled.error.js';

/**
 * A switched-off module is not imported: no providers, controllers, hooks or timers. Its route
 * templates, read from its controllers' own metadata, answer `MODULE_DISABLED` instead, the same
 * for every caller. So a route added to a module is covered without listing it anywhere.
 */

interface RouteTemplate {
  readonly path: string;
  readonly method: number;
}

const keyOf = ({ method, path }: RouteTemplate): string => `${String(method)} ${path}`;

const pathsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).map((path) => String(path ?? ''));

const joinPath = (base: string, path: string): string =>
  `/${[base, path]
    .join('/')
    .split('/')
    .filter((segment) => segment !== '')
    .join('/')}`;

export function controllersOf(module: Type<unknown>): Type<unknown>[] {
  return (Reflect.getMetadata('controllers', module) as Type<unknown>[] | undefined) ?? [];
}

/**
 * The methods of a controller, inherited ones included, as Nest sees them: the nearest definition
 * of a name wins.
 */
export function handlersOf(controller: Type<unknown>): object[] {
  const handlers = new Map<string, unknown>();
  let prototype = controller.prototype as object | null;
  while (prototype !== null && prototype !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (name === 'constructor' || handlers.has(name)) continue;
      handlers.set(name, Reflect.getOwnPropertyDescriptor(prototype, name)?.value);
    }
    prototype = Reflect.getPrototypeOf(prototype);
  }
  return [...handlers.values()].filter((value) => typeof value === 'function');
}

export function routeTemplatesOf(controller: Type<unknown>): RouteTemplate[] {
  const bases = pathsOf(Reflect.getMetadata(PATH_METADATA, controller));
  return handlersOf(controller).flatMap((handler) => {
    const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
    if (method === undefined) return [];
    const paths = pathsOf(Reflect.getMetadata(PATH_METADATA, handler));
    return bases.flatMap((base) => paths.map((path) => ({ method, path: joinPath(base, path) })));
  });
}

/**
 * The stand-in of a switched-off module. `answeredElsewhere` are controllers of the module's own
 * off-behaviour (signed device ingest), whose routes get no stub.
 */
export function createDisabledRoutesModule(
  id: ProductModuleId,
  module: Type<unknown>,
  answeredElsewhere: readonly Type<unknown>[] = [],
): DynamicModule {
  const elsewhere = new Set(answeredElsewhere.flatMap(routeTemplatesOf).map(keyOf));
  const routes = controllersOf(module)
    .flatMap(routeTemplatesOf)
    .filter((route) => !elsewhere.has(keyOf(route)));

  // Nest wants classes: both are empty shells that get their routes and name below.
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class -- routes are added to the prototype
  class DisabledRoutesController {}
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class -- the module identity Nest requires
  class DisabledRoutesModule {}
  routes.forEach((route, index) => {
    const name = `route${String(index)}`;
    const descriptor: PropertyDescriptor = {
      configurable: true,
      value: (): never => {
        throw new ModuleDisabledError();
      },
    };
    Object.defineProperty(DisabledRoutesController.prototype, name, descriptor);
    RequestMapping(route)(DisabledRoutesController.prototype, name, descriptor);
    Public()(DisabledRoutesController.prototype, name, descriptor);
  });
  Object.defineProperty(DisabledRoutesController, 'name', { value: `Disabled:${id}` });
  Controller()(DisabledRoutesController);

  return { module: DisabledRoutesModule, controllers: [DisabledRoutesController] };
}
