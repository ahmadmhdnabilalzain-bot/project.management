import { getPlantCertificateBoardRoute, type PlantBoardEntry } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { id } from '../../test/fake-contracts';
import { fakePlant, plantAsset, plantCertificate, type FakePlant } from '../../test/fake-plant-api';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/plant`;
const BOARD = `${REGISTER}/certificates`;

const entry = (
  ref: string,
  state: PlantBoardEntry['certificate']['state'],
  daysLeft: number,
): PlantBoardEntry => ({
  assetId: id(`e${ref.slice(-1)}`),
  assetRef: ref,
  category: 'tower_crane',
  makeModel: 'Liebherr 280',
  certificate: { ...plantCertificate, id: id(`c${ref.slice(-1)}`), state },
  daysLeft,
});

const ENTRIES = [
  entry('EQP-TWR-0001', 'expired', -12),
  entry('EQP-TWR-0002', 'expiring', 1),
  entry('EQP-TWR-0003', 'pending_verification', 200),
  entry('EQP-TWR-0004', 'verified', 300),
];

const CONSULTANT = ['plant_certificate:view', 'plant_certificate:verify'];

const open = (
  path: string,
  server: FakePlant = {},
  {
    permissions = CONSULTANT,
    language = 'en',
  }: { readonly permissions?: string[]; readonly language?: 'en' | 'ar' } = {},
) =>
  renderApp({
    path,
    language,
    permissions,
    apiClient: fakePlant({ assets: [plantAsset()], board: ENTRIES, ...server }).client,
  });

describe('the certificate board', () => {
  it('puts_what_ran_out_first_then_what_waits_then_the_rest', async () => {
    await open(BOARD);

    await screen.findByText('EQP-TWR-0001');
    const groups = screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent);
    expect(groups).toEqual(['Ran out', 'Waiting to be confirmed', 'Expires soon', 'Confirmed']);
  });

  it('says_how_many_days_are_left_and_leads_to_the_machine', async () => {
    await open(BOARD);

    const ran = within(await screen.findByRole('region', { name: 'Ran out' }));
    expect(ran.getByText('Ran out 12 days ago')).toBeVisible();
    expect(ran.getByRole('link', { name: 'EQP-TWR-0001' })).toHaveAttribute(
      'href',
      `${REGISTER}/${ENTRIES[0]?.assetId ?? ''}`,
    );
    expect(screen.getByText('1 day left')).toBeVisible();
    expect(screen.getByText('200 days left')).toBeVisible();
  });

  it('says_when_there_is_none', async () => {
    await open(BOARD, { board: [] });

    expect(await screen.findByText('No certificates yet')).toBeVisible();
  });

  it('is_not_found_for_whoever_is_refused', async () => {
    const operation = getPlantCertificateBoardRoute.operationId;
    await open(BOARD, { failOnce: { [operation]: [refusal(403, 'FORBIDDEN', operation)] } });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  it('is_in_the_menu_and_on_the_register_for_who_holds_only_certificates', async () => {
    await open(REGISTER);

    expect(await screen.findByRole('link', { name: 'Certificates' })).toHaveAttribute(
      'href',
      BOARD,
    );
    expect(screen.getByRole('link', { name: 'Plant' })).toBeInTheDocument();
  });

  it('is_not_offered_on_the_register_without_the_permission', async () => {
    await open(REGISTER, {}, { permissions: ['plant:view'] });

    await screen.findByRole('heading', { level: 1, name: 'Plant' });
    expect(screen.queryByRole('link', { name: 'Certificates' })).not.toBeInTheDocument();
  });

  it('speaks_arabic_without_accessibility_faults', async () => {
    await open(BOARD, {}, { language: 'ar' });

    expect(await screen.findByRole('heading', { level: 1, name: 'الشهادات' })).toBeVisible();
    await screen.findByText('EQP-TWR-0001');
    expect(await seriousViolations()).toEqual([]);
  });
});
