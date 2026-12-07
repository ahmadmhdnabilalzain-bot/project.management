import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { renderUi } from '../test/render-ui';
import { ProjectSwitcher } from './project-switcher';

// Its own file on purpose: the panel is a lazy chunk, and only the first opening in a module
// instance suspends. Keep this the only test here, or a sibling will load the chunk first.
it('shows_a_loading_status_while_the_lazy_panel_chunk_loads', async () => {
  await renderUi(
    <ProjectSwitcher projects={[]} selectedId={undefined} onSelect={() => undefined} />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Switch project' }));

  // Right after the click the chunk has not resolved yet: the fallback is on screen.
  expect(screen.getByRole('status')).toHaveTextContent('Loading projects…');

  expect(await screen.findByRole('heading', { name: 'No projects yet' })).toBeInTheDocument();
});
