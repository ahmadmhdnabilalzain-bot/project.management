import { z } from 'zod';

/** Maximum tree depth in levels (path segments). Keeps paths well inside an index entry. */
export const MAX_TREE_DEPTH = 32;
/** Longest single code, in characters. */
export const MAX_NODE_CODE_LENGTH = 32;
/** Longest path: every level at the longest code, plus one separator each. */
export const MAX_NODE_PATH_LENGTH = MAX_TREE_DEPTH * (MAX_NODE_CODE_LENGTH + 1);

/**
 * A node code is one path segment. ASCII letters, digits, `.` and `-` only:
 * no `/` (the separator), no `_` or `%` (LIKE wildcards in prefix queries), no
 * whitespace. Codes are case-sensitive.
 * Accepts `B1`, `L03`, `3.2.1`, `P-2`. Rejects `b_1`, `a/b`, `-x`, `` (empty).
 * Tester: https://regex101.com/?regex=%5E%5BA-Za-z0-9%5D%5BA-Za-z0-9.-%5D%7B0%2C31%7D%24&testString=B1%0AL03%0A3.2.1%0Ab_1%0Aa%2Fb
 */
export const NODE_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,31}$/;
export const nodeCodeSchema = z.string().regex(NODE_CODE_PATTERN, 'Invalid node code');

/**
 * Materialised path: `/` followed by the codes from the root down, joined by
 * `/`, for example `/site1/b1/l3`. This is the location scope form the policy
 * service consumes (a scope grants the node at the path and everything below).
 * Accepts `/site1/b1/l3` and `/p`. Rejects `site1/b1` (no leading slash),
 * `/a//b` (empty segment) and `/a/` (trailing slash).
 * Tester: https://regex101.com/?regex=%5E(%5C%2F%5BA-Za-z0-9%5D%5BA-Za-z0-9.-%5D%7B0%2C31%7D)%7B1%2C32%7D%24&testString=%2Fsite1%2Fb1%2Fl3%0A%2Fp%0Asite1%2Fb1%0A%2Fa%2F%2Fb%0A%2Fa%2F
 */
export const NODE_PATH_PATTERN = /^(\/[A-Za-z0-9][A-Za-z0-9.-]{0,31}){1,32}$/;
export const nodePathSchema = z
  .string()
  .max(MAX_NODE_PATH_LENGTH)
  .regex(NODE_PATH_PATTERN, 'Invalid node path');
