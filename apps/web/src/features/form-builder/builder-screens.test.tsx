import {
  createDefinitionRoute,
  definitionListSchema,
  getDraftRoute,
  publishDraftRoute,
  retireVersionRoute,
  saveDraftRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { testUser } from '../../test/fake-api';
import {
  fakeTemplates,
  TEMPLATE_ID,
  templateDocument,
  templateRow,
  templateVersion,
  type FakeTemplates,
} from '../../test/fake-templates';
import { renderApp } from '../../test/render-app';

const LIBRARY = '/form-templates';
const TEMPLATE = `${LIBRARY}/${TEMPLATE_ID}`;
const ADMINISTRATOR = [
  'form_template:view',
  'form_template:create',
  'form_template:edit',
  'form_template:publish',
  'form_template:retire',
];

async function open(
  path: string,
  server: FakeTemplates = {},
  {
    language = 'en',
    permissions = ADMINISTRATOR,
  }: { readonly language?: 'en' | 'ar'; readonly permissions?: string[] } = {},
) {
  const fake = fakeTemplates(server);
  const app = await renderApp({
    path,
    language,
    apiClient: fake.client,
    user: testUser({ companyPermissions: permissions }),
  });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

describe('the fake server', () => {
  it('answers_as_the_contracts_say', () => {
    const page = { data: [templateRow()], page: { limit: 50, nextCursor: null } };
    expect(() => definitionListSchema.parse(page)).not.toThrow();
  });
});

describe('the library', () => {
  it('names_each_template_with_its_kind_and_state', async () => {
    await open(LIBRARY, {
      rows: [templateRow({ latestVersion: { number: 2, status: 'published' } })],
    });
    const link = await screen.findByRole('link', { name: 'Scaffold check' });
    expect(link.getAttribute('href')).toBe(TEMPLATE);
    const row = link.closest('tr') ?? document.body;
    expect(within(row).getByText('Safety')).toBeTruthy();
    expect(within(row).getByText('Version 2')).toBeTruthy();
  });

  it('asks_for_both_titles_and_opens_the_new_template', async () => {
    const user = userEvent.setup();
    const { router, sent } = await open(LIBRARY);
    await user.click(await screen.findByRole('button', { name: 'New template' }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(screen.getAllByText('Write the title in both languages.')).toHaveLength(2);
    expect(sent(createDefinitionRoute)).toHaveLength(0);
    await user.type(screen.getByRole('textbox', { name: /Title in English/ }), 'Lifting check');
    await user.type(screen.getByRole('textbox', { name: /Title in Arabic/ }), 'فحص الرفع');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(TEMPLATE);
    });
    expect(sent(createDefinitionRoute)[0]).toMatchObject({
      body: { document: { title: { en: 'Lifting check', ar: 'فحص الرفع' } } },
    });
  });

  it('offers_no_new_template_without_the_right', async () => {
    await open(LIBRARY, {}, { permissions: ['form_template:view'] });
    await screen.findByRole('link', { name: 'Scaffold check' });
    expect(screen.queryByRole('button', { name: 'New template' })).toBeNull();
  });
});

describe('building a template', () => {
  it('adds_a_line_and_saves_it_on_the_version_it_read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(TEMPLATE);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Type of line' }), 'text');
    await user.click(screen.getByRole('button', { name: 'Add line' }));
    const line = screen.getByRole('heading', { name: 'Line 2: Text' }).closest('li');
    const inLine = within(line ?? document.body);
    await user.type(inLine.getByRole('textbox', { name: 'Wording (English)' }), 'Remarks');
    await user.type(inLine.getByRole('textbox', { name: 'Wording (Arabic)' }), 'ملاحظات');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeTruthy();
    expect(sent(saveDraftRoute)[0]).toMatchObject({
      ifMatch: 1,
      body: {
        document: {
          sections: [{ fields: [{ key: 'base' }, { type: 'text', label: { en: 'Remarks' } }] }],
        },
      },
    });
  });

  it('saves_before_publishing_and_publishes_the_saved_version_once_confirmed', async () => {
    const user = userEvent.setup();
    const { sent } = await open(TEMPLATE);
    await user.type(await screen.findByRole('textbox', { name: 'Form title (English)' }), ' 2');
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish this template?' });
    expect(sent(publishDraftRoute)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Published')).toBeTruthy();
    expect(sent(publishDraftRoute)[0]).toMatchObject({ ifMatch: 2 });
    expect(await screen.findByRole('heading', { name: 'Published versions' })).toBeTruthy();
  });

  it('publishes_a_second_version_without_a_reload', async () => {
    const user = userEvent.setup();
    const { sent } = await open(TEMPLATE);
    const title = await screen.findByRole('textbox', { name: 'Form title (English)' });
    const publish = async () => {
      await user.click(screen.getByRole('button', { name: 'Publish' }));
      const dialog = await screen.findByRole('dialog', { name: 'Publish this template?' });
      await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
      expect(await screen.findByText('Published')).toBeTruthy();
    };
    await publish();
    await user.type(title, ' 2');
    await publish();
    expect(sent(publishDraftRoute).map((options) => options?.ifMatch)).toEqual([1, 3]);
  });

  it('shows_what_the_checks_found_and_does_not_offer_to_publish', async () => {
    const user = userEvent.setup();
    const issue = {
      code: 'FORM_SHAPE',
      path: ['sections', 0, 'fields', 1, 'label'],
      message: { en: 'A part needs a line.', ar: 'يحتاج القسم إلى بند.' },
    };
    await open(TEMPLATE, { report: { ok: false, omitted: 2, issues: [issue] } });
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Part 1, line 2: A part needs a line.')).toBeTruthy();
    expect(screen.getByText('And 2 more.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows_the_form_as_it_will_be_filled_in', async () => {
    await open(TEMPLATE);
    const preview = await screen.findByRole('region', { name: 'Preview' });
    expect(await within(preview).findByRole('group', { name: /Base plates/ })).toBeTruthy();
  });

  it('retires_a_version_with_a_reason', async () => {
    const user = userEvent.setup();
    const { sent } = await open(TEMPLATE, { versions: [templateVersion()] });
    await user.click(await screen.findByRole('button', { name: 'Retire version 1' }));
    const dialog = screen.getByRole('dialog', { name: 'Retire version 1?' });
    await user.click(within(dialog).getByRole('button', { name: 'Retire' }));
    expect(within(dialog).getByText('Say why.')).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Replaced.');
    await user.click(within(dialog).getByRole('button', { name: 'Retire' }));
    await waitFor(() => {
      expect(sent(retireVersionRoute)[0]).toMatchObject({ body: { reason: 'Replaced.' } });
    });
  });

  it('shows_a_template_with_conditions_without_offering_to_change_it', async () => {
    const conditional = templateDocument();
    const [section] = conditional.sections;
    await open(TEMPLATE, {
      document: { ...conditional, sections: [{ ...section, visibleWhen: 'base = "yes"' }] },
    });
    expect(await screen.findByText(/cannot edit/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
  });

  it('offers_a_copy_of_a_shipped_template_instead_of_editing_it', async () => {
    const user = userEvent.setup();
    const { sent } = await open(TEMPLATE, { document: null, versions: [templateVersion()] });
    await user.click(await screen.findByRole('button', { name: 'Make a copy' }));
    await waitFor(() => {
      expect(sent(createDefinitionRoute)).toHaveLength(1);
    });
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect(sent(getDraftRoute)).toHaveLength(0);
  });

  it('reads_right_to_left_in_arabic', async () => {
    await open(TEMPLATE, {}, { language: 'ar' });
    expect(await screen.findByRole('button', { name: 'نشر' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'القسم 1' })).toBeTruthy();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
