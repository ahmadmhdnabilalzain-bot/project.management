/**
 * The rule on `@RequireOwnData` routes: they live under `v1/me`, and nothing in the path, query
 * or body can name a person or an organisation. Input it cannot read is refused too.
 */
import type { Type } from '@nestjs/common';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import { z, type ZodType } from 'zod';
import { CurrentPrincipal } from '../../src/platform/authz/current-principal.decorator.js';
import { OWN_DATA_KEY } from '../../src/platform/authz/require-own-data.decorator.js';

const NAMES_SOMEONE =
  /user|member|person|people|employee|staff|worker|owner|actor|principal|organi[sz]ation|orgid|recipient/i;
/**
 * Inputs that name a company only to be compared with the caller's own, and select nothing. Each
 * entry is one route and one field, and the route must answer 409 to any other value.
 */
const CONFIRMS_OWN: ReadonlySet<string> = new Set([
  // "Mark all read" from a screen left open across a change of company.
  'NotificationController.markAllRead:organisationId',
]);

const INPUT_KINDS = new Set<number>([
  RouteParamtypes.BODY,
  RouteParamtypes.QUERY,
  RouteParamtypes.PARAM,
]);

/** Arguments that hand a route the request itself, where anything can be named. */
const OPAQUE_KINDS: ReadonlyMap<number, string> = new Map([
  [RouteParamtypes.REQUEST, 'reads the raw request'],
  [RouteParamtypes.HEADERS, 'reads the headers'],
  [RouteParamtypes.RAW_BODY, 'reads the raw body'],
  [RouteParamtypes.SESSION, 'reads the session'],
  [RouteParamtypes.HOST, 'reads the host'],
  [RouteParamtypes.FILE, 'takes a file'],
  [RouteParamtypes.FILES, 'takes files'],
]);

/** A custom decorator may read anything, so only the one that gives the principal passes. */
function customDecoratorProblem({ factory }: Argument): string | undefined {
  const probe = Reflect.getMetadata('__routeArguments__', PrincipalProbe, 'probe') as Record<
    string,
    Argument
  >;
  const allowed = Object.values(probe)[0]?.factory;
  return factory === allowed ? undefined : 'reads the request through an unknown decorator';
}

class PrincipalProbe {
  probe(@CurrentPrincipal() _principal: unknown): void {
    return;
  }
}

interface Argument {
  readonly factory?: unknown;
  readonly data?: unknown;
  readonly pipes: readonly object[];
}

/** Every property name a schema accepts, at any depth. */
function propertyNames(node: unknown): string[] {
  if (typeof node !== 'object' || node === null) return [];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => [
    ...(key === 'properties' && typeof value === 'object' && value !== null
      ? Object.keys(value)
      : []),
    ...propertyNames(value),
  ]);
}

/** The names one argument takes from the request, or `undefined` when they cannot be read. */
function namesOf({ data, pipes }: Argument): string[] | undefined {
  const schema = pipes.map((pipe) => (pipe as { readonly schema?: ZodType }).schema)[0];
  const inSchema =
    schema === undefined
      ? []
      : propertyNames(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }));
  if (typeof data === 'string') return [data, ...inSchema];
  return inSchema.length > 0 ? inSchema : undefined;
}

const pathOf = (target: object): string => {
  const path = Reflect.getMetadata('path', target) as string | undefined;
  return (path ?? '').replace(/^\/|\/$/g, '');
};

function violationsOf(controller: Type<unknown>, method: string, handler: object): string[] {
  const path = [pathOf(controller), pathOf(handler)].filter(Boolean).join('/');
  const found = new Set<string>();
  if (!`${path}/`.startsWith('v1/me/')) found.add('not under v1/me');
  for (const [, name] of path.matchAll(/:(\w+)/g)) {
    if (NAMES_SOMEONE.test(name ?? '')) found.add(`takes ${String(name)}`);
  }
  const args = (Reflect.getMetadata('__routeArguments__', controller, method) ?? {}) as Record<
    string,
    Argument
  >;
  for (const [key, argument] of Object.entries(args)) {
    if (key.includes('__customRouteArgs__')) {
      const problem = customDecoratorProblem(argument);
      if (problem !== undefined) found.add(problem);
      continue;
    }
    const kind = Number(key.split(':')[0]);
    const opaque = OPAQUE_KINDS.get(kind);
    if (opaque !== undefined) found.add(opaque);
    if (!INPUT_KINDS.has(kind)) continue;
    const names = namesOf(argument);
    if (names === undefined) found.add('input without a schema');
    names
      ?.filter((name) => NAMES_SOMEONE.test(name))
      .filter((name) => !CONFIRMS_OWN.has(`${controller.name}.${method}:${name}`))
      .forEach((name) => found.add(`takes ${name}`));
  }
  return [...found].map((problem) => `${controller.name}.${method}: ${problem}`);
}

export function findOwnDataViolations(controller: Type<unknown>): string[] {
  const prototype = controller.prototype as object;
  return Object.getOwnPropertyNames(prototype).flatMap((method) => {
    const handler = Reflect.get(prototype, method) as object;
    const isOwnData =
      method !== 'constructor' && Reflect.getMetadata(OWN_DATA_KEY, handler) !== undefined;
    return isOwnData ? violationsOf(controller, method, handler) : [];
  });
}
