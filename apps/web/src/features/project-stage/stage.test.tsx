import type { StageView } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import {
  fakeSetup,
  HOST_ADMINISTRATOR,
  PROJECT_RECORD,
  type FakeSetup,
} from '../../test/fake-setup';
import { renderApp } from '../../test/render-app';

const view = (changes: Partial<StageView> = {}): StageView => ({
  stage: 'design',
  earlyWorks: false,
  mayOpen: false,
  mayMarkEarlyWorks: false,
  submissionsOpen: false,
  ...changes,
});
const refused = (status: number, code: string) =>
  new ApiError({ code, message: 'refused', operation: 'stage', status });

const open = async (setup: FakeSetup) => {
  const server = fakeSetup(setup);
  await renderApp({
    path: `/set-up/projects/${PROJECT_RECORD.id}`,
    user: HOST_ADMINISTRATOR,
    apiClient: server.client,
  });
  const section = await screen.findByRole('region', { name: 'Project stage' });
  return { server, section };
};

const dialogFor = async (section: HTMLElement) => {
  await userEvent.click(await within(section).findByRole('button', { name: 'Move the stage' }));
  return screen.getByRole('dialog');
};

describe('the stage of a project, on its set-up page', () => {
  it('says where the project stands and what the next stage opens', async () => {
    const { section } = await open({ stage: view() });

    expect(await within(section).findByText('Design')).toBeInTheDocument();
    expect(section).toHaveTextContent('Stage 2 of 6');
    expect(section).toHaveTextContent('Next: Tender');
    expect(section).toHaveTextContent('The tender goes to the bidders');
  });

  it('names nothing further at the last stage', async () => {
    const { section } = await open({ stage: view({ stage: 'handover' }) });

    expect(await within(section).findByText('Handover')).toBeInTheDocument();
    expect(section).not.toHaveTextContent('Next:');
  });

  it('offers no button to a person who may not move it, and says who may', async () => {
    const { section } = await open({ stage: view() });

    expect(
      await within(section).findByText(/Employer's representative on tenders/),
    ).toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([403, 404])('says how to see it when the server answers %s', async (status) => {
    const { section } = await open({ stageFailure: refused(status, 'NOT_FOUND') });

    expect(await within(section).findByText(/seated on this project/)).toBeInTheDocument();
    expect(within(section).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows any other failure as one, with a way to try again', async () => {
    const { section } = await open({ stageFailure: refused(400, 'VALIDATION_FAILED') });

    expect(await within(section).findByRole('alert')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('asks before the step: a later stage and a reason, and that it happens once', async () => {
    const { server, section } = await open({ stage: view({ mayOpen: true }) });
    const dialog = await dialogFor(section);

    expect(dialog).toHaveTextContent('only once');
    const choices = within(within(dialog).getByLabelText(/Move to/)).getAllByRole('option');
    expect(choices.map((one) => one.textContent)).toEqual([
      'Choose…',
      'Tender',
      'Award',
      'Construction',
      'Handover',
    ]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(server.sent('openProjectStage')).toEqual([]);

    await userEvent.selectOptions(within(dialog).getByLabelText(/Move to/), 'construction');
    // Everything between here and there opens, not the last step alone.
    expect(dialog).toHaveTextContent('Submittals');
    expect(dialog).toHaveTextContent('Site records');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(server.sent('openProjectStage')).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/Why/), '  Works are on site.  ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));

    expect(server.sent('openProjectStage')).toMatchObject([
      {
        params: { projectId: PROJECT_RECORD.id },
        body: {
          stage: 'construction',
          reason: 'Works are on site.',
          evidence: { kind: 'project', id: PROJECT_RECORD.id },
        },
        idempotencyKey: expect.any(String) as string,
      },
    ]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the dialog and says in plain words why the server refused', async () => {
    const { section } = await open({
      stage: view({ mayOpen: true }),
      refusal: refused(422, 'STAGE_TRANSITION_BLOCKED'),
    });
    const dialog = await dialogFor(section);
    await userEvent.selectOptions(within(dialog).getByLabelText(/Move to/), 'award');
    await userEvent.type(within(dialog).getByLabelText(/Why/), 'Awarded.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The project cannot move to that stage from where it is now.',
    );
    expect(dialog).not.toHaveTextContent('STAGE_TRANSITION_BLOCKED');
  });

  it('keeps Cancel still while the move is on its way', async () => {
    const { section } = await open({
      stage: view({ mayOpen: true }),
      holds: 'openProjectStage',
    });
    const dialog = await dialogFor(section);
    await userEvent.selectOptions(within(dialog).getByLabelText(/Move to/), 'award');
    await userEvent.type(within(dialog).getByLabelText(/Why/), 'Awarded.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('has no serious accessibility fault', async () => {
    const { section } = await open({ stage: view({ mayOpen: true }) });
    await dialogFor(section);

    expect(await seriousViolations()).toEqual([]);
  });
});
