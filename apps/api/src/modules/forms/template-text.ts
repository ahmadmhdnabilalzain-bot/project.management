import { MONEY_GUARD_MAX_LENGTH } from '@pm/contracts';
import type { MoneyGuard } from '../../platform/money-guard/index.js';

/** One piece of text of a template document. The path is built only when it is asked for. */
export interface TemplateText {
  readonly text: string;
  readonly path: () => string;
}

/**
 * Every string and property name of a template document. All of them are checked, not a list of
 * known text properties, so text in a property added later cannot slip past the money guard. The
 * one exception is the value of the definition's own `key`: an identifier with a fixed pattern,
 * random when the server makes it.
 *
 * A name is reported at the path of the object that holds it, so a refusal never repeats it. It
 * comes before anything under it, so no later path repeats a refused name either.
 *
 * Call only on a document `parseDraftDocument` accepted: it bounds depth and name length.
 */
export function* templateTexts(
  value: unknown,
  segments: readonly string[] = ['document'],
): Generator<TemplateText> {
  const path = () => segments.join('.');
  if (typeof value === 'string') {
    yield { text: value, path };
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [name, child] of Object.entries(value)) {
    if (!Array.isArray(value)) yield { text: name, path };
    if (name === 'key' && segments.length === 1) continue;
    yield* templateTexts(child, [...segments, name]);
  }
}

/** Throws at the first piece of text the money guard refuses, naming where it is. */
export function assertNoMoney(guard: Pick<MoneyGuard, 'scan' | 'check'>, document: unknown): void {
  for (const { text, path } of templateTexts(document)) {
    // `check` refuses, logs and names the field, so the path is only built for a refusal.
    if (text.length > MONEY_GUARD_MAX_LENGTH || !guard.scan(text).clean) guard.check(path(), text);
  }
}
