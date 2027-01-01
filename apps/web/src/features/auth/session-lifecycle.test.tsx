import { QUALITY_PERMISSIONS } from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { sessionQueryKey } from '../../api/query-keys';
import {
  OTHER_ORGANISATION_ID,
  OTHER_PROJECT,
  refusal,
  TEST_ORGANISATION_ID,
  TEST_PROJECT,
  testUser,
} from '../../test/fake-api';
import { renderApp } from '../../test/render-app';
import { reloadWhenRestored } from './restored-page';

const twoCompanies = [
  { organisationId: TEST_ORGANISATION_ID, name: 'Gulf Build' },
  { organisationId: OTHER_ORGANISATION_ID, name: 'Harbour Consult' },
];
const projectPath = `/projects/${TEST_PROJECT.projectId}`;
const granted = [QUALITY_PERMISSIONS.viewInspections];
const qualityLink = () =>
  within(screen.getByRole('navigation')).queryByRole('link', { name: 'Quality' });

async function openProject() {
  const app = await renderApp({ path: projectPath, permissions: granted });
  expect(await screen.findByRole('heading', { name: 'Marina Tower' })).toBeInTheDocument();
  return app;
}

describe('a seat that is lost while the project is open', () => {
  it.each([
    [404, 'NOT_FOUND'],
    [403, 'PERMISSION_DENIED'],
  ])('takes the project and its menu away on %i', async (status, code) => {
    const { api, queryClient } = await openProject();
    expect(qualityLink()).toBeInTheDocument();

    api.state.projectFailure = refusal(status, code, 'getSessionProject');
    await queryClient.invalidateQueries({ queryKey: ['projects'] });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Marina Tower' })).not.toBeInTheDocument();
    expect(qualityLink()).not.toBeInTheDocument();
  });

  it('keeps the last answer when the server only fails for a moment', async () => {
    const { api, queryClient } = await openProject();

    api.state.projectFailure = refusal(503, 'SERVICE_UNAVAILABLE', 'getSessionProject');
    await queryClient.invalidateQueries({ queryKey: ['projects'] });

    expect(screen.getByRole('heading', { name: 'Marina Tower' })).toBeInTheDocument();
    expect(qualityLink()).toBeInTheDocument();
  });

  it('shows nothing that needs a permission before the answer arrives', async () => {
    await renderApp({
      path: projectPath,
      permissions: granted,
      projectFailure: 'never',
    });

    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(qualityLink()).not.toBeInTheDocument();
  });
});

