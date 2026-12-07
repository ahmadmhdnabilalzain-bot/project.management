import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { canonicalBytes } from './canonical.js';
import { SignatureCoreError } from './errors.js';
import { sha256Hex } from './hash.js';
import { INTENT_CODES, INTENT_TEXTS, findIntentText, latestIntentText } from './intents.js';

const lock = JSON.parse(
  readFileSync(new URL('../fixtures/intent-texts.lock.json', import.meta.url), 'utf8'),
) as Record<string, string>;

describe('intent texts', () => {
  it.each(INTENT_TEXTS.map((entry) => [`${entry.code}@${String(entry.version)}`, entry] as const))(
    'fails_when_%s_changes_without_a_version_bump',
    (id, entry) => {
      const hash = sha256Hex(canonicalBytes({ textEn: entry.textEn, textAr: entry.textAr }));
      expect(lock[id], `${id} is not in the lock: run scripts/generate-fixtures.mjs intents`).toBe(
        hash,
      );
    },
  );

  it('has_no_lock_entry_without_a_text', () => {
    const ids = new Set(INTENT_TEXTS.map((entry) => `${entry.code}@${String(entry.version)}`));
    expect(Object.keys(lock).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('defines_every_code_in_both_languages', () => {
    for (const code of INTENT_CODES) {
      const entry = latestIntentText(code);
      expect(entry.textEn.length).toBeGreaterThan(20);
      expect(/\p{Script=Arabic}/u.test(entry.textAr)).toBe(true);
      expect(/\p{Script=Latin}/u.test(entry.textAr)).toBe(false);
    }
  });

  it('keeps_every_text_in_unicode_nfc', () => {
    for (const entry of INTENT_TEXTS) {
      expect(entry.textAr.normalize('NFC')).toBe(entry.textAr);
      expect(entry.textEn.normalize('NFC')).toBe(entry.textEn);
    }
  });

  it('has_unique_code_and_version_pairs', () => {
    const ids = INTENT_TEXTS.map((entry) => `${entry.code}@${String(entry.version)}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('finds_an_exact_version_and_misses_an_unknown_one', () => {
    expect(findIntentText('approve_record', 1)?.code).toBe('approve_record');
    expect(findIntentText('approve_record', 99)).toBeUndefined();
    expect(findIntentText('not_a_code', 1)).toBeUndefined();
  });

  it('throws_INTENT_UNKNOWN_for_a_code_without_text', () => {
    expect(() => latestIntentText('nope' as never)).toThrow(SignatureCoreError);
  });
});
