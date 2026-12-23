import type { OrgChartCompany, OrgChartSeat } from '@pm/contracts';

/** A name as somebody wrote it: the Arabic one on the Arabic page where there is one. */
export function companyName(company: OrgChartCompany, isArabic: boolean) {
  return isArabic && company.nameAr
    ? { text: company.nameAr, lang: 'ar' }
    : { text: company.nameEn, lang: 'en' };
}

/** The words of a seat: its own title where it has one, else the role, with the label. */
export function seatName(seat: OrgChartSeat, isArabic: boolean): string {
  const own = isArabic ? seat.titleAr : seat.titleEn;
  const title = own ?? (isArabic ? seat.roleNameAr : seat.roleNameEn);
  return seat.slotLabel ? `${title} · ${seat.slotLabel}` : title;
}

export const partyLabelKey = (partyType: string) => `partyType.${partyType}` as const;
