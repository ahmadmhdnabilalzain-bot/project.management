/** Wire shapes of the plant register. Nothing here carries an amount (design P-8). */
import { z } from 'zod';
import { typedLine } from '../typed-line.js';
import {
  PLANT_ACTIONS,
  PLANT_CAPACITY_UNITS,
  PLANT_CATEGORIES,
  PLANT_CERTIFICATE_STATES,
  PLANT_CERTIFICATE_TYPES,
  PLANT_CERTIFICATION_STATES,
  PLANT_OWNERSHIP,
  PLANT_STATUSES,
} from './values.js';

export const PLANT_LIST_MAX = 500;
export const PLANT_TEXT_MAX = 120;
export const PLANT_REASON_MAX = 500;
const CAPACITY_MAX = 1_000_000;
const YEAR_MIN = 1950;
const YEAR_MAX = 2100;
const PLANT_FILES_MAX = 20;

const text = typedLine(PLANT_TEXT_MAX);

const company = z.strictObject({
  organisationId: z.uuid(),
  name: z.string(),
  nameAr: z.string().nullable(),
});
export type PlantCompany = z.infer<typeof company>;

const location = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
});
export type PlantLocation = z.infer<typeof location>;

export const plantAssetSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  ownership: z.enum(PLANT_OWNERSHIP),
  category: z.enum(PLANT_CATEGORIES),
  makeModel: z.string(),
  serialNo: z.string().nullable(),
  plateNo: z.string().nullable(),
  yearOfManufacture: z.int().nullable(),
  capacityValue: z.number().nullable(),
  capacityUnit: z.enum(PLANT_CAPACITY_UNITS).nullable(),
  owner: company,
  supplier: company.nullable(),
  user: company,
  location: location.nullable(),
  onSiteFrom: z.iso.date().nullable(),
  /** What the site plans. Never a contract date (design P-4). */
  expectedReleaseOn: z.iso.date().nullable(),
  demobilisedOn: z.iso.date().nullable(),
  status: z.enum(PLANT_STATUSES),
  certification: z.enum(PLANT_CERTIFICATION_STATES),
  /** The last day of the certificate that covers the machine, when one does or did. */
  certificateValidTo: z.iso.date().nullable(),
  rowVersion: z.int().min(1),
  actions: z.array(z.enum(PLANT_ACTIONS)),
});
export type PlantAsset = z.infer<typeof plantAssetSchema>;

export const plantCertificateSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  certificateType: z.enum(PLANT_CERTIFICATE_TYPES),
  issuingBody: z.string(),
  accreditationRef: z.string().nullable(),
  certificateNo: z.string(),
  serialNoOnCertificate: z.string(),
  validFrom: z.iso.date(),
  validTo: z.iso.date(),
  state: z.enum(PLANT_CERTIFICATE_STATES),
  rejectionReason: z.string().nullable(),
  rowVersion: z.int().min(1),
  /** Whether the caller may verify or reject it now: never their own upload. */
  mayDecide: z.boolean(),
  /** Whether the caller may still attach its file. */
  mayAttach: z.boolean(),
});
export type PlantCertificate = z.infer<typeof plantCertificateSchema>;

export const plantMoveSchema = z.strictObject({
  movedAt: z.iso.datetime(),
  from: location.nullable(),
  to: location,
});
export type PlantMove = z.infer<typeof plantMoveSchema>;

export const plantAssetDetailSchema = plantAssetSchema.extend({
  certificates: z.array(plantCertificateSchema),
  moves: z.array(plantMoveSchema),
});
export type PlantAssetDetail = z.infer<typeof plantAssetDetailSchema>;

/** A certificate that counts or waits, with the machine it is of. Soonest to run out first. */
export const plantBoardEntrySchema = z.strictObject({
  assetId: z.uuid(),
  assetRef: z.string(),
  category: z.enum(PLANT_CATEGORIES),
  makeModel: z.string(),
  certificate: plantCertificateSchema,
  /** Days from today to its last day; negative once it has run out. */
  daysLeft: z.int(),
});
export type PlantBoardEntry = z.infer<typeof plantBoardEntrySchema>;

