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
 * whitespace. 1 to 32 characters, starting with a letter or digit. Input is
 * case-insensitive and normalised to upper case, so `b1` and `B1` are the same
 * code and a code is unique among its siblings regardless of case.
 * Accepts `B1`, `l03`, `3.2.1`, `P-2`. Rejects `b_1`, `a/b`, `-x`, `` (empty).
 * Tester: https://regex101.com/?regex=%5E%5BA-Za-z0-9%5D%5BA-Za-z0-9.-%5D%7B0%2C31%7D%24&testString=B1%0AL03%0A3.2.1%0Ab_1%0Aa%2Fb
 */
export const NODE_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,31}$/;
export const nodeCodeSchema = z
  .string()
  .regex(NODE_CODE_PATTERN, 'Invalid node code')
  .transform((code) => code.toUpperCase());

/**
 * Materialised path: `/` followed by the (upper-case) codes from the root down,
 * joined by `/`, for example `/SITE1/B1/L3`. This is the location scope form the
 * policy service consumes (a scope grants the node at the path and everything
 * below). Input is case-insensitive and normalised to upper case.
 * Accepts `/SITE1/B1/L3`, `/site1/b1` and `/p`. Rejects `SITE1/B1` (no leading
 * slash), `/a//b` (empty segment) and `/a/` (trailing slash).
 * Tester: https://regex101.com/?regex=%5E(%5C%2F%5BA-Za-z0-9%5D%5BA-Za-z0-9.-%5D%7B0%2C31%7D)%7B1%2C32%7D%24&testString=%2Fsite1%2Fb1%2Fl3%0A%2Fp%0Asite1%2Fb1%0A%2Fa%2F%2Fb%0A%2Fa%2F
 */
export const NODE_PATH_PATTERN = /^(\/[A-Za-z0-9][A-Za-z0-9.-]{0,31}){1,32}$/;
export const nodePathSchema = z
  .string()
  .max(MAX_NODE_PATH_LENGTH)
  .regex(NODE_PATH_PATTERN, 'Invalid node path')
  .transform((path) => path.toUpperCase());
