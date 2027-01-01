/** The values of the report form, and what of them the server is sent. */
import type { EditNcrRequest, NcrChoices, NcrDetail, NcrSeverity } from '@pm/contracts';

export interface NcrValues {
  readonly severity: string;
  readonly category: string;
  readonly description: string;
  readonly disciplineCode: string;
  readonly locationNodeId: string;
  readonly wbsNodeId: string;
  readonly responsibleOrgId: string;
  readonly respondingOrgId: string;
  readonly causesDelay: string;
  readonly delayDays: string;
  readonly affectedWbsNodeId: string;
  readonly affectedLocationNodeId: string;
}

export const EMPTY_NCR: NcrValues = {
  severity: 'minor',
  category: '',
  description: '',
  disciplineCode: '',
  locationNodeId: '',
  wbsNodeId: '',
  responsibleOrgId: '',
  respondingOrgId: '',
  causesDelay: 'no',
  delayDays: '',
  affectedWbsNodeId: '',
  affectedLocationNodeId: '',
};

export const valuesOf = (ncr: NcrDetail): NcrValues => ({
  severity: ncr.severity,
  category: ncr.category,
  description: ncr.description,
  disciplineCode: ncr.disciplineCode,
  locationNodeId: ncr.locationNodeId,
  wbsNodeId: ncr.wbsNodeId ?? '',
  responsibleOrgId: ncr.responsibleOrgId,
  respondingOrgId: ncr.respondingOrgId ?? '',
  causesDelay: ncr.causesDelay ? 'yes' : 'no',
  delayDays: ncr.delayDaysEstimate === null ? '' : String(ncr.delayDaysEstimate),
  affectedWbsNodeId: ncr.affectedWbsNodeId ?? '',
  affectedLocationNodeId: ncr.affectedLocationNodeId ?? '',
});

/** A company without a sign-in is answered for by a main contractor; with several, one is named. */
export const asksResponder = (choices: NcrChoices, responsibleOrgId: string): boolean =>
  choices.companies.find((one) => one.id === responsibleOrgId)?.signsIn === false &&
  choices.mainContractors.length > 1;

/** The fields still to be filled in. */
export function missingOf(values: NcrValues): readonly (keyof NcrValues)[] {
  const needed: (keyof NcrValues)[] = [
    'category',
    'description',
    'disciplineCode',
    'locationNodeId',
    'responsibleOrgId',
  ];
  if (values.causesDelay === 'yes') needed.push('affectedWbsNodeId', 'affectedLocationNodeId');
  return needed.filter((field) => values[field].trim() === '');
}

export function requestOf(values: NcrValues, choices: NcrChoices, lang: 'en' | 'ar') {
  const isDelay = values.causesDelay === 'yes';
  const days = Number.parseInt(values.delayDays, 10);
  return {
    severity: values.severity as NcrSeverity,
    category: values.category.trim(),
    description: values.description.trim(),
    disciplineCode: values.disciplineCode,
    locationNodeId: values.locationNodeId,
    responsibleOrgId: values.responsibleOrgId,
    lang,
    causesDelay: isDelay,
    ...(values.wbsNodeId ? { wbsNodeId: values.wbsNodeId } : {}),
    ...(asksResponder(choices, values.responsibleOrgId) && values.respondingOrgId
      ? { respondingOrgId: values.respondingOrgId }
      : {}),
    ...(isDelay
      ? {
          affectedWbsNodeId: values.affectedWbsNodeId,
          affectedLocationNodeId: values.affectedLocationNodeId,
          ...(Number.isNaN(days) ? {} : { delayDaysEstimate: days }),
        }
      : {}),
  } satisfies EditNcrRequest;
}
