/**
 * The programme written in the app (docs/design/programme.md). Shared by the API, which calculates
 * and stores it, and the web editor.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/index.js';
import { typedTitle } from '../typed-text.js';
import { CONSTRAINT_TYPES } from './constraints.js';

export const ACTIVITY_KINDS = ['task', 'start_milestone', 'finish_milestone'] as const;
export const LINK_TYPES = ['FS', 'SS', 'FF', 'SF'] as const;
export const LAG_CALENDARS = ['predecessor', 'successor'] as const;

/** What one change request may carry, and what a programme may hold. */
export const PROGRAMME_CHANGE_LIMITS = {
  calendars: 50,
  calendarDates: 2000,
  // A request stays under the 1 MiB body limit; a larger file goes through the import.
  activities: 1000,
  links: 3000,
} as const;

const civilDate = z.iso.date();
const days = z.int().min(0).max(20_000);
const name = (max: number) => moneyFreeText(typedTitle(max));

const calendarShape = {
  id: z.uuid(),
  name: name(80),
  /** ISO weekdays not worked, 1 (Monday) to 7. */
  weekdaysOff: z.array(z.int().min(1).max(7)).max(6),
  holidays: z.array(civilDate).max(PROGRAMME_CHANGE_LIMITS.calendarDates),
  extraWorkingDays: z.array(civilDate).max(PROGRAMME_CHANGE_LIMITS.calendarDates),
  /** Used only to convert the hours of a file; the calculation counts days. */
  hoursPerDay: z.number().min(0.25).max(24).multipleOf(0.01),
};

const activityShape = {
  id: z.uuid(),
  wbsNodeId: z.uuid(),
  code: moneyFreeText(
    z
      .string()
      .max(40)
      .regex(/^[A-Za-z0-9._/-]{1,40}$/),
  ),
  nameEn: name(200),
  nameAr: name(200).nullable(),
  kind: z.enum(ACTIVITY_KINDS),
  durationDays: days,
  calendarId: z.uuid(),
  /** The primary and secondary constraint; which pairs are allowed is in `constraints.ts`. */
  constraintType: z.enum(CONSTRAINT_TYPES).nullable(),
  constraintDate: civilDate.nullable(),
  constraint2Type: z.enum(CONSTRAINT_TYPES).nullable(),
  constraint2Date: civilDate.nullable(),
  actualStart: civilDate.nullable(),
  actualFinish: civilDate.nullable(),
  remainingDays: days.nullable(),
  /** The company that does the work: a participant of the project, with or without a login. */
  responsibleOrgId: z.uuid().nullable(),
};

const linkEnds = {
  predecessorId: z.uuid(),
  successorId: z.uuid(),
  type: z.enum(LINK_TYPES),
};

export const programmeCalendarSchema = z.strictObject(calendarShape);
export const programmeActivityInputSchema = z.strictObject(activityShape);
export const programmeLinkSchema = z.strictObject({
  ...linkEnds,
  /** Working days; negative is a lead. */
  lagDays: z.int().min(-20_000).max(20_000),
});

export const programmeActivitySchema = z.object({
  ...activityShape,
  status: z.enum(['planned', 'started', 'done']),
  earlyStart: civilDate,
  earlyFinish: civilDate,
  lateStart: civilDate.nullable(),
  lateFinish: civilDate.nullable(),
  totalFloatDays: z.int().nullable(),
  freeFloatDays: z.int().nullable(),
  critical: z.boolean(),
});

const settingsShape = {
  projectStart: civilDate,
  dataDate: civilDate.nullable(),
  mustFinishBy: civilDate.nullable(),
  lagCalendar: z.enum(LAG_CALENDARS),
};

export const programmeSchema = z.object({
  projectId: z.uuid(),
  rowVersion: z.int().min(1),
  /** Another main contractor reads only its own company's activities, and no total over all. */
  isOwnCompanyView: z.boolean(),
  ...settingsShape,
  projectFinish: civilDate.nullable(),
  calendars: z.array(programmeCalendarSchema),
  activities: z.array(programmeActivitySchema),
  links: z.array(programmeLinkSchema),
});

/** A node of the work breakdown an activity may stand under. */
export const programmeNodesSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.uuid(),
      parentId: z.uuid().nullable(),
      code: z.string(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
    }),
  ),
});
export type ProgrammeNodes = z.infer<typeof programmeNodesSchema>;

/** What a write answers: the new version. The programme itself is read with `getProgramme`. */
export const programmeReceiptSchema = z.object({
  projectId: z.uuid(),
  rowVersion: z.int().min(1),
  projectFinish: civilDate.nullable(),
});

export const createProgrammeSchema = z.strictObject({ projectStart: civilDate });

export const changeProgrammeSchema = z.strictObject({
  settings: z.strictObject(settingsShape).partial().optional(),
  /** Each entry is the whole record: new when the id is new, else its replacement. */
  upsertCalendars: z
    .array(programmeCalendarSchema)
    .max(PROGRAMME_CHANGE_LIMITS.calendars)
    .optional(),
  removeCalendarIds: z.array(z.uuid()).max(PROGRAMME_CHANGE_LIMITS.calendars).optional(),
  upsertActivities: z
    .array(programmeActivityInputSchema)
    .max(PROGRAMME_CHANGE_LIMITS.activities)
    .optional(),
  /** Their links go with them. */
  removeActivityIds: z.array(z.uuid()).max(PROGRAMME_CHANGE_LIMITS.activities).optional(),
  upsertLinks: z.array(programmeLinkSchema).max(PROGRAMME_CHANGE_LIMITS.links).optional(),
  removeLinks: z.array(z.strictObject(linkEnds)).max(PROGRAMME_CHANGE_LIMITS.links).optional(),
});

export type ProgrammeCalendar = z.infer<typeof programmeCalendarSchema>;
export type ProgrammeActivityInput = z.infer<typeof programmeActivityInputSchema>;
export type ProgrammeActivity = z.infer<typeof programmeActivitySchema>;
export type ProgrammeLink = z.infer<typeof programmeLinkSchema>;
export type Programme = z.infer<typeof programmeSchema>;
export type CreateProgramme = z.infer<typeof createProgrammeSchema>;
export type ChangeProgramme = z.infer<typeof changeProgrammeSchema>;
export type ProgrammeReceipt = z.infer<typeof programmeReceiptSchema>;

/** Who takes the programme over: a main contractor of the project. */
export const changeProgrammeOwnerSchema = z.strictObject({ ownerOrgId: z.uuid() });
export type ChangeProgrammeOwner = z.infer<typeof changeProgrammeOwnerSchema>;