export const plantCertificateBoardSchema = z.strictObject({
  items: z.array(plantBoardEntrySchema),
  truncated: z.boolean(),
});
export type PlantCertificateBoard = z.infer<typeof plantCertificateBoardSchema>;

export const plantAssetListSchema = z.strictObject({
  items: z.array(plantAssetSchema),
  truncated: z.boolean(),
  mayCreate: z.boolean(),
  choices: z.strictObject({
    /** Companies the caller may name as the user of a machine. */
    users: z.array(company),
    owners: z.array(company),
    locations: z.array(location),
  }),
});
export type PlantAssetList = z.infer<typeof plantAssetListSchema>;

const assetFields = {
  makeModel: text,
  serialNo: text.nullable().optional(),
  plateNo: text.nullable().optional(),
  yearOfManufacture: z.int().min(YEAR_MIN).max(YEAR_MAX).nullable().optional(),
  capacityValue: z.number().positive().max(CAPACITY_MAX).multipleOf(0.001).nullable().optional(),
  capacityUnit: z.enum(PLANT_CAPACITY_UNITS).nullable().optional(),
  expectedReleaseOn: z.iso.date().nullable().optional(),
};

const capacityPaired = (value: { capacityValue?: unknown; capacityUnit?: unknown }) =>
  (value.capacityValue == null) === (value.capacityUnit == null);
const capacityIssue = { error: 'a capacity has a value and a unit', path: ['capacityUnit'] };

export const createPlantAssetSchema = z
  .strictObject({
    ...assetFields,
    ownership: z.enum(PLANT_OWNERSHIP),
    category: z.enum(PLANT_CATEGORIES),
    ownerOrgId: z.uuid(),
    userOrgId: z.uuid(),
  })
  .refine(capacityPaired, capacityIssue);
export type CreatePlantAsset = z.infer<typeof createPlantAssetSchema>;

/** What a machine is, not where it stands: location changes are moves. */
export const updatePlantAssetSchema = z
  .strictObject({
    ...assetFields,
    makeModel: text.optional(),
    userOrgId: z.uuid().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: 'nothing to change' })
  .refine(
    (value) => (value.capacityValue === undefined) === (value.capacityUnit === undefined),
    capacityIssue,
  )
  .refine(capacityPaired, capacityIssue);
export type UpdatePlantAsset = z.infer<typeof updatePlantAssetSchema>;

export const movePlantAssetSchema = z.strictObject({ locationId: z.uuid() });
export type MovePlantAsset = z.infer<typeof movePlantAssetSchema>;

export const createPlantCertificateSchema = z
  .strictObject({
    certificateType: z.enum(PLANT_CERTIFICATE_TYPES),
    issuingBody: text,
    accreditationRef: text.nullable().optional(),
    certificateNo: text,
    serialNoOnCertificate: text,
    validFrom: z.iso.date(),
    validTo: z.iso.date(),
  })
  .refine((value) => value.validTo > value.validFrom, {
    error: 'the last day must be after the first',
    path: ['validTo'],
  });
export type CreatePlantCertificate = z.infer<typeof createPlantCertificateSchema>;

/** The files the confirmer looked at: the certificate must hold exactly these when confirmed. */
export const verifyPlantCertificateSchema = z.strictObject({
  attachmentIds: z.array(z.uuid()).min(1).max(PLANT_FILES_MAX),
});
export type VerifyPlantCertificate = z.infer<typeof verifyPlantCertificateSchema>;

export const rejectPlantCertificateSchema = z.strictObject({
  reason: typedLine(PLANT_REASON_MAX),
});
export type RejectPlantCertificate = z.infer<typeof rejectPlantCertificateSchema>;