describe('another person or company behind the same tab', () => {
  it('drops the first person’s data when someone else is signed in from another tab', async () => {
    const { api, queryClient } = await openProject();
    queryClient.setQueryData(['any-feature'], 'seen by the first person');

    api.state.user = testUser({
      identityId: '0190c7a1-0000-7000-8000-000000000099',
      displayName: 'Second Person',
    });
    api.state.projects = [];
    await queryClient.invalidateQueries({ queryKey: sessionQueryKey });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByText('Marina Tower')).not.toBeInTheDocument();
    expect(queryClient.getQueryData(['any-feature'])).toBeUndefined();
  });

  it('asks who is there again whenever the window gets the focus', async () => {
    const { api } = await openProject();
    const asked = () => api.call.mock.calls.filter(([r]) => r.operationId === 'getSession').length;
    const before = asked();

    window.dispatchEvent(new Event('visibilitychange'));

    await waitFor(() => {
      expect(asked()).toBeGreaterThan(before);
    });
  });

  it('asks nothing again by itself when the network comes back', async () => {
    const { api } = await openProject();
    const before = api.call.mock.calls.length;

    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(api.call.mock.calls).toHaveLength(before);
  });

  it('names the company of the project, not the chosen one', async () => {
    await renderApp({
      user: testUser({ organisations: twoCompanies }),
      path: `/projects/${OTHER_PROJECT.projectId}`,
      projects: [TEST_PROJECT, OTHER_PROJECT],
    });
    expect(await screen.findByRole('heading', { name: 'Harbour Quay' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch project' })).toHaveTextContent(
      'Harbour Quay',
    );

    await userEvent.click(screen.getByRole('button', { name: /Account menu/ }));

    const companies = screen.getByRole('group', { name: 'Company' });
    const marked = () =>
      within(companies)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-current') === 'true')
        .map((button) => button.textContent);
    expect(marked()).toEqual(['Harbour Consult']);

    // Gulf Build is already chosen on the server: picking it leaves the other company's project.
    await userEvent.click(within(companies).getByRole('button', { name: 'Gulf Build' }));
    expect(await screen.findByRole('heading', { name: TEST_PROJECT.name })).toBeInTheDocument();
  });

  it('leaves the project when the company is changed', async () => {
    await renderApp({
      user: testUser({ organisations: twoCompanies }),
      path: projectPath,
      projects: [TEST_PROJECT, OTHER_PROJECT],
    });
    await screen.findByRole('heading', { name: 'Marina Tower' });

    await userEvent.click(screen.getByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Harbour Consult' }));

    expect(await screen.findByRole('heading', { name: 'Harbour Quay' })).toBeInTheDocument();
  });
});

describe('the project switcher', () => {
  it('keeps the section when another project is chosen', async () => {
    const second = { ...TEST_PROJECT, projectId: OTHER_PROJECT.projectId, name: 'Palm Villas' };
    const { router } = await renderApp({
      path: `${projectPath}/quality`,
      projects: [TEST_PROJECT, second],
      permissions: granted,
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Switch project' }));
    await userEvent.click(await screen.findByRole('button', { name: /Palm Villas/ }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${second.projectId}/quality`);
    });
  });
});

describe('leaving and coming back', () => {
  it('reloads a page the browser restores from its back-forward cache, and only then', () => {
    const reload = vi.fn();
    const target = new EventTarget();
    reloadWhenRestored(target, reload);

    target.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    expect(reload).not.toHaveBeenCalled();
    target.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says on the signed-out page that the provider session did not end', async () => {
    const { assign } = await renderApp({ idpLogout: 'failed' });

    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/signed-out?idp=failed');
    });
  });

  it('forgets the started sign-in once a session is there', async () => {
    window.sessionStorage.setItem('pm.signin.started', String(Date.now()));

    await renderApp();

    await waitFor(() => {
      expect(window.sessionStorage.getItem('pm.signin.started')).toBeNull();
    });
  });
});

describe('screens before the app', () => {
  it('sends someone who pressed Back after signing out to sign in, not to an error', async () => {
    window.sessionStorage.setItem('pm.signin.started', String(Date.now()));
    const entries = vi
      .spyOn(window.performance, 'getEntriesByType')
      .mockReturnValue([{ type: 'back_forward' } as unknown as PerformanceEntry]);

    const { assign } = await renderApp({ user: null });

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(expect.stringContaining('/auth/login'));
    });
    expect(screen.queryByRole('heading', { name: /Sign-in failed/ })).not.toBeInTheDocument();
    entries.mockRestore();
  });

  it('opens system status when the session cannot be read', async () => {
    await renderApp({
      user: refusal(503, 'SESSION_STORE_UNAVAILABLE', 'getSession'),
      path: '/status',
    });

    expect(await screen.findByRole('heading', { name: 'System status' })).toBeInTheDocument();
  });

  it.each([
    [
      'the company choice',
      { user: testUser({ organisations: twoCompanies, organisationId: null }) },
      /Choose a company/,
    ],
    ['the sign-in loop', { user: null, looping: true }, /Sign-in failed/],
  ])(
    'titles and focuses %s',
    async (
      _name,
      { looping, ...options }: { looping?: boolean; user: ReturnType<typeof testUser> | null },
      title,
    ) => {
      if (looping) window.sessionStorage.setItem('pm.signin.started', String(Date.now()));

      await renderApp(options);

      const heading = await screen.findByRole('heading', { name: title });
      await waitFor(() => {
        expect(heading).toHaveFocus();
      });
      expect(document.title).toMatch(title);
    },
  );
});
