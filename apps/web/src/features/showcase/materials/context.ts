/** What the screens of the area are given: the records, who is looking, and names for ids. */
import { createContext, useContext } from 'react';
import type {} from './locale-types';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../../i18n/use-formatters';
import type { Delivery, LongLead, Material, MaterialCheck, StockLine } from './model';
import type { Viewer } from './rules';

export interface MaterialsData {
  readonly materials: readonly Material[];
  readonly checks: readonly MaterialCheck[];
  readonly deliveries: readonly Delivery[];
  readonly stock: readonly StockLine[];
  readonly longLead: readonly LongLead[];
}

export interface AreaContext {
  readonly data: MaterialsData;
  readonly viewer: Viewer;
  /** A company or person of the seed by its id, in the language shown. */
  readonly nameOf: (id: string) => string;
  readonly today: Date;
}

export const MaterialsContext = createContext<AreaContext | undefined>(undefined);

const DAY_MS = 86_400_000;

export function useArea() {
  const area = useContext(MaterialsContext);
  if (area === undefined) throw new Error('A materials screen is used outside its area.');
  const { t, i18n } = useTranslation('showcase-materials');
  const format = useFormatters();
  const dateOf = (day: number) => format.date(new Date(area.today.getTime() + day * DAY_MS));
  return {
    ...area,
    t,
    format,
    dateOf,
    /** `{date:N}` in a seed text becomes that date. */
    text: (value: string) =>
      value.replaceAll(/\{date:(-?\d+)\}/g, (_match, day: string) => dateOf(Number(day))),
    nameIn: (record: { name: string; name_ar: string }) =>
      i18n.resolvedLanguage === 'ar' ? record.name_ar : record.name,
  };
}
