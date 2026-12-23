import { createHash } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';
import { assertDefinition, compileForm, contentHash, type FormDefinition } from '@pm/forms';
import { FORM_LINT_OPTIONS } from './form-catalogue.js';
import { storedHash } from './form-template.mapper.js';

const HASH_PORTS = {
  canonicalise: canonicalizeJson,
  sha256Hex: (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'),
};

/**
 * What a document passes before it becomes a version, whoever publishes it. Throws
 * `FormDefinitionError` with every issue; the hash is that of the compiled form.
 */
export function checkDefinition(
  document: unknown,
  earlierVersions: readonly FormDefinition[],
): { readonly definition: FormDefinition; readonly hash: string } {
  const definition = assertDefinition(document, { ...FORM_LINT_OPTIONS, earlierVersions });
  return { definition, hash: storedHash(contentHash(compileForm(definition), HASH_PORTS)) };
}
