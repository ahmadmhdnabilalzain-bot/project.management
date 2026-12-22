import { z } from 'zod';
import type { FormFieldOf } from '../dsl/definition.js';
import type { FormLimits } from '../dsl/limits.js';
import { ANSWER_CODES } from './codes.js';
import { idList, isRepeated, refuse, uuid, type Leaf } from './leaf-kit.js';
import { textLeaf } from './leaf-values.js';

export const DEFAULT_MAX_ATTACHMENTS = 20;

/** An option key, or the keys of a multiple choice sorted (design §2.4.2). */
export function choiceLeaf(field: FormFieldOf<'choice'>): Leaf {
  const options = new Map(field.options.map((option) => [option.key, option]));
  const check = (key: string, ctx: z.RefinementCtx): string => {
    const option = options.get(key);
    if (option === undefined) return refuse(ctx, ANSWER_CODES.optionUnknown);
    return option.retired === true ? refuse(ctx, ANSWER_CODES.optionRetired) : key;
  };
  // The metadata only describes the answer in the JSON Schema: `check` enforces it.
  const offered = field.options.filter((option) => option.retired !== true).map(({ key }) => key);
  const one = z.string().meta({ enum: offered });
  if (field.multiple !== true) return one.transform(check);
  const many = z.array(one).meta({ maxItems: field.maxSelected ?? offered.length });
  return many.transform((keys, ctx) => {
    if (isRepeated(keys)) return refuse(ctx, ANSWER_CODES.invalid);
    if (keys.length > (field.maxSelected ?? options.size)) {
      return refuse(ctx, ANSWER_CODES.selectionCount);
    }
    for (const key of keys) check(key, ctx);
    return [...keys].sort();
  });
}

export interface CheckAnswer {
  readonly value: 'yes' | 'no' | 'na';
  readonly note?: string;
  readonly photos?: readonly string[];
}

/** A checklist item: the result, and a note and photos where the field allows them. */
export function checkLeaf(field: FormFieldOf<'check'>, limits: FormLimits): Leaf {
  const maxPhotos = field.photos?.max ?? 0;
  return z
    .strictObject({
      value: z.enum(['yes', 'no', 'na']),
      note: textLeaf(true, limits.maxTextLength, false).optional(),
      // Without photos the list is still read, so it is refused as not allowed, not as too long.
      photos: idList(maxPhotos || DEFAULT_MAX_ATTACHMENTS).optional(),
    })
    .transform((answer, ctx) => {
      const note = answer.note as string | undefined;
      const isNa = answer.value === 'na';
      const takesNote =
        (field.note !== undefined && field.note !== 'off') ||
        (isNa && field.naRequiresReason === true);
      if (isNa && field.allowNa !== true) return refuse(ctx, ANSWER_CODES.notAllowed);
      if (note !== undefined && note !== '' && !takesNote) {
        return refuse(ctx, ANSWER_CODES.notAllowed);
      }
      if (answer.photos !== undefined && maxPhotos === 0) {
        return refuse(ctx, ANSWER_CODES.notAllowed);
      }
      return {
        value: answer.value,
        ...(note === undefined || note === '' ? {} : { note }),
        ...(answer.photos === undefined || answer.photos.length === 0
          ? {}
          : { photos: answer.photos }),
      } satisfies CheckAnswer;
    });
}

export const attachmentLeaf = (field: FormFieldOf<'attachment'>): Leaf =>
  idList(field.max ?? DEFAULT_MAX_ATTACHMENTS);

export const signatureLeaf = (): Leaf => z.strictObject({ signatureEventId: uuid });

export function locationLeaf(field: FormFieldOf<'location'>): Leaf {
  return z
    .strictObject({ lbsNodeId: uuid, drawingPinId: uuid.optional() })
    .transform((answer, ctx) =>
      answer.drawingPinId !== undefined && field.allowPin !== true
        ? refuse(ctx, ANSWER_CODES.notAllowed)
        : answer,
    );
}
