import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../../test/render-app';

describe('document control register page', () => {
  it('renders_the_empty_register_under_the_project_route_group', async () => {
    await renderApp({ path: '/projects/p-1/document-control' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Document control' }),
    ).toBeInTheDocument();
    expect(screen.getByText('No documents yet')).toBeInTheDocument();
  });

  it('renders_in_arabic', async () => {
    await renderApp({ path: '/projects/p-1/document-control', language: 'ar' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'التحكم بالوثائق' }),
    ).toBeInTheDocument();
  });
});
