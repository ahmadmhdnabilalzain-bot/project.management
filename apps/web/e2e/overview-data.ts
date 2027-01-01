import type { ProgressOverview, SubmittalDetail } from '@pm/contracts';
import { id } from './drawing-data';
import { submittals } from './submittal-data';
import { COMPANY } from './support';

// The synthetic records of the project front page's browser tests.

const OURS = COMPANY.organisationId;

/** A register with something in every part: waiting for us, late with others, decided. */
export function register(language: 'en' | 'ar'): readonly SubmittalDetail[] {
  const [tile, drawing, draft] = submittals(language);
  if (!tile || !drawing || !draft) throw new Error('The submittal data changed.');
  const ar = language === 'ar';
  const consultant = ar ? 'الخليج للتصميم' : 'Gulf Design';
  const step = tile.reviewSteps.find((one) => one.status === 'open') ?? tile.reviewSteps[0];
  if (!step) throw new Error('The submittal data has no step.');
  const open = (organisationId: string, name: string, since: string, due: string) => [
    {
      ...step,
      status: 'open' as const,
      organisationId,
      organisationName: name,
      openedAt: `${since}T06:00:00.000Z`,
      dueAt: `${due}T06:00:00.000Z`,
      outcome: null,
      outcomeCode: null,
      decidedAt: null,
      choices: [],
    },
  ];
  const us = ar ? 'الخليج للبناء' : 'Gulf Build';
  const record = (
    tail: string,
    ref: string,
    titleEn: string,
    titleAr: string,
    state: SubmittalDetail['state'],
    reviewSteps: SubmittalDetail['reviewSteps'] = [],
  ): SubmittalDetail => ({
    ...tile,
    id: id(`0f9${tail}`),
    ref,
    titleEn,
    titleAr,
    state,
    outcomeCode: state === 'approved' ? 'A' : state === 'approved_with_comments' ? 'B' : null,
    outcome: null,
    reviewSteps,
    ownerOrganisationId: state === 'returned' ? OURS : tile.ownerOrganisationId,
  });
  return [
    record(
      '01',
      'MT-SHD-ST-031',
      'Level 6 slab reinforcement',
      'تسليح بلاطة الطابق 6',
      'in_review',
      open(OURS, us, '2026-12-12', '2026-12-19'),
    ),
    record(
      '02',
      'MT-MAS-EL-007',
      'Emergency light fittings',
      'وحدات إنارة الطوارئ',
      'in_review',
      open(OURS, us, '2026-12-20', '2026-12-29'),
    ),
    record(
      '03',
      'MT-SHD-AR-021',
      'Level 5 toilet block layout',
      'مخطط دورات المياه في الطابق 5',
      'in_review',
      open(id('0000b'), consultant, '2026-12-04', '2026-12-16'),
    ),
    record(
      '04',
      'MT-MAS-AR-014',
      'Porcelain floor tile to lift lobbies',
      'بلاط بورسلين لردهات المصاعد',
      'in_review',
      open(id('0000b'), consultant, '2026-12-10', '2026-12-24'),
    ),
    record('05', 'MT-MAS-AR-009', 'Door hardware', 'إكسسوارات الأبواب', 'approved'),
    record('06', 'MT-MAS-ME-003', 'Chilled water pipe', 'أنابيب المياه المبردة', 'approved'),
    record('07', 'MT-SHD-AR-018', 'Lobby ceiling', 'سقف الردهة', 'approved'),
    record('08', 'MT-MAS-AR-011', 'Gypsum board', 'ألواح الجبس', 'approved_with_comments'),
    record('09', 'MT-SHD-ME-012', 'Pump room layout', 'مخطط غرفة المضخات', 'returned'),
    draft,
  ];
}

const figures = (certifiedBp: number, claimedBp: number, plannedBp: number) => ({
  certifiedBp,
  claimedBp,
  plannedBp,
  svPoints: certifiedBp - plannedBp,
  adherenceBp: null,
  band: null,
});

export function progress(language: 'en' | 'ar'): ProgressOverview {
  const names =
    language === 'ar'
      ? ['الأعمال التمهيدية', 'الهيكل الخرساني', 'أعمال البناء', 'الأعمال الكهروميكانيكية']
      : ['Substructure', 'Concrete frame', 'Blockwork', 'MEP services'];
  const values = [
    figures(10000, 10000, 10000),
    figures(6400, 6900, 7000),
    figures(2800, 3300, 3500),
    figures(1500, 1900, 2400),
  ];
  return {
    asOf: '2026-12-23',
    ...figures(4650, 5080, 5400),
    weightSetVersion: 1,
    baselineVersion: 1,
    packages: values.map((value, index) => ({
      wbsNodeId: id(`0e10${String(index)}`),
      code: `0${String(index + 1)}`,
      name: names[index] ?? '',
      nameAr: null,
      ...value,
    })),
  };
}
