import type { EmergencyEntryView, EmergencyExternalView } from '@pm/contracts';

/** Words somebody wrote in two languages: the reader's, else the other one, never a blank. */
export function written(isArabic: boolean, en: string | null, ar: string | null) {
  const own = isArabic ? ar : en;
  if (own !== null) return { text: own, lang: isArabic ? 'ar' : 'en' };
  return { text: (isArabic ? en : ar) ?? '', lang: isArabic ? 'en' : 'ar' };
}

/** What a line is called: its label, and for an outside service the service it calls. */
export function lineName(
  entry: EmergencyEntryView,
  externals: readonly EmergencyExternalView[],
  isArabic: boolean,
): string | null {
  const service = externals.find((one) => one.id === entry.externalId);
  return service ? written(isArabic, service.labelEn, service.labelAr).text : entry.name;
}
