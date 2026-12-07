/**
 * Location paths (spec 01 section 3.2, A4) look like `/site/b1/l3`: a leading
 * slash, then one or more segments (LBS node codes). The spec defines no case
 * folding for codes, so segments compare exactly. One trailing slash is allowed.
 * Empty, `.` and `..` segments (and so `//`) are invalid, and so is the root
 * `/`: a prefix must never be able to mean "everything".
 */
const INVALID_SEGMENTS = new Set(['', '.', '..']);

/** Returns the path's segments, or `undefined` when the path is not a valid non-root location path. */
export function parseLocationPath(path: string | undefined): readonly string[] | undefined {
  if (!path?.startsWith('/')) return undefined;
  const body = path.endsWith('/') ? path.slice(1, -1) : path.slice(1);
  const segments = body.split('/');
  return segments.some((segment) => INVALID_SEGMENTS.has(segment)) ? undefined : segments;
}

/** True when `path` is the prefix itself or below it, compared segment by segment. Invalid input never matches. */
export function isWithinPrefix(prefix: string, path: string | undefined): boolean {
  const base = parseLocationPath(prefix);
  const target = parseLocationPath(path);
  if (base === undefined || target === undefined) return false;
  return base.length <= target.length && base.every((segment, index) => target[index] === segment);
}
