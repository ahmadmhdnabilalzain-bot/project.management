import { FUNCTION_NAMES } from '../expr/index.js';

/** Definition key: `quality.wir.rebar` (design §2.4.1). */
export const DEFINITION_KEY_PATTERN = /^[a-z][a-z0-9_.]{0,63}$/;
/** Section, field and option keys. Unique across the whole definition because expressions use them bare. */
export const FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Words a section or field key may not be (design §2.4.1): the expression keywords, every
 * whitelisted function and the names a JavaScript object would answer to. The evaluator
 * never resolves a name through an object, so the last group is defence in depth.
 */
export const RESERVED_KEYS: ReadonlySet<string> = new Set([
  'true',
  'false',
  'and',
  'or',
  'not',
  'in',
  ...FUNCTION_NAMES,
  '__proto__',
  'constructor',
  'prototype',
]);
