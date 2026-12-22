/**
 * The HTTP histogram's route class (ADR-0018 O8), worked out from what the HTTP instrumentation
 * records: it offers no way to add an attribute of our own to its metric.
 */
import type { Attributes } from '@opentelemetry/api';

/** `search` is a route whose last segment is `search`. No route serves files itself today. */
export function routeClassOf(method: string, route: string): 'read' | 'write' | 'search' {
  if (route.endsWith('/search')) {
    return 'search';
  }
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? 'read' : 'write';
}

/** Adds `pm.route.class`, and names a request that matched no route `unmatched`. */
export function withRouteClass(attributes: Attributes): Attributes {
  const method = attributes['http.request.method'];
  if (typeof method !== 'string' || attributes['pm.route.class'] !== undefined) {
    return attributes;
  }
  const route = attributes['http.route'] ?? 'unmatched';
  return {
    ...attributes,
    'http.route': route,
    'pm.route.class': routeClassOf(method, typeof route === 'string' ? route : ''),
  };
}
