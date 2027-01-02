import {
  createPlantAssetSchema,
  PLANT_EXAMINATIONS,
  updatePlantAssetSchema,
  type CreatePlantAsset,
  type PlantAsset,
  type PlantCapacityUnit,
  type PlantCategory,
  type PlantOwnership,
  type UpdatePlantAsset,
} from '@pm/contracts';

/** The form of a machine as typed. Numbers stay text until it is sent. */
export interface AssetDraft {
  category: PlantCategory | '';
  ownership: PlantOwnership;
  makeModel: string;
  serialNo: string;
  plateNo: string;
  year: string;
  capacity: string;
  unit: PlantCapacityUnit | '';
  userOrgId: string;
  ownerOrgId: string;
  expectedReleaseOn: string;
}

export function draftOf(asset: PlantAsset | undefined, company: string): AssetDraft {
  return {
    category: asset?.category ?? '',
    ownership: asset?.ownership ?? 'owned',
    makeModel: asset?.makeModel ?? '',
    serialNo: asset?.serialNo ?? '',
    plateNo: asset?.plateNo ?? '',
    year: asset?.yearOfManufacture?.toString() ?? '',
    capacity: asset?.capacityValue?.toString() ?? '',
    unit: asset?.capacityUnit ?? '',
    userOrgId: asset?.user.organisationId ?? company,
    ownerOrgId: asset?.owner.organisationId ?? company,
    expectedReleaseOn: asset?.expectedReleaseOn ?? '',
  };
}

export const needsSerial = (category: PlantCategory | ''): boolean =>
  category !== '' && PLANT_EXAMINATIONS[category] !== undefined;

export type AssetField = keyof AssetDraft;

const textOrNull = (value: string): string | null => value.trim() || null;
const numberOrNull = (value: string): number | null => (value.trim() === '' ? null : Number(value));

const FIELD_OF: Readonly<Record<string, AssetField>> = {
  yearOfManufacture: 'year',
  capacityValue: 'capacity',
  capacityUnit: 'unit',
};

function common(draft: AssetDraft) {
  return {
    makeModel: draft.makeModel,
    serialNo: textOrNull(draft.serialNo),
    plateNo: textOrNull(draft.plateNo),
    yearOfManufacture: numberOrNull(draft.year),
    capacityValue: numberOrNull(draft.capacity),
    capacityUnit: draft.capacity.trim() === '' ? null : draft.unit || null,
    userOrgId: draft.userOrgId,
    expectedReleaseOn: draft.expectedReleaseOn || null,
  };
}

export type Read<T> =
  | { readonly body: T; readonly invalid?: undefined }
  | { readonly body?: undefined; readonly invalid: ReadonlySet<AssetField> };

/** The request, or the fields the server would refuse, judged by the server's own schema. */
export function readDraft(draft: AssetDraft, isNew: true): Read<CreatePlantAsset>;
export function readDraft(draft: AssetDraft, isNew: false): Read<UpdatePlantAsset>;
export function readDraft(
  draft: AssetDraft,
  isNew: boolean,
): Read<CreatePlantAsset | UpdatePlantAsset> {
  const value = isNew
    ? {
        ...common(draft),
        ownership: draft.ownership,
        category: draft.category,
        ownerOrgId: draft.ownerOrgId,
      }
    : common(draft);
  const parsed = (isNew ? createPlantAssetSchema : updatePlantAssetSchema).safeParse(value);
  const invalid = new Set<AssetField>(
    parsed.success
      ? []
      : parsed.error.issues.map((issue) => {
          const path = String(issue.path[0] ?? '');
          return FIELD_OF[path] ?? (path as AssetField);
        }),
  );
  if (needsSerial(draft.category) && draft.serialNo.trim() === '') invalid.add('serialNo');
  return parsed.success && invalid.size === 0 ? { body: parsed.data } : { invalid };
}
