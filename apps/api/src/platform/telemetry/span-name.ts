/**
 * Span-name validation (ADR-0018 O6, layer 2). A name comes only from the route registry
 * template, `{METHOD} {template}`; anything that does not look like one becomes
 * `{METHOD} unmatched`, so a raw path can never become a name. Defence in depth.
 */

const UNMATCHED = 'unmatched';
const METHOD = /^[A-Z]{3,10}$/;
const LITERAL_SEGMENT = /^[a-z][a-z0-9_-]*$/;
const PARAM_SEGMENT = /^(?::[A-Za-z][A-Za-z0-9_]*|\{[A-Za-z][A-Za-z0-9_]*\})$/;
const HEX_ID_LIKE = /^[0-9a-fA-F-]{8,}$/;

function isAllowedSegment(segment: string): boolean {
  if (segment === '*' || PARAM_SEGMENT.test(segment)) {
    return true;
  }
  if (/^\d+$/.test(segment) || HEX_ID_LIKE.test(segment)) {
    return false;
  }
  if (/[@?=.]/.test(segment)) {
    return false;
  }
  return LITERAL_SEGMENT.test(segment);
}

/** Returns the name unchanged when it is a valid route-template name, else `{METHOD} unmatched`. */
export function sanitizeSpanName(name: string): string {
  const space = name.indexOf(' ');
  const method = space === -1 ? name : name.slice(0, space);
  const fallback = `${METHOD.test(method) ? method : '_OTHER'} ${UNMATCHED}`;
  if (space === -1 || !METHOD.test(method)) {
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
