/** The records, the viewer's words and the names of companies and people, for every page. */
import materialsFile from './data/materials.yaml';
import deliveriesFile from './data/deliveries.yaml';
import documents from 'demo-seed:03-documents-submittals-rfis.yaml';
import parties from 'demo-seed:02-parties.yaml';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate, uaeToday, useSeed } from '../seed';
import { onWorkingDays } from '../working-days';
import { useViewer } from '../viewer';
import {
  deliveriesFileSchema,
  type Material,
  materialsFileSchema,
  submittalsFileSchema,
} from './model';
import { statusOf, workingDay } from './rules';

/** Samples and the stages of long-lead orders are dated by offices: nothing falls on a closed day. */
const sampleDays = onWorkingDays(materialsFile, uaeToday(), 'office');
const written = z.looseObject({ long_lead: z.unknown() }).parse(deliveriesFile);
const supplyDays = {
  ...written,
  long_lead: onWorkingDays(written.long_lead, uaeToday(), 'office'),
};

const named = z.array(z.object({ id: z.string(), name: z.string() }));
const names = new Map(
  Object.values(z.object({ companies: named, personas: named }).parse(parties))
    .flat()
    .map(({ id, name }) => [id, name]),
);

const parseMaterials = (value: unknown) => materialsFileSchema.parse(value);
const parseDeliveries = (value: unknown) => deliveriesFileSchema.parse(value);
const parseSubmittals = (value: unknown) =>
  new Map(submittalsFileSchema.parse(value).submittals.map((s) => [s.id, s]));

export function useWords() {
  const { t, i18n } = useTranslation('showcase-materials');
  const format = useFormatters();
  const isArabic = i18n.resolvedLanguage === 'ar';
  /** The text in the reader's language. */
  const pick = (en: string, ar: string) => (isArabic ? ar : en);
  return {
    t,
    format,
    pick,
    nameOf: (id: string) => names.get(id) ?? id,
    nameIn: (record: { readonly name: string; readonly name_ar: string }) =>
      pick(record.name, record.name_ar),
    date: (day: string) => format.date(asDate(day)),
    unit: (unit: string) => t(`unit.${unit}` as 'unit.m2', { defaultValue: unit }),
    place: (name: string) => t(`place.${name}` as 'place.Container C2', { defaultValue: name }),
  };
}

export function useMaterials() {
  const file = useSeed(sampleDays, parseMaterials);
  const submittals = useSeed(documents, parseSubmittals);
  const materials = useMemo(
    () =>
      file.materials.map((material): Material => {
        const record = material.submittal === null ? undefined : submittals.get(material.submittal);
        if (material.submittal !== null && record === undefined) {
          throw new Error(`Material ${material.id} names no submittal of file 03.`);
        }
        return { ...material, record, status: statusOf(record) };
      }),
    [file, submittals],
  );
  const supplies = useSeed(supplyDays, parseDeliveries);
  const deliveries = useMemo(
    () =>
      supplies.deliveries.map((d) => ({
        ...d,
        due_date: workingDay(d.due_date, d.due_day < 0),
      })),
    [supplies],
  );
  return {
    checks: file.checks,
    materials,
    ...supplies,
    deliveries,
    viewer: useViewer(),
    ...useWords(),
  };
}

export type Records = ReturnType<typeof useMaterials>;
