import type { DocumentLocale } from './types.js';

/**
 * The roles that answer a review, as a document names them: the words of the screens, so that a
 * stamp and the card of a person say the same. In the order one is chosen when a seat holds two.
 */
export const REVIEWER_ROLE_NAMES = {
  resident_engineer: { en: 'Resident engineer', ar: 'المهندس المقيم' },
  lead_consultant_design_manager: {
    en: 'Lead consultant design manager',
    ar: 'مدير التصميم لدى الاستشاري الرئيسي',
  },
  consultant_hse_adviser: {
    en: 'Consultant HSE adviser',
    ar: 'مستشار الصحة والسلامة والبيئة لدى الاستشاري',
  },
  developer_representative: { en: 'Developer representative', ar: 'ممثل المطوّر' },
  project_director: { en: 'Project director', ar: 'مدير المشروع العام' },
  other: { en: 'Reviewer', ar: 'مُراجِع' },
} as const satisfies Record<string, Record<DocumentLocale, string>>;

/** The name of the first of these roles that answers reviews; any other holder is a reviewer. */
export function reviewerRoleName(roleKeys: readonly string[], locale: DocumentLocale): string {
  const named = Object.entries(REVIEWER_ROLE_NAMES).find(([key]) => roleKeys.includes(key));
  return (named?.[1] ?? REVIEWER_ROLE_NAMES.other)[locale];
}
