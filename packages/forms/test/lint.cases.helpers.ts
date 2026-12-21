import type { FormDefinition, LintCode, LintOptions } from '../src/index.js';
import { sectionOf, validJson, type JsonObject } from './support.js';

export interface LintCase {
  readonly code: LintCode;
  readonly name: string;
  /** Returns the broken input and the options to lint it with. */
  readonly build: () => { readonly input: unknown; readonly options?: LintOptions };
  /** The issue path the code must be reported at. */
  readonly path?: readonly (string | number)[];
}

export const mutate = (change: (definition: JsonObject) => void): { input: unknown } => {
  const input = validJson();
  change(input);
  return { input };
};

export const addField = (definition: JsonObject, sectionKey: string, field: JsonObject): void => {
  (sectionOf(definition, sectionKey).fields as JsonObject[]).push(field);
};

export const label = (en: string, ar = 'نص'): JsonObject => ({ en, ar });

/** An earlier published version of the golden definition, which a test then changes. */
export function earlier(change: (definition: JsonObject) => void): FormDefinition {
  const definition = validJson();
  change(definition);
  return definition as unknown as FormDefinition;
}
