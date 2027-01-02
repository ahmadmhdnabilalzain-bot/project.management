import {
  acceptRequiredSubmittalRoute,
  readSpecificationBookRoute,
  type RouteContract,
  withdrawRequiredSubmittalRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { BOOK_ID, fakeRequired, type FakeRequired, READING } from '../../test/fake-required';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/document-control/required-submittals`;
const BOOK = `${LIST}?source=submittal&sourceId=${BOOK_ID}`;
const WRITER = ['requirement:view', 'requirement:manage'];

async function open(path: string, server: FakeRequired = {}, permissions = WRITER) {
  const required = fakeRequired(server);
  await renderApp({ path, permissions, apiClient: required.client });
  await screen.findByRole('heading', { level: 1, name: 'Required submittals' });
  const sent = (route: RouteContract) =>
    required.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the list of what must be submitted', () => {
  it('shows each line with where it stands in the specification', async () => {
    await open(LIST);

    const row = await screen.findByRole('row', { name: /Tile data sheets/ });
    expect(row).toHaveTextContent('09 30 13 · 1.2 A');
    expect(row).toHaveTextContent('Material');
  });

  it('gives a reader no way to change it, and reads no book for one', async () => {
    const { sent } = await open(BOOK, {}, ['requirement:view']);

    await screen.findByRole('row', { name: /Tile data sheets/ });
    expect(screen.queryByRole('button', { name: /Withdraw/ })).not.toBeInTheDocument();
    expect(sent(readSpecificationBookRoute)).toEqual([]);
  });

  it('leaves out what was withdrawn, and withdraws a line', async () => {
    const { sent } = await open(LIST);

    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw Tile data sheets' }));

    await waitFor(() => {
      expect(sent(withdrawRequiredSubmittalRoute)).toHaveLength(1);
    });
  });

  it('tells a writer where to start when it is empty', async () => {
    await open(LIST, { rows: [] });

    expect(await screen.findByText(/choose Read for submittals/)).toBeInTheDocument();
  });
});

describe('the lines of a book', () => {
  it('keeps section and clause in their own order inside an Arabic sentence', async () => {
    await open(BOOK);

    // Without an isolate, `09 30 13` is read as `13 30 09` on a right to left screen.
    const where = await screen.findByText(/clause \u20661\.2 B\u2069/);
    expect(where).toHaveTextContent(/Section \u2066\d\d \d\d \d\d\u2069/);
  });

  it('says under the title that the title carries no amount', async () => {
    await open(BOOK);

    await userEvent.click(await screen.findByRole('button', { name: 'Accept clause 1.2 B' }));

    expect(screen.getByRole('dialog')).toHaveTextContent('A title never carries an amount');
  });

  it('asks for what the book does not say, and sends what the person chose', async () => {
    const { sent } = await open(BOOK);
    await userEvent.click(await screen.findByRole('button', { name: 'Accept clause 1.2 B' }));
    const dialog = screen.getByRole('dialog', { name: /^Accept clause \u20661\.2 B\u2069$/ });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));
    expect(sent(acceptRequiredSubmittalRoute)).toEqual([]);

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Kind/), 'Method statement');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Discipline/), 'Structure');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));

    await waitFor(() => {
      expect(sent(acceptRequiredSubmittalRoute)).toHaveLength(1);
    });
    expect(sent(acceptRequiredSubmittalRoute)[0]?.body).toEqual({
      source: 'submittal',
      sourceId: BOOK_ID,
      key: 'b'.repeat(64),
      kind: 'method_statement',
      titleEn: 'Warranty terms',
      disciplineCode: 'STR',
    });
  });

  it('offers no second acceptance of a line on the list', async () => {
    await open(BOOK);

    await screen.findByRole('button', { name: 'Accept clause 1.2 B' });
    expect(screen.queryByRole('button', { name: 'Accept clause 1.2 A' })).not.toBeInTheDocument();
    expect(screen.getByText('On the list')).toBeInTheDocument();
  });

  it('says that the file is not read yet rather than that it asks nothing', async () => {
    await open(BOOK, { reading: { ...READING, read: false, lines: [] } });

    expect(
      await screen.findByText('The words of this file have not been read yet'),
    ).toBeInTheDocument();
  });
});
