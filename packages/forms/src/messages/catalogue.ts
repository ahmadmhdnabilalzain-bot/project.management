import { ANSWER_MESSAGES } from './answers.js';
import { DEFINITION_MESSAGES, EXPRESSION_MESSAGES } from './definition.js';

/** Every error code of this package in English and Arabic (design §3.2, conventions §11). */
export const FORM_MESSAGES = Object.freeze({
  ...DEFINITION_MESSAGES,
  ...EXPRESSION_MESSAGES,
  ...ANSWER_MESSAGES,
});

export type FormErrorCode = keyof typeof FORM_MESSAGES;

export function describeFormError(
  code: FormErrorCode,
  locale: 'en' | 'ar',
  params: Readonly<Record<string, string | number | boolean>> = {},
): string {
  return FORM_MESSAGES[code][locale].replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}
