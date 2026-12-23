/** The records, the viewer's words and the names of companies and people, for every page. */
import materialsFile from './data/materials.yaml';
import deliveriesFile from './data/deliveries.yaml';
import parties from 'demo-seed:02-parties.yaml';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate, useSeed } from '../seed';
import { useViewer } from '../viewer';
import { deliveriesFileSchema, materialsFileSchema } from './model';

const named = z.array(z.object({ id: z.string(), name: z.string() }));
const names = new Map(
  Object.values(z.object({ companies: named, personas: named }).parse(parties))
    .flat()
    .map(({ id, name }) => [id, name]),
);

const parseMaterials = (value: unknown) => materialsFileSchema.parse(value);
const parseDeliveries = (value: unknown) => deliveriesFileSchema.parse(value);

export function useWords() {
  const { t, i18n } = useTranslation('showcase-materials');
  const format = useFormatters();
  return {
    t,
    format,
    nameOf: (id: string) => names.get(id) ?? id,
    nameIn: (record: { readonly name: string; readonly name_ar: string }) =>
      i18n.resolvedLanguage === 'ar' ? record.name_ar : record.name,
    date: (day: string) => format.date(asDate(day)),
  };
}

export function useMaterials() {
  return {
    ...useSeed(materialsFile, parseMaterials),
    ...useSeed(deliveriesFile, parseDeliveries),
    viewer: useViewer(),
    ...useWords(),
  };
}

export type Records = ReturnType<typeof useMaterials>;
