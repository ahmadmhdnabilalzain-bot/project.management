import type { FormDefinition, FormField } from '../dsl/definition.js';
import type { FormLimits } from '../dsl/limits.js';
import type { Leaf } from './leaf-kit.js';
import {
  attachmentLeaf,
  checkLeaf,
  choiceLeaf,
  locationLeaf,
  signatureLeaf,
} from './leaf-options.js';
import { numberLeaf, textFieldLeaf, timeLeaf } from './leaf-values.js';

export type { Leaf };

/** `info` takes no answer and `computed` is written by the server, so neither has a leaf. */
function leafFor(field: FormField, limits: FormLimits): Leaf | undefined {
  switch (field.type) {
    case 'text':
      return textFieldLeaf(field, limits);
    case 'number':
      return numberLeaf(field);
    case 'date':
    case 'datetime':
      return timeLeaf(field);
    case 'choice':
      return choiceLeaf(field);
    case 'check':
      return checkLeaf(field, limits);
    case 'attachment':
      return attachmentLeaf(field);
    case 'signature':
      return signatureLeaf();
    case 'location':
      return locationLeaf(field);
    case 'computed':
    case 'info':
      return undefined;
  }
}

export function buildLeaves(definition: FormDefinition, limits: FormLimits): Map<string, Leaf> {
  const leaves = new Map<string, Leaf>();
  for (const section of definition.sections) {
    for (const field of section.fields) {
      const leaf = leafFor(field, limits);
      if (leaf !== undefined) leaves.set(field.key, leaf);
    }
  }
  return leaves;
}
