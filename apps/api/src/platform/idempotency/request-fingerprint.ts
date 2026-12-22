import { canonicalJson, sha256Hex } from '../audit/canonical-json.js';

export interface FingerprintInput {
  readonly method: string;
  /** The route template, e.g. `/v1/wbs-nodes/{nodeId}`, never the concrete URL. */
  readonly routeTemplate: string;
  /** Path parameter values by name, so the same key on a different record is a different request. */
  readonly pathParams: Readonly<Record<string, string>>;
  /**
   * The company the caller acts for, where one person may act for several and the answer differs:
   * the same key sent for another company is then a different request, never a replay.
   */
  readonly actingOrgId?: string;
  /** The parsed JSON body, or `undefined` when the request has none. */
  readonly body: unknown;
}

/**
 * The identity of a request for idempotency (docs/api/conventions.md section 4.3):
 * SHA-256 of the method, the route template, the path parameter values and the
 * canonical JSON of the body (sorted keys, no whitespace), so equal requests
 * hash equally however the client orders keys. Query parameters are not
 * included: a state-changing route that depends on one declares it as a path
 * parameter or body field. Returns lowercase hex.
 */
export function fingerprintRequest(input: FingerprintInput): string {
  return sha256Hex(
    canonicalJson({
      method: input.method.toUpperCase(),
      route: input.routeTemplate,
      params: { ...input.pathParams },
      ...(input.actingOrgId === undefined ? {} : { actingOrgId: input.actingOrgId }),
      body: input.body === undefined ? null : input.body,
    }),
  );
}
