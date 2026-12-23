/** In the demo, the example area of quality and safety stands where the empty page would. */
import { QUALITY_PERMISSIONS } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

vi.mock('virtual:showcase', () => import('./shell'));

describe.each([
  ['en', 'Main navigation', 'Quality', 'Quality and safety'],
  ['ar', 'التنقل الرئيسي', 'الجودة', 'الجودة والسلامة'],
] as const)('the menu of a demo, in %s', (language, navigation, quality, area) => {
  it('has_the_quality_area_and_no_second_quality_entry', async () => {
    await renderApp({
      language,
      path: `/projects/${TEST_PROJECT.projectId}`,
      permissions: [QUALITY_PERMISSIONS.viewInspections],
    });

    const menu = within(screen.getByRole('navigation', { name: navigation }));
    expect(await menu.findByRole('button', { name: area })).toBeVisible();
    expect(menu.queryByRole('link', { name: quality })).not.toBeInTheDocument();
  });
});
