import {
  materialSampleFieldsSchema,
  MONEY_IN_TEXT_MESSAGE,
  type MaterialSample,
  type MaterialSampleFields,
} from '@pm/contracts';

/** The categories the form offers. A code from elsewhere stays selected. */
export const CATEGORY_CODES = [
  'tiles',
  'stone',
  'paint',
  'timber',
  'metalwork',
  'glass',
  'sanitaryware',
  'lighting',
  'doors_hardware',
  'ceiling',
  'waterproofing',
  'other',
] as const;

export const TEXT_FIELDS = [
  'materialNameEn',
  'materialNameAr',
  'manufacturer',
  'model',
  'colourFinish',
  'supplierName',
  'countryOfOrigin',
  'boqItemRef',
] as const;
export type SampleTextField = (typeof TEXT_FIELDS)[number];

export type SampleValues = Readonly<Record<SampleTextField, string>> & {
  readonly categoryCode: string;
  readonly systemCode: string;
  readonly sampleKind: string;
  readonly responsibleOrganisationId: string;
  readonly testCertificateExpected: boolean;
  readonly photosPriceFreeConfirmed: boolean;
  readonly appliesProjectWide: boolean;
  readonly usageLocationNodeIds: readonly string[];
  /** Kept as the record has it: this form does not offer it. */
  readonly relatedMasSubmittalId: string | null;
  readonly replacesSubmittalId: string | null;
};

export function valuesOf(saved: MaterialSample['sample'] | undefined): SampleValues {
  return {
    categoryCode: saved?.categoryCode ?? '',
    systemCode: saved?.systemCode ?? '',
    sampleKind: saved?.sampleKind ?? 'physical_sample',
    responsibleOrganisationId: saved?.responsibleOrganisationId ?? '',
    materialNameEn: saved?.materialNameEn ?? '',
    materialNameAr: saved?.materialNameAr ?? '',
    manufacturer: saved?.manufacturer ?? '',
    model: saved?.model ?? '',
    colourFinish: saved?.colourFinish ?? '',
    supplierName: saved?.supplierName ?? '',
    countryOfOrigin: saved?.countryOfOrigin ?? '',
    boqItemRef: saved?.boqItemRef ?? '',
    testCertificateExpected: saved?.testCertificateExpected ?? false,
    photosPriceFreeConfirmed: saved?.photosPriceFreeConfirmed ?? false,
    appliesProjectWide: saved?.appliesProjectWide ?? false,
    usageLocationNodeIds: saved?.usageLocationNodeIds ?? [],
    relatedMasSubmittalId: saved?.relatedMasSubmittalId ?? null,
    replacesSubmittalId: saved?.replacesSubmittalId ?? null,
  };
}

export type SampleErrorField =
  SampleTextField | 'categoryCode' | 'systemCode' | 'responsibleOrganisationId';
export type SampleError = 'required' | 'money' | 'invalid';
export type SampleErrors = Partial<Record<SampleErrorField, SampleError>>;

/** Which of the form's words fits one refusal of the contract. */
export function errorOf(issue: { readonly message: string }, typed: string): SampleError {
  if (issue.message === MONEY_IN_TEXT_MESSAGE) return 'money';
  return typed.trim() === '' ? 'required' : 'invalid';
}

const OPTIONAL: ReadonlySet<string> = new Set([
  'materialNameAr',
  'colourFinish',
  'supplierName',
  'countryOfOrigin',
  'boqItemRef',
]);

/** The contract's own rules, so that the form and the server cannot disagree. */
export function checkSample(
  values: SampleValues,
): { readonly body: MaterialSampleFields } | { readonly errors: SampleErrors } {
  const filled = Object.fromEntries(
    TEXT_FIELDS.flatMap((field) => {
      const value = values[field].trim();
      return value === '' ? [] : [[field, value]];
    }),
  );
  const result = materialSampleFieldsSchema.safeParse({
    ...filled,
    categoryCode: values.categoryCode,
    systemCode: values.systemCode,
    sampleKind: values.sampleKind,
    responsibleOrganisationId: values.responsibleOrganisationId,
    testCertificateExpected: values.testCertificateExpected,
    photosPriceFreeConfirmed: values.photosPriceFreeConfirmed,
    appliesProjectWide: values.appliesProjectWide,
    // Places are not kept beside "the whole project".
    usageLocationNodeIds: values.appliesProjectWide ? [] : values.usageLocationNodeIds,
    relatedMasSubmittalId: values.relatedMasSubmittalId,
    replacesSubmittalId: values.replacesSubmittalId,
  });
  if (result.success) return { body: result.data };
  const errors: SampleErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as SampleErrorField;
    const error = errorOf(issue, values[field]);
    // An optional field is never asked for: left empty it is simply not sent.
    errors[field] ??= error === 'required' && OPTIONAL.has(field) ? 'invalid' : error;
  }
  return { errors };
}
