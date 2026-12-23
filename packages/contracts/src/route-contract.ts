import type { ZodType } from 'zod';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** The longest list cursor a query accepts. A signed cursor (conventions 2.2) is some 400 characters. */
export const LIST_CURSOR_MAX = 2048;

export interface ResponseContract {
  readonly description: string;
  readonly schema: ZodType;
  /** Defaults to `application/json`. */
  readonly contentType?: string;
}

/**
 * One HTTP operation. The API registers the route from this descriptor and the
 * OpenAPI document is generated from the same descriptor, so the two cannot drift.
 */
export interface RouteContract {
  readonly operationId: string;
  readonly method: HttpMethod;
  /** OpenAPI path template, e.g. `/projects/{projectId}`. */
  readonly path: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly responses: Readonly<Record<number, ResponseContract>>;
}

/** Identity helper that keeps contracts literal-typed and checked. */
export function defineRoute<const T extends RouteContract>(route: T): T {
  return route;
}
