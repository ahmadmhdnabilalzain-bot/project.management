import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/errors';
import { ensureNamespace, withNamespace } from '../i18n/lazy-namespace';
import { createI18n } from '../i18n';
import { renderUi } from '../test/render-ui';
import { renderApp } from '../test/render-app';
import { RouteError } from './route-error-page';
import { RoutePending } from './route-pending';

describe('RouteError (error boundary of a route inside the frame)', () => {
  it('shows_the_error_state_with_the_words_for_the_code_and_reference_and_retries', async () => {
    const reset = vi.fn();
    const error = new ApiError({
      code: 'INTERNAL_ERROR',
      message: 'stack and internals',
      operation: 'getReady',
      requestId: 'req-5',
      problem: {
        type: 'about:blank',
        title: 'The service is busy',
        status: 503,
        code: 'INTERNAL_ERROR',
        requestId: 'req-5',
      },
    });
    await renderUi(<RouteError error={error} reset={reset} />);

    const alert = screen.getByRole('alert');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Something went wrong' }),
    ).toBeInTheDocument();
    expect(alert).toHaveTextContent('Something failed on our side.');
    expect(alert).not.toHaveTextContent('The service is busy');
    expect(alert).toHaveTextContent('Reference: req-5');
    expect(alert).not.toHaveTextContent('stack and internals');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('does_not_render_its_own_main_landmark_because_the_frame_already_has_one', async () => {
    await renderUi(<RouteError error={new Error('x')} reset={() => undefined} />);
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
  });
});

describe('RoutePending', () => {
  it('announces_loading_once_and_hides_the_placeholder_blocks', async () => {
    const { container } = await renderUi(<RoutePending />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it('is_announced_in_arabic', async () => {
    await renderUi(<RoutePending />, { language: 'ar' });
    expect(screen.getByRole('status')).toHaveTextContent('جارٍ التحميل…');
  });
});

describe('lazy routes', () => {
  it('load_a_page_and_its_strings_on_demand_in_english_and_arabic', async () => {
    await renderApp({
      path: '/status',
      language: 'ar',
      apiClient: { call: () => new Promise(() => undefined) } as never,
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'حالة النظام' }),
    ).toBeInTheDocument();
  });

  it('keep_the_feature_strings_out_of_the_eager_resources', async () => {
    const i18n = await createI18n({
      storage: window.localStorage,
      browserLanguages: ['en'],
      root: document.documentElement,
    });
    expect(i18n.hasResourceBundle('en', 'status')).toBe(false);
    expect(i18n.hasResourceBundle('en', 'dashboard')).toBe(false);
    expect(i18n.hasResourceBundle('en', 'shell')).toBe(true);
  });
});

describe('ensureNamespace and withNamespace', () => {
  const bundle = { en: { hello: 'Hello' }, ar: { hello: 'مرحبا' } };

  it('registers_both_languages_once', async () => {
    const i18n = await createI18n({
      storage: window.localStorage,
      browserLanguages: ['en'],
      root: document.documentElement,
    });
    const add = vi.spyOn(i18n, 'addResourceBundle');
    ensureNamespace(i18n, 'demo', bundle);
    ensureNamespace(i18n, 'demo', bundle);
    expect(add).toHaveBeenCalledTimes(2);
    expect(i18n.getResource('ar', 'demo', 'hello')).toBe('مرحبا');
  });

  it('wraps_a_page_so_its_strings_exist_before_it_renders_and_follow_the_language', async () => {
    function Page() {
      return <p>demo</p>;
    }
    const Wrapped = withNamespace('demo2', bundle, Page);
    const { i18n } = await renderUi(<Wrapped />);
    expect(screen.getByText('demo')).toBeInTheDocument();
    expect(i18n.t('hello', { ns: 'demo2' } as never)).toBe('Hello');
    await i18n.changeLanguage('ar');
    await waitFor(() => {
      expect(i18n.t('hello', { ns: 'demo2' } as never)).toBe('مرحبا');
    });
    expect(Wrapped.displayName).toBe('WithNamespace(demo2)');
  });
});
