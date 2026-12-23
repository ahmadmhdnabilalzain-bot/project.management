/** The shape of this area's own example data. */
import { z } from 'zod';

const text = z.string();
const maybe = z.string().nullable();
const day = z.number();
const noDay = z.number().nullable();

const followEvent = z.object({
  kind: z.enum(['said', 'assigned', 'not_done', 'flagged', 'new_date', 'done', 'accepted']),
  by: text,
  base: z.enum(['m', 'c', 't']),
  plus: z.number(),
  note: maybe,
  note_ar: maybe,
  picture: maybe,
});

export const ownSchema = z.object({
  provisional_minutes: z.array(
    z.object({
      meeting: text,
      place: text,
      place_ar: text,
      items: z.array(
        z.object({
          heading: text,
          heading_ar: text,
          discussion: text,
          discussion_ar: text,
          decision: maybe,
          decision_ar: maybe,
        }),
      ),
    }),
  ),
  provisional_letters: z.array(
    z.object({
      id: text,
      ref: text,
      kind: z.enum(['letter', 'notice']),
      from_company: text,
      to_company: text,
      cc_companies: z.array(text),
      sent_day: day,
      reply_due_day: noDay,
      replied_day: noDay,
      subject: text,
      subject_ar: text,
      body: text,
      body_ar: text,
      related: maybe,
    }),
  ),
  provisional_commissioning: z.array(
    z.object({
      id: text,
      name: text,
      name_ar: text,
      company: text,
      tests: z.array(
        z.object({
          name: text,
          name_ar: text,
          status: z.enum(['passed', 'failed', 'in_progress', 'planned']),
          day,
        }),
      ),
    }),
  ),
  provisional_action_follow_up: z.array(
    z.object({
      code: text,
      meeting: text,
      item: z.number(),
      owner: text,
      checker: text,
      title: text,
      title_ar: text,
      check: z.enum(['tuesday', 'today']),
      due_base: z.enum(['m', 't']),
      due_plus: z.number(),
      new_due_plus: z.number().nullable(),
      featured: z.boolean().optional(),
      events: z.array(followEvent),
    }),
  ),
  provisional_authority_missing: z.array(z.object({ name: text, name_ar: text })),
  provisional_subcontractor_sends: z.array(
    z.object({
      id: text,
      from_company: text,
      sent_by: text,
      subcontractor_company: text,
      contact_name: text,
      contact_email: text,
      submittal: text,
      answer_code: text,
      answered_day: day,
      day,
      time: text,
      work: text,
      work_ar: text,
      attachments: z.array(z.enum(['stamped_drawing', 'review_sheet'])),
    }),
  ),
});
