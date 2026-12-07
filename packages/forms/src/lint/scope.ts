import type { FormField, FormSection } from '../dsl/definition.js';
import type { ExprScope, ExprType, ScalarType } from '../expr/index.js';

/**
 * The type an expression sees for a field (design §2.5.4). Dates are `YYYY-MM-DD` text.
 * A date-time, a signature (its event id), a location (its node id) and a check (its value)
 * read as text. Choices and attachments read as text or a list of text. `info` fields hold
 * no answer and cannot be referenced.
 */
export function exprTypeOf(field: FormField): ExprType | undefined {
  switch (field.type) {
    case 'number':
      return 'number';
    case 'date':
      return 'date';
    case 'text':
    case 'datetime':
    case 'check':
    case 'signature':
    case 'location':
      return 'text';
    case 'choice':
      return field.multiple === true ? { list: 'text' } : 'text';
    case 'attachment':
      return { list: 'text' };
    case 'computed':
      return field.result;
    case 'info':
      return undefined;
  }
}

const isScalar = (type: ExprType): type is ScalarType => typeof type === 'string';

function fieldTypes(section: FormSection): Map<string, ExprType> {
  const out = new Map<string, ExprType>();
  for (const field of section.fields) {
    const type = exprTypeOf(field);
    if (type !== undefined) out.set(field.key, type);
  }
  return out;
}

/**
 * Scope for an expression written in `host`: every field outside a repeating section by its
 * bare key, plus the projection `section.field` for each repeating section. An expression
 * inside a repeating section also sees that section's own fields as per-row values.
 */
export function scopeFor(
  sections: readonly FormSection[],
  host: FormSection | undefined,
): ExprScope {
  const fields = new Map<string, ExprType>();
  const rows = new Map<string, Map<string, ScalarType>>();
  for (const section of sections) {
    const own = fieldTypes(section);
    if (section.repeat === undefined) {
      for (const [key, type] of own) fields.set(key, type);
      continue;
    }
    rows.set(
      section.key,
      new Map([...own].filter((entry): entry is [string, ScalarType] => isScalar(entry[1]))),
    );
    if (section === host) for (const [key, type] of own) fields.set(key, type);
  }
  return { fields, rows };
}
