/**
 * Words that scale the number before a currency token and so belong to the number:
 * `AED 50k`, `50 million dirhams`, `٥ آلاف درهم`. Normalised, so `آ` is already `ا`.
 * A bare magnitude does not match anything: the guard needs a currency token as well.
 */
export interface MagnitudeRow {
  readonly id: string;
  readonly script: 'latin' | 'arabic';
  readonly word: string;
  readonly example: string;
}

export const MAGNITUDES: readonly MagnitudeRow[] = [
  { id: 'MG-M01', script: 'latin', word: 'k', example: '50k AED' },
  { id: 'MG-M02', script: 'latin', word: 'm', example: '3m AED' },
  { id: 'MG-M03', script: 'latin', word: 'mn', example: '3 mn AED' },
  { id: 'MG-M04', script: 'latin', word: 'bn', example: '3 bn AED' },
  { id: 'MG-M05', script: 'latin', word: 'hundred', example: '5 hundred AED' },
  { id: 'MG-M06', script: 'latin', word: 'thousand', example: '5 thousand dirhams' },
  { id: 'MG-M07', script: 'latin', word: 'million', example: '3 million dirhams' },
  { id: 'MG-M08', script: 'latin', word: 'billion', example: '3 billion dirhams' },
  { id: 'MG-M09', script: 'latin', word: 'lakh', example: '5 lakh INR' },
  { id: 'MG-M10', script: 'latin', word: 'lac', example: '5 lac INR' },
  { id: 'MG-M11', script: 'latin', word: 'crore', example: '5 crore INR' },
  { id: 'MG-M12', script: 'arabic', word: 'الف', example: '٥ ألف درهم' },
  { id: 'MG-M13', script: 'arabic', word: 'الاف', example: '٥ آلاف درهم' },
  { id: 'MG-M14', script: 'arabic', word: 'مليون', example: '٣ مليون درهم' },
  { id: 'MG-M15', script: 'arabic', word: 'ملايين', example: '٣ ملايين درهم' },
  { id: 'MG-M16', script: 'arabic', word: 'مليار', example: '٣ مليار درهم' },
  { id: 'MG-M17', script: 'arabic', word: 'مليارات', example: '٣ مليارات درهم' },
];
