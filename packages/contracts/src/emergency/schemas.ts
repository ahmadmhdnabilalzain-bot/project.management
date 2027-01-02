import { z } from 'zod';
import { typedLine } from '../typed-line.js';
import {
  EMERGENCY_ENTRY_KINDS,
  EMERGENCY_ENTRY_STATUSES,
  EMERGENCY_KINDS,
  EMERGENCY_LINES_PER_LIST,
  EMERGENCY_PHONE_BASES,
  EMERGENCY_PHONE_PATTERN,
  EMERGENCY_PUBLIC_CODES,
  EMERGENCY_SERVICE_KINDS,
  EMERGENCY_VERIFICATIONS,
} from './values.js';

const LABEL_MAX = 80;
const ADDRESS_MAX = 200;
const GATE_NOTE_MAX = 200;
const INSTRUCTION_MAX = 160;

const optional = (max: number) => typedLine(max).nullable();
const phone = z.string().regex(EMERGENCY_PHONE_PATTERN, 'Digits only, with an optional +.');
const oneLabel = { error: 'A label in English or Arabic is required.', path: ['labelEn'] };
const hasLabel = (value: { labelEn: string | null; labelAr: string | null }): boolean =>
  value.labelEn !== null || value.labelAr !== null;

const lineWords = {
  labelEn: optional(LABEL_MAX),
  labelAr: optional(LABEL_MAX),
  instructionEn: optional(INSTRUCTION_MAX),
  instructionAr: optional(INSTRUCTION_MAX),
  showNameOnKiosk: z.boolean(),
};
const ownPhone = { phone, phoneBasis: z.enum(EMERGENCY_PHONE_BASES) };

/** The fields a line has follow from what it calls; no other field is taken. */
export const emergencyTargetSchema = z.discriminatedUnion('entryKind', [
  z.strictObject({ entryKind: z.literal('position'), positionId: z.uuid(), ...ownPhone }),
  z.strictObject({
    entryKind: z.literal('named_contact'),
    participantId: z.uuid(),
    contactName: typedLine(LABEL_MAX),
    ...ownPhone,
  }),
  z.strictObject({ entryKind: z.literal('external'), externalId: z.uuid() }),
]);

export const emergencyEntryBodySchema = z
  .strictObject({ ...lineWords, target: emergencyTargetSchema })
  .refine(hasLabel, oneLabel);

export const createEmergencyEntrySchema = z
  .strictObject({
    ...lineWords,
    target: emergencyTargetSchema,
    emergencyKind: z.enum(EMERGENCY_KINDS),
  })
  .refine(hasLabel, oneLabel);

export const reorderEmergencyEntriesSchema = z.strictObject({
  emergencyKind: z.enum(EMERGENCY_KINDS),
  entryIds: z.array(z.uuid()).max(EMERGENCY_LINES_PER_LIST),
});

export const retireEmergencySchema = z.strictObject({ reason: typedLine(INSTRUCTION_MAX) });

export const emergencyExternalBodySchema = z
  .strictObject({
    serviceKind: z.enum(EMERGENCY_SERVICE_KINDS),
    labelEn: optional(LABEL_MAX),
    labelAr: optional(LABEL_MAX),
    publicNumberCode: z.enum(EMERGENCY_PUBLIC_CODES).nullable(),
    phone: phone.nullable(),
    addressEn: optional(ADDRESS_MAX),
    addressAr: optional(ADDRESS_MAX),
    sourceUrl: z
      .url({ protocol: /^https?$/ })
      .max(500)
      .nullable(),
    sourceCheckedOn: z.iso.date().nullable(),
    verification: z.enum(EMERGENCY_VERIFICATIONS),
  })
  .refine(hasLabel, oneLabel)
  .refine((value) => (value.publicNumberCode === null) !== (value.phone === null), {
    error: 'Give a phone number, or point at a public number.',
    path: ['phone'],
  })
  .refine(
    (value) =>
      value.verification !== 'verified' ||
      (value.sourceUrl !== null && value.sourceCheckedOn !== null),
    { error: 'A verified number needs its source and the day it was read.', path: ['sourceUrl'] },
  );

