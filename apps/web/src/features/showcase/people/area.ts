/**
 * People in the showcase (`docs/design/demo-showcase.md`). The developer and the consultant read
 * counts, their own staff and the chart; the registers that name workers are pages of the company
 * that holds them.
 */
import { createElement } from 'react';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { defineArea, type AreaPage, type PageProps } from '../define-area';
import type { Party } from '../party';
import { PeopleIcon } from './people-icon';
import type { ComponentType } from 'react';

const holdsWorkers = (party: Party) => party.side === 'contractor';

/** Each page brings the area's words with it, so they travel in the page's chunk. */
function page(
  slug: string,
  icon: NonNullable<AreaPage['icon']>,
  title: AreaPage['title'],
  load: () => Promise<ComponentType<PageProps>>,
  isFor?: AreaPage['isFor'],
): AreaPage {
  return {
    slug,
    icon,
    title,
    ...(isFor ? { isFor } : {}),
    load: async () => {
      const [Page, { peopleStrings }] = await Promise.all([load(), import('./locales')]);
      const Named = withNamespace('showcase-people', peopleStrings, Page);
      return (props: PageProps) => createElement(Named, props);
    },
  };
}

export const area = defineArea({
  id: 'people',
  order: 20,
  moduleId: 'roster',
  icon: PeopleIcon,
  title: { en: 'People', ar: 'الأفراد' },
  pages: [
    page('workforce', 'hardhat', { en: 'Workforce', ar: 'القوى العاملة' }, () =>
      import('./workforce-page').then((m) => m.WorkforcePage),
    ),
    page('companies', 'building', { en: 'Company papers', ar: 'وثائق الشركات' }, () =>
      import('./companies-page').then((m) => m.CompaniesPage),
    ),
    page('team', 'team', { en: 'Our staff', ar: 'موظفونا' }, () =>
      import('./team-page').then((m) => m.TeamPage),
    ),
    page('organisation', 'orgchart', { en: 'Organisation chart', ar: 'الهيكل التنظيمي' }, () =>
      import('./organisation-page').then((m) => m.OrganisationPage),
    ),
    page(
      'workers',
      'idcard',
      { en: 'Workers', ar: 'العمال' },
      () => import('./workers-page').then((m) => m.WorkersPage),
      holdsWorkers,
    ),
    page(
      'attendance',
      'fingerprint',
      { en: 'Attendance today', ar: 'حضور اليوم' },
      () => import('./attendance-page').then((m) => m.AttendancePage),
      holdsWorkers,
    ),
    page(
      'expiry',
      'expiry',
      { en: 'Expiry and renewals', ar: 'الانتهاء والتجديد' },
      () => import('./expiry-page').then((m) => m.ExpiryPage),
      holdsWorkers,
    ),
  ],
});
