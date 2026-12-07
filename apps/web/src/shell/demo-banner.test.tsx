import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DeploymentProfileProvider } from '../config/deployment-profile';
import type { DeploymentProfile } from '../config/env';
import { renderApp } from '../test/render-app';
import { DemoBanner } from './demo-banner';

describe('demo banner', () => {
  it.each([
    { language: 'en', text: 'Demo: synthetic data only' },
    { language: 'ar', text: 'نسخة تجريبية: بيانات افتراضية فقط' },
  ] as const)('shows_the_$language_text_once_in_a_demo', async ({ language, text }) => {
    await renderApp({ language, deploymentProfile: 'demo', path: '/status' });
    await screen.findByRole('main');

    expect(screen.getAllByText(text)).toHaveLength(1);
  });

  it.each(['local', 'production'] as const satisfies readonly DeploymentProfile[])(
    'is_absent_when_the_profile_is_%s',
    async (profile) => {
      await renderApp({ deploymentProfile: profile });
      await screen.findByRole('main');

      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    },
  );

  it('is_absent_without_a_provider_because_the_default_profile_is_local', () => {
    render(<DemoBanner />);

    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('has_no_dismiss_control', () => {
    render(
      <DeploymentProfileProvider profile="demo">
        <DemoBanner />
      </DeploymentProfileProvider>,
    );

    expect(screen.getByRole('complementary')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
