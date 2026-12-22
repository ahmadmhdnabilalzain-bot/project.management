import { z } from 'zod';
import type { CompiledForm } from '../compile/compile.js';
import type { FormField } from '../dsl/definition.js';
import { uuid } from './leaf-kit.js';

const COMPUTED_TYPES = {
  number: z.string(),
  text: z.string(),
  date: z.string(),
  boolean: z.boolean(),
} as const;

/**
 * JSON Schema (draft 2020-12) of the answers a client sends, for documentation and the
 * public API (design §3.1). Shape only: visibility, required and rules need `validateAnswers`.
 */
export function answersJsonSchema(compiled: CompiledForm): unknown {
  const shapeOf = (fields: readonly FormField[]) =>
    Object.fromEntries(
      fields.flatMap((field) => {
        if (field.type === 'computed') {
          const computed = COMPUTED_TYPES[field.result].meta({ readOnly: true });
          return [[field.key, computed.optional()] as const];
        }
        const leaf = compiled.leaves.get(field.key);
        return leaf === undefined ? [] : [[field.key, leaf.optional()] as const];
      }),
    );
  const shape: Record<string, z.ZodType> = {};
  for (const section of compiled.definition.sections) {
    if (section.repeat === undefined) {
      Object.assign(shape, shapeOf(section.fields));
      continue;
    }
    const row = z.strictObject({ rowId: uuid, ...shapeOf(section.fields) });
    shape[section.key] = z.array(row).max(section.repeat.max).optional();
  }
  return z.toJSONSchema(z.strictObject(shape), { io: 'input' });
}
