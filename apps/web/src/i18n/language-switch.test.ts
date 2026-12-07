import { beforeEach, describe, expect, it } from 'vitest';
import { createI18n } from './index';
import { LANGUAGE_STORAGE_KEY } from './language-preference';

function environment(browserLanguages: readonly string[] = ['en-US']) {
  return { storage: window.localStorage, browserLanguages, root: document.documentElement };
}

describe('i18n language switching', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = '';
    document.documentElement.dir = '';
  });

  it('starts_in_english_ltr_by_default', async () => {
    await createI18n(environment());
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('starts_in_arabic_when_the_browser_prefers_arabic', async () => {
    await createI18n(environment(['ar-AE', 'en']));
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('switching_to_arabic_sets_lang_and_dir_and_persists_the_choice', async () => {
    const i18n = await createI18n(environment());

    await i18n.changeLanguage('ar');

    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('ar');
  });

  it('restores_the_stored_language_after_a_reload', async () => {
    const first = await createI18n(environment());
    await first.changeLanguage('ar');
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';

    const afterReload = await createI18n(environment(['en-US']));

    expect(afterReload.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('ignores_a_corrupt_stored_value', async () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'klingon');
    const i18n = await createI18n(environment());
    expect(i18n.language).toBe('en');
  });

  it('switching_back_to_english_restores_ltr', async () => {
    const i18n = await createI18n(environment(['ar']));
    await i18n.changeLanguage('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
  });
});
