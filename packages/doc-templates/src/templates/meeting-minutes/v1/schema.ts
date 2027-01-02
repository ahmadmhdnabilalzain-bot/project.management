import { z } from 'zod';
import { calendarDate, line, paragraph, token } from '../../../core/fields.js';

export const MAX_MINUTES_ITEMS = 500;
export const MAX_MINUTES_ATTENDEES = 500;

// A stray control or direction character in one minute must not stop the whole file.
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const UNPRINTABLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]+/gu;
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

const cleaned = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  const clean = value
    .toWellFormed()
    .replaceAll('\r\n', '\n')
    .replace(UNPRINTABLE, ' ')
    .replace(DIRECTION_MARKS, '')
    .trim();
  return clean === '' ? null : clean;
};

const optionalLine = (max: number) => z.preprocess(cleaned, line(max).nullable());
const text = z.preprocess(cleaned, paragraph(10_000).nullable());

/** A name in the languages it is held in: at least one. */
const named = z.strictObject({ en: optionalLine(400), ar: optionalLine(400) });

const item = z.strictObject({
  seq: z.int().min(1),
  kind: z.enum(['note', 'decision', 'action']),
  decidedBy: z.enum(['developer', 'consultant', 'contractor', 'authority']).nullable(),
  contractual: z.boolean(),
  textEn: text,
  textAr: text,
  action: z
    .strictObject({
      reference: token(80),
      company: named,
      person: optionalLine(160),
      dueOn: calendarDate,
    })
    .nullable(),
});

export const meetingMinutesSchema = z.strictObject({
  reference: token(80),
  title: named,
  projectName: z.preprocess(cleaned, line(400)),
  /** Whose copy this is: what it holds is what that company was given. */
  companyName: z.preprocess(cleaned, line(400)),
  heldOn: calendarDate,
  issuedOn: calendarDate,
  approval: z.strictObject({ name: z.preprocess(cleaned, line(160)), on: calendarDate }).nullable(),
  items: z.array(item).max(MAX_MINUTES_ITEMS),
  attendees: z
    .array(
      z.strictObject({
        company: named,
        person: optionalLine(160),
        attendance: z.enum(['present', 'remote', 'partial', 'absent', 'absent_apologies']),
      }),
    )
    .max(MAX_MINUTES_ATTENDEES),
});

export type MeetingMinutesData = z.input<typeof meetingMinutesSchema>;
export type MeetingMinutesModel = z.output<typeof meetingMinutesSchema>;