export const updateEmergencyPlanSchema = z.strictObject({
  siteAddressEn: optional(ADDRESS_MAX),
  siteAddressAr: optional(ADDRESS_MAX),
  siteGateNote: optional(GATE_NOTE_MAX),
});

const text = z.string().nullable();
const verification = z.enum(EMERGENCY_VERIFICATIONS);

export const emergencyEntrySchema = z.object({
  id: z.uuid(),
  emergencyKind: z.enum(EMERGENCY_KINDS),
  entryKind: z.enum(EMERGENCY_ENTRY_KINDS),
  status: z.enum(EMERGENCY_ENTRY_STATUSES),
  labelEn: text,
  labelAr: text,
  instructionEn: text,
  instructionAr: text,
  showNameOnKiosk: z.boolean(),
  positionId: z.uuid().nullable(),
  participantId: z.uuid().nullable(),
  externalId: z.uuid().nullable(),
  /** The person to ask for: the seat's holder as the chart has it now, or the named contact. */
  name: text,
  phone: text,
  phoneBasis: z.enum(EMERGENCY_PHONE_BASES).nullable(),
  verification,
  /** The seat has nobody in it: call the next line. */
  vacant: z.boolean(),
  /** Verified, and the source was read more than a year ago. */
  recheck: z.boolean(),
  rowVersion: z.number().int(),
});

export const emergencyExternalSchema = z.object({
  id: z.uuid(),
  serviceKind: z.enum(EMERGENCY_SERVICE_KINDS),
  labelEn: text,
  labelAr: text,
  publicNumberCode: z.enum(EMERGENCY_PUBLIC_CODES).nullable(),
  /** What to dial: the public number when it points at one. */
  phone: z.string(),
  addressEn: text,
  addressAr: text,
  sourceUrl: text,
  sourceCheckedOn: text,
  verification,
  recheck: z.boolean(),
  rowVersion: z.number().int(),
});

export const emergencyPlanSchema = z.object({
  /** Null until somebody sets the plan up. */
  plan: z
    .object({
      status: z.enum(['draft', 'confirmed']),
      confirmedAt: z.iso.datetime().nullable(),
      nextReviewOn: z.iso.date().nullable(),
      overdue: z.boolean(),
      changedSinceConfirmation: z.boolean(),
      siteAddressEn: text,
      siteAddressAr: text,
      siteGateNote: text,
      rowVersion: z.number().int(),
    })
    .nullable(),
  /** The lines of the five lists, each list in call order. Retired lines are not sent. */
  entries: z.array(emergencyEntrySchema),
  externals: z.array(emergencyExternalSchema),
  mayEdit: z.boolean(),
  /** What a new line may name. Empty for a reader who may not edit. */
  choices: z.object({
    seats: z.array(
      z.object({
        id: z.uuid(),
        titleEn: text,
        titleAr: text,
        companyEn: z.string(),
        companyAr: text,
        holder: text,
      }),
    ),
    companies: z.array(z.object({ participantId: z.uuid(), nameEn: z.string(), nameAr: text })),
  }),
});

export type EmergencyPlanView = z.infer<typeof emergencyPlanSchema>;
export type EmergencyEntryView = z.infer<typeof emergencyEntrySchema>;
export type EmergencyExternalView = z.infer<typeof emergencyExternalSchema>;
export type EmergencyTarget = z.infer<typeof emergencyTargetSchema>;
export type CreateEmergencyEntry = z.infer<typeof createEmergencyEntrySchema>;
export type EmergencyEntryBody = z.infer<typeof emergencyEntryBodySchema>;
export type ReorderEmergencyEntries = z.infer<typeof reorderEmergencyEntriesSchema>;
export type RetireEmergency = z.infer<typeof retireEmergencySchema>;
export type EmergencyExternalBody = z.infer<typeof emergencyExternalBodySchema>;
export type UpdateEmergencyPlan = z.infer<typeof updateEmergencyPlanSchema>;
