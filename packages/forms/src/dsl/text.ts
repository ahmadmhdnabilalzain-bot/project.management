import { z } from 'zod';

/** Stable codes for text problems, reported through the issue's `params.formCode`. */
export const TEXT_ISSUE_CODES = {
  blank: 'FORM_TEXT_BLANK',
  tooLong: 'FORM_LIMIT_EXCEEDED',
  bidiControl: 'FORM_BIDI_CONTROL',
  notNfc: 'FORM_TEXT_NOT_NFC',
  controlCharacter: 'FORM_TEXT_CONTROL_CHARACTER',
  loneSurrogate: 'FORM_TEXT_MALFORMED',
} as const;

/** Bidirectional override and isolate controls (design §3.3). LRM, RLM and ALM stay allowed. */
export const BIDI_CONTROL = /[‪-‮⁦-⁩]/u;
/** Everything below U+0020 and DEL, except the line break. */
export function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if ((code < 0x20 && code !== 0x0a) || code === 0x7f) return true;
  }
  return false;
}

function problem(
  ctx: z.RefinementCtx,
  formCode: string,
  message: string,
  params: Record<string, unknown> = {},
): void {
  ctx.addIssue({ code: 'custom', message, params: { formCode, ...params } });
}

/**
 * User-visible plain text of at most `max` characters (code points): never blank, no control
 * characters except line breaks, no bidirectional override or isolate characters, NFC only.
 * It is never parsed as Markdown or HTML (design §2.4.1, §7).
 */
export function plainText(max: number): z.ZodType<string> {
  return z.string().superRefine((value, ctx) => {
    if (!value.isWellFormed()) {
      problem(ctx, TEXT_ISSUE_CODES.loneSurrogate, 'Text contains a lone surrogate');
      return;
    }
    if (value.trim().length === 0) problem(ctx, TEXT_ISSUE_CODES.blank, 'Text must not be blank');
    if (Array.from(value).length > max) {
      problem(ctx, TEXT_ISSUE_CODES.tooLong, `Text is longer than ${String(max)} characters`, {
        limit: max,
      });
    }
    if (hasControlCharacter(value)) {
      problem(ctx, TEXT_ISSUE_CODES.controlCharacter, 'Text contains a control character');
    }
    if (BIDI_CONTROL.test(value))
      problem(ctx, TEXT_ISSUE_CODES.bidiControl, 'Text contains a bidirectional control');
    if (value.normalize('NFC') !== value)
      problem(ctx, TEXT_ISSUE_CODES.notNfc, 'Text is not NFC-normalised');
  });
}

/** Every user-visible text is English and Arabic, both mandatory, with no fallback (design §2.4.1). */
export function bilingualText(max: number) {
  return z.strictObject({ en: plainText(max), ar: plainText(max) });
}

export interface BilingualText {
  readonly en: string;
  readonly ar: string;
}
