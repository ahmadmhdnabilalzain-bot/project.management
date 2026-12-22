/**
 * Span-name validation (ADR-0018 O6, layer 2). A name comes only from the route registry
 * template, `{METHOD} {template}`; anything that does not look like one becomes
 * `{METHOD} unmatched`, so a raw path can never become a name. Defence in depth.
 */

import { isBlockedValue } from '../redaction/index.js';

const UNMATCHED = 'unmatched';
/** A route template is short; a long segment or name is more likely data than a template. */
const MAX_SEGMENT_LENGTH = 40;
const MAX_NAME_LENGTH = 200;
const METHOD = /^[A-Z]{3,10}$/;
const LITERAL_SEGMENT = /^[a-z][a-z0-9_-]*$/;
const PARAM_SEGMENT = /^(?::[A-Za-z][A-Za-z0-9_]*|\{[A-Za-z][A-Za-z0-9_]*\})$/;
const HEX_ID_LIKE = /^[0-9a-fA-F-]{8,}$/;
/** Four digits in a row are an id or a number that names something, such as `user_12345678`. */
const DIGIT_RUN = /\d{4}/;

function isAllowedSegment(segment: string): boolean {
  if (segment === '*' || PARAM_SEGMENT.test(segment)) {
    return true;
  }
  if (segment.length > MAX_SEGMENT_LENGTH) {
    return false;
  }
  if (/^\d+$/.test(segment) || HEX_ID_LIKE.test(segment) || DIGIT_RUN.test(segment)) {
    return false;
  }
  if (/[@?=.]/.test(segment)) {
    return false;
  }
  return LITERAL_SEGMENT.test(segment);
}

/** Returns the name unchanged when it is a valid route-template name, else `{METHOD} unmatched`. */
export function sanitizeSpanName(
  name: string,
  isBlocked: (value: string) => boolean = isBlockedValue,
): string {
  const space = name.indexOf(' ');
  const method = space === -1 ? name : name.slice(0, space);
  const fallback = `${METHOD.test(method) ? method : '_OTHER'} ${UNMATCHED}`;
  if (space === -1 || !METHOD.test(method) || name.length > MAX_NAME_LENGTH || isBlocked(name)) {
    return fallback;
  }
  const path = name.slice(space + 1);
  if (path === UNMATCHED) {
    return name;
  }
  if (!path.startsWith('/') || path.includes(' ')) {
    return fallback;
  }
  const segments = path.split('/').slice(1);
  return segments.every((segment) => segment === '' || isAllowedSegment(segment)) ? name : fallback;
}

/**
 * True when `route` is a route template (as `http.route` carries it) or `unmatched`: literal
 * segments, `{param}` or `:param` segments and `*`, with no raw id, digit run, file name or
 * blocklisted value. Used for the `http.route` metric label, so a raw path can never become one.
 */
export function isRouteTemplate(route: string): boolean {
  if (route === UNMATCHED) {
    return true;
  }
  if (!route.startsWith('/') || route.length > MAX_NAME_LENGTH || isBlockedValue(route)) {
    return false;
  }
  return route
    .split('/')
    .slice(1)
    .every((segment) => segment === '' || isAllowedSegment(segment));
}
