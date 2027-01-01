import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Language } from '../../i18n/resources';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  certificate,
  fakeHandover,
  handoverItem,
  handoverMeter,
  type FakeHandover,
} from '../../test/fake-handover';
import { renderApp } from '../../test/render-app';

const ROOT = `/projects/${TEST_PROJECT.projectId}/handover`;
const ITEM = `${ROOT}/items/${handoverItem().id}`;

const open = (path: string, server: FakeHandover = {}, language: Language = 'en') =>
  renderApp({
    path,
    language,
    permissions: ['closeout:view', 'toc:view'],
    apiClient: fakeHandover(server).client,
  });

describe('the readiness of the handover', () => {
  it('names what blocks it, who has to move, and links to the item', async () => {
    await open(ROOT);

    const link = await screen.findByRole('link', { name: 'Pump manual' });

    expect(link.getAttribute('href')).toBe(ITEM);
    const text = document.body.textContent;
    expect(text).toContain('42.5%');
    expect(text).toContain('2 things block it');
    expect(text).toContain('With the provider: Gulf Build');
    expect(text).toContain('The employer attests the authority approvals');
    expect(text).toContain('Not counted');
    expect(await seriousViolations()).toEqual([]);
  });

  it('says so when nothing blocks', async () => {
    await open(ROOT, { meter: handoverMeter({ blocking: [], blockingCount: 0, state: 'ready' }) });

    expect(
      await screen.findByRole('heading', { name: 'Nothing blocks the handover' }),
    ).toBeDefined();
  });

  it('tells a person it is not open to them, with no figures', async () => {
    await open(ROOT, { meter: refusal(403, 'FORBIDDEN', 'getHandoverMeter') });

    expect(await screen.findByRole('heading', { name: 'Not open to you' })).toBeDefined();
    expect(document.body.textContent).not.toContain('%');
  });

  it('reads right to left in Arabic', async () => {
    await open(ROOT, {}, 'ar');

    await screen.findByRole('link', { name: 'دليل المضخة' });

    expect(document.documentElement.dir).toBe('rtl');
    expect(document.body.textContent).toContain('بناء الخليج');
  });
});

describe('the package', () => {
  it('lists items by category with their state and provider', async () => {
    await open(`${ROOT}/items`);

    expect(
      await screen.findByRole('heading', { name: 'Operation and maintenance manuals' }),
    ).toBeDefined();
    expect(screen.getByRole('link', { name: 'Pump manual' }).getAttribute('href')).toBe(ITEM);
    expect(screen.getByText('Returned')).toBeDefined();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows an item with its rounds and what the reviewer wrote', async () => {
    await open(ITEM);

    expect(await screen.findByRole('heading', { level: 1, name: 'Pump manual' })).toBeDefined();
    const text = document.body.textContent;
    expect(text).toContain('Pages are missing.');
    expect(text).toContain('manual.pdf');
    expect(await seriousViolations()).toEqual([]);
  });

  it('says an item that cannot be read is not there', async () => {
    await open(ITEM, { item: refusal(404, 'NOT_FOUND', 'getCloseoutItem') });

    expect(await screen.findByRole('heading', { name: 'Not found' })).toBeDefined();
  });
});

describe('the certificates', () => {
  it('lists them and shows what stays open, with a link', async () => {
    const one = certificate();
    await open(`${ROOT}/certificates/${one.id}`);

    expect(await screen.findByRole('link', { name: 'COP-0001' })).toBeDefined();
    expect(document.body.textContent).toContain('Fixed when it is requested');
    expect(await seriousViolations()).toEqual([]);
  });

  it('says when there is none', async () => {
    await open(`${ROOT}/certificates`, { certificates: [] });

    expect(await screen.findByRole('heading', { name: 'No certificate yet' })).toBeDefined();
  });
});
