import type { LabourWidget } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { dashboardClient, fakeDashboard, testWidget } from '../../test/fake-dashboard';
import { renderApp } from '../../test/render-app';

const TITLE = 'Manpower and attendance';
const trade = (nameEn: string | null, nameAr: string | null, deployed: number) => ({
  nameEn,
  nameAr,
  deployed,
});

const labour: LabourWidget = {
  day: '2027-01-02',
  asOf: '2027-01-02T06:15:00.000Z',
  total: { deployed: 47, onSiteNow: 31, presentToday: 38 },
  companies: [
    {
      organisationId: '0190c7a1-0000-7000-8000-000000000001',
      nameEn: 'Ironbark',
      nameAr: 'خشب الحديد',
      deployed: 40,
      onSiteNow: 31,
      presentToday: 38,
      trades: [trade('Carpenter', 'نجار', 35), trade(null, null, 5)],
    },
  ],
  hasMore: false,
  others: { deployed: 7, onSiteNow: null, presentToday: null },
  incomplete: false,
  presenceIncomplete: true,
};

const open = (data: LabourWidget, language: 'en' | 'ar' = 'en') =>
  renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/dashboard`,
    language,
    permissions: ['dashboard:view'],
    apiClient: dashboardClient(fakeDashboard([testWidget('W19', TITLE)], { W19: data })),
  });

const card = async (name = TITLE) => within(await screen.findByRole('region', { name }));
const row = (scope: Awaited<ReturnType<typeof card>>, name: string) =>
  within(scope.getByText(name).closest('li') as HTMLElement);

describe('the labour card', () => {
  it('shows who is deployed and on site by company and trade', async () => {
    await open(labour);

    const scope = await card();
    await scope.findByText('Ironbark');
    expect(scope.getAllByText('On site now')[0]?.parentElement).toHaveTextContent('31');
    const company = row(scope, 'Ironbark');
    expect(company.getByText('Deployed').parentElement).toHaveTextContent('40');
    expect(company.getByText('Present today').parentElement).toHaveTextContent('38');
    const first = company.getByText('Carpenter 35');
    expect(first.closest('p')).toHaveTextContent('Carpenter 35 · Other trades 5');
    // Each trade is isolated, or English names read backwards on an Arabic page.
    expect(first.tagName).toBe('BDI');
  });

  it('says a hidden number is hidden and never shows it as zero', async () => {
    await open(labour);

    const scope = await card();
    await scope.findByText('Ironbark');
    const others = row(scope, 'Other companies together');
    expect(others.getByText('On site now').parentElement).toHaveTextContent('Not shown');
    expect(others.queryByText('0')).not.toBeInTheDocument();
    expect(scope.getByText('Numbers under five are not shown.')).toBeVisible();
  });

  it('does not call a project empty when its numbers are only too small to show', async () => {
    const nothing = { deployed: 0, onSiteNow: null, presentToday: null };
    await open({ ...labour, total: nothing, companies: [], others: null, incomplete: true });

    const scope = await card();
    expect(await scope.findByText('Numbers under five are not shown.')).toBeVisible();
    expect(scope.queryByText('Nobody is deployed today')).not.toBeInTheDocument();
  });

  it('says that nobody is deployed', async () => {
    const nothing = { deployed: 0, onSiteNow: null, presentToday: null };
    await open({
      ...labour,
      total: nothing,
      companies: [],
      others: null,
      presenceIncomplete: false,
    });

    const scope = await card();
    expect(await scope.findByText('Nobody is deployed today')).toBeVisible();
  });

  it('is in Arabic with the Arabic names', async () => {
    await open(labour, 'ar');

    const scope = await card(`${TITLE} (ar)`);
    expect(await scope.findByText('خشب الحديد')).toBeVisible();
    expect(scope.getByText(/^نجار /)).toBeVisible();
    expect(scope.queryByText(/Carpenter|Other trades/)).not.toBeInTheDocument();
  });

  it('has no serious accessibility fault', async () => {
    await open(labour);
    await (await card()).findByText('Ironbark');

    expect(await seriousViolations()).toEqual([]);
  });
});
