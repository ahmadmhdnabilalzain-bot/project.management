import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedTitle } from '../typed-text.js';

/**
 * Wire shapes of the organisation chart (design `staff-and-company-documents.md` section 7). The
 * chart holds names, companies, positions and work contacts of staff: no worker, no document, no
 * status and no personal phone or email.
 */
export const CONTACT_VISIBILITY_VALUES = ['project', 'organisation', 'hidden'] as const;

const id = z.uuid();
const nullableText = z.string().nullable();
const roleName = { roleCode: z.string(), roleNameEn: z.string(), roleNameAr: z.string() };

export const orgChartHolderSchema = z.object({
  id,
  kind: z.enum(['user', 'contact']),
  name: z.string(),
  /** Null when there is none, and when the holder keeps it from this reader. */
  workPhone: nullableText,
  workEmail: nullableText,
  validFrom: z.iso.date(),
  /** Sent only to someone who may change the seat. */
  contactVisibility: z.enum(CONTACT_VISIBILITY_VALUES).nullable(),
  rowVersion: z.number().int().min(1),
});
export type OrgChartHolder = z.infer<typeof orgChartHolderSchema>;

export const orgChartSeatSchema = z.object({
  id,
  ...roleName,
  /** Words that replace the role's name, and a label that tells two seats of one role apart. */
  titleEn: nullableText,
  titleAr: nullableText,
  slotLabel: nullableText,
  rowVersion: z.number().int().min(1),
  /** `false`: only a person who signs in may hold it (a foreman, L-061). */
  contactAllowed: z.boolean(),
  holders: z.array(orgChartHolderSchema),
});
export type OrgChartSeat = z.infer<typeof orgChartSeatSchema>;

export const orgChartCompanySchema = z.object({
  participantId: id,
  nameEn: z.string(),
  nameAr: nullableText,
  partyType: z.string(),
  /** A company with no login: the main contractor records its people. */
  recordOnly: z.boolean(),
  mayEdit: z.boolean(),
  /** The roles a seat of this company may have; empty where the caller may change none. */
  roleIds: z.array(id),
  seats: z.array(orgChartSeatSchema),
  /** Expected seats that nobody holds. A gap is information and blocks nothing. */
  gaps: z.array(
    z.object({ ...roleName, missing: z.number().int().min(1), basis: z.enum(['law', 'practice']) }),
  ),
  /** The staff of the company who sign in; only for someone who may change its seats. */
  members: z.array(z.object({ userId: id, name: z.string() })),
});
export type OrgChartCompany = z.infer<typeof orgChartCompanySchema>;

export const orgChartSchema = z.object({
  companies: z.array(orgChartCompanySchema),
  /** The staff roles a seat may have; empty for someone who may change no seat. */
  roles: z.array(z.object({ id, code: z.string(), nameEn: z.string(), nameAr: z.string() })),
});
export type OrgChart = z.infer<typeof orgChartSchema>;

const slotLabel = moneyFreeText(typedTitle(40));
const seatTitle = moneyFreeText(typedTitle(80));

export const createPositionSchema = z.strictObject({
  participantId: id,
  staffRoleId: id,
  slotLabel: slotLabel.optional(),
  titleEn: seatTitle.optional(),
  titleAr: seatTitle.optional(),
});
export type CreatePosition = z.infer<typeof createPositionSchema>;

export const updatePositionSchema = z.strictObject({
  slotLabel: slotLabel.nullable().optional(),
  titleEn: seatTitle.nullable().optional(),
  titleAr: seatTitle.nullable().optional(),
});
export type UpdatePosition = z.infer<typeof updatePositionSchema>;

const contactName = moneyFreeText(typedTitle(120));
const workPhone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{5,30}$/, 'PHONE_INVALID');
const workEmail = z.email().max(254);

export const createHolderSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('user'), userId: id }),
  z.strictObject({
    kind: z.literal('contact'),
    contactName,
    contactWorkPhone: workPhone.optional(),
    contactWorkEmail: workEmail.optional(),
    contactVisibility: z.enum(CONTACT_VISIBILITY_VALUES).default('project'),
  }),
]);
export type CreateHolder = z.input<typeof createHolderSchema>;

export const updateHolderSchema = z.strictObject({
  contactName: contactName.optional(),
  contactWorkPhone: workPhone.nullable().optional(),
  contactWorkEmail: workEmail.nullable().optional(),
  contactVisibility: z.enum(CONTACT_VISIBILITY_VALUES).optional(),
  /** The last day the person held the seat: the seat is then free. */
  validTo: z.iso.date().optional(),
});
export type UpdateHolder = z.infer<typeof updateHolderSchema>;

export const orgChartWriteResultSchema = z.object({ id, rowVersion: z.number().int().min(1) });
export type OrgChartWriteResult = z.infer<typeof orgChartWriteResultSchema>;
