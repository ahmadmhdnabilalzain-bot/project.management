import { NAV_ORDER, type NavEntry, type NavGroup } from '../../shell/nav-registry';
import { CasesIcon, CompanyPapersIcon, ExpiryIcon, StaffPapersIcon } from './icons';
import { CASES_PATH, EXPIRY_PATH, PAPERS_PATH, PEOPLE_PATH } from './paths';

const GROUP: NavGroup = {
  id: 'company-papers',
  order: NAV_ORDER.module + 500,
  label: { en: 'Company and staff', ar: 'الشركة والعاملون' },
};

const entry = (
  id: string,
  to: string,
  label: Readonly<Record<'en' | 'ar', string>>,
  icon: NavEntry['icon'],
  companyPermission: string,
): NavEntry => ({
  id,
  moduleId: 'staff-documents',
  group: GROUP,
  label,
  icon,
  to,
  scope: 'app',
  companyPermission,
  order: GROUP.order,
});

export const navEntry: readonly NavEntry[] = [
  entry(
    'company-people',
    PEOPLE_PATH,
    { en: 'Staff papers', ar: 'وثائق العاملين' },
    StaffPapersIcon,
    'person_document:view',
  ),
  entry(
    'company-papers',
    PAPERS_PATH,
    { en: 'Company papers', ar: 'وثائق الشركات' },
    CompanyPapersIcon,
    'company_document:view',
  ),
  entry(
    'company-pro-cases',
    CASES_PATH,
    { en: 'PRO cases', ar: 'معاملات المندوب' },
    CasesIcon,
    'pro_case:view',
  ),
  entry(
    'company-expiry',
    EXPIRY_PATH,
    { en: 'Expiry and renewals', ar: 'الانتهاء والتجديد' },
    ExpiryIcon,
    'expiry_watch:view',
  ),
];
