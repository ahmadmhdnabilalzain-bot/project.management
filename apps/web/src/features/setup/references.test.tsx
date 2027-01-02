import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal } from '../../test/fake-api';
import { fakeSetup, HOST_ADMINISTRATOR, PROJECT_RECORD } from '../../test/fake-setup';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const open = (server = fakeSetup(), user = HOST_ADMINISTRATOR) =>
  renderApp({ path: `/set-up/projects/${PROJECT_RECORD.id}`, user, apiClient: server.client });

const panel = async () => screen.findByRole('region', { name: 'Official references' });
const editButton = { name: 'Edit references' };

describe('the official references of a project', () => {
  it('shows what is written, and says what is not', async () => {
    await open();
    const region = await panel();

    expect(await within(region).findByText('613-123')).toBeInTheDocument();
    expect(within(region).getByText('BP-2026-00123')).toBeInTheDocument();
    expect(within(region).getAllByText('Not written yet')).toHaveLength(2);
  });

  it('writes the whole set against the version read, empty as absent', async () => {
    const server = fakeSetup();
    await open(server);
    await userEvent.click(await within(await panel()).findByRole('button', editButton));
    const dialog = screen.getByRole('dialog');
    await userEvent.clear(within(dialog).getByLabelText(/Permit reference/));
    await userEvent.type(within(dialog).getByLabelText(/^Area/), '  Al Barsha South ');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(server.sent('setProjectReferences')).toMatchObject([
      {
        ifMatch: 3,
        body: {
          plotNumber: '613-123',
          area: 'Al Barsha South',
          permitReference: null,
          registrationReference: null,
        },
      },
    ]);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps the dialog and what was typed when the server refuses', async () => {
    await open(fakeSetup({ refusal: refusal(409, 'STALE_VERSION', 'setProjectReferences') }));
    await userEvent.click(await within(await panel()).findByRole('button', editButton));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Area/), 'Deira');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Area/)).toHaveValue('Deira');
  });

  it('offers no change to a person who may not edit the project', async () => {
    const companyPermissions = HOST_ADMINISTRATOR.companyPermissions.filter(
      (permission) => permission !== 'project:edit',
    );
    await open(fakeSetup(), { ...HOST_ADMINISTRATOR, companyPermissions });
    const region = await panel();

    expect(await within(region).findByText('613-123')).toBeInTheDocument();
    expect(within(region).queryByRole('button', editButton)).not.toBeInTheDocument();
  });

  it('has no serious accessibility fault', async () => {
    await open();
    await within(await panel()).findByText('613-123');

    expect(await seriousViolations()).toEqual([]);
  });
});
