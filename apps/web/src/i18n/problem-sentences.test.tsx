import { act, render, screen } from '@testing-library/react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import en from '../locales/en/errors.json';
import failures from '../locales/en/failures.json';
import { createI18n } from './index';
import { resources } from './resources';

const environment = {
  storage: window.localStorage,
  browserLanguages: ['en'],
  root: document.documentElement,
};

function Refusal() {
  const { t } = useTranslation('errors');
  return <p>{t('code.STAGE_GATE_CLOSED')}</p>;
}

describe('the sentences for refusals', () => {
  it('stay_out_of_the_first_load', () => {
    expect(resources.en.errors).toEqual(failures);
  });

  it('replace_the_general_words_on_a_screen_that_was_drawn_before_they_arrived', async () => {
    const arrival = Promise.withResolvers<object>();
    const i18n = await createI18n({ ...environment, loadSentences: () => arrival.promise });
    render(
      <I18nextProvider i18n={i18n}>
        <Refusal />
      </I18nextProvider>,
    );
    expect(screen.getByText(failures.unexplained)).toBeInTheDocument();

    await act(async () => {
      arrival.resolve(en);
      await arrival.promise;
    });

    expect(await screen.findByText(en.code.STAGE_GATE_CLOSED)).toBeInTheDocument();
    expect(i18n.t('network', { ns: 'errors' })).toBe(failures.network);
  });

  it('leave_general_words_and_never_a_bare_code_when_they_do_not_arrive', async () => {
    const i18n = await createI18n({
      ...environment,
      loadSentences: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    expect(i18n.t('code.STAGE_GATE_CLOSED', { ns: 'errors' })).toBe(failures.unexplained);
    expect(i18n.t('status.404', { ns: 'errors' })).toBe(failures.status['404']);
  });

  it('come_with_the_arabic_strings', async () => {
    const i18n = await createI18n({
      ...environment,
      browserLanguages: ['ar'],
      loadSentences: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    expect(i18n.t('code.STAGE_GATE_CLOSED', { ns: 'errors' })).toMatch(/[\u0600-\u06FF]/);
    expect(i18n.t('network', { ns: 'errors' })).toMatch(/[\u0600-\u06FF]/);
  });
});
