/** The shapes of the example data that the communication screens read. */
import { z } from 'zod';

const text = z.string();
const maybe = z.string().nullable();
const day = z.number();
const noDay = z.number().nullable();

export const partiesSchema = z.object({
  companies: z.array(z.object({ id: text, name: text, party_type: text })),
  personas: z.array(z.object({ id: text, name: text, company: text, role: text })),
});

export const recordsSchema = z.object({
  documents: z.array(z.object({ id: text, number: text, title: text, revision: text })),
  submittals: z.array(
    z.object({
      id: text,
      number: text,
      title: text,
      title_ar: text.optional(),
      kind: text,
      revision: z.number(),
      reviewer_company: maybe,
      review_code: maybe,
      comment_actions: z.array(z.object({ id: text, text })),
    }),
  ),
  rfis: z.array(
    z.object({
      id: text,
      number: text,
      subject: text,
      subject_ar: text,
      status: z.enum(['open', 'answered', 'closed']),
      raised_by: text,
      addressed_company: text,
      raised_day: day,
      response_due_day: day,
      answered_day: noDay,
      critical_path: z.boolean(),
      cost_impact: z.boolean(),
      time_impact: z.boolean(),
      discipline: z.enum([
        'architecture',
        'structure',
        'mechanical',
        'electrical',
        'plumbing',
        'fire',
        'elv',
        'facade',
        'civil',
      ]),
      place: text,
      place_ar: text,
      drawing: maybe,
      question: text,
      question_ar: text,
      answer: maybe,
      answer_ar: maybe,
    }),
  ),
});

export const projectSchema = z.object({ project: z.object({ name: text }) });

export const meetingSchema = z.object({
  id: text,
  number: text,
  title: text,
  title_ar: text.optional(),
  status: z.enum(['held', 'scheduled']),
  held_day: noDay,
  scheduled_day: day,
  chair: text,
  attendees: z.array(text),
});

export const operationsSchema = z.object({
  meetings: z.array(meetingSchema),
  actions: z.array(
    z.object({
      code: text,
      title: text,
      title_ar: text.optional(),
      origin_meeting: text,
      owner: text,
      due_day: day,
      status: z.enum(['open', 'closed']),
    }),
  ),
  inspections: z.array(
    z.object({ id: text, number: text, title: text, scheduled_day: noDay, status: text }),
  ),
  deliveries: z.array(
    z.object({ id: text, material: text, expected_day: day, received_day: noDay }),
  ),
});

export const permitsSchema = z.object({
  permits: z.array(z.object({ id: text, number: text, title: text, expiry_day: noDay })),
});

export const staffSchema = z.object({
  provisional_staff_documents: z.object({
    staff_documents: z.array(z.object({ company: text, expiry_day: noDay })),
  }),
});

export const handoverSchema = z.object({
  provisional_handover: z.object({
    expected_meter: z.object({
      readiness_bp: z.number(),
      blocking_count: z.number(),
      days_to_handover: z.number(),
    }),
    meter_inputs: z.object({
      authority: z.object({ counted: z.number(), met: z.number() }),
      quality: z.object({
        hold_points_total: z.number(),
        hold_points_released: z.number(),
        critical_snags_total: z.number(),
        critical_snags_accepted: z.number(),
      }),
    }),
    items: z.array(
      z.object({
        id: text,
        ref: text,
        category: z.enum([
          'as_built_drawing',
          'om_manual',
          'warranty_guarantee',
          'asset_register',
          'keys',
          'training_record',
          'spare_parts',
          'test_commissioning_certificate',
          'other',
        ]),
        title: text,
        title_ar: text.optional(),
        provider_company: text,
        via_company: maybe,
        reviewer_company: text,
        status: z.enum([
          'draft',
          'in_review',
          'returned',
          'reopened',
          'accepted',
          'waived',
          'not_applicable',
        ]),
        required: z.boolean(),
        due_day: day,
        note: maybe,
      }),
    ),
  }),
});

export const decisionsSchema = z.object({
  provisional_decisions: z.object({
    decisions: z.array(
      z.object({
        id: text,
        ref: text,
        title: text,
        title_ar: text.optional(),
        category: z.enum([
          'finish_selection',
          'design_choice',
          'scope_choice',
          'information_needed',
          'other',
        ]),
        affected_company: text,
        addressed_company: text,
        status: z.enum(['draft', 'open', 'returned', 'decided', 'withdrawn']),
        raised_day: day,
        due_day: day,
        late_effect_text: text,
        late_effect_text_ar: text.optional(),
        options: z.array(
          z.object({
            option_no: z.number(),
            label: text,
            label_ar: text.optional(),
            recommended: z.boolean(),
            swatch: text.optional(),
          }),
        ),
        selected_option: z.number().nullable(),
        decided_by: maybe,
        decided_day: noDay,
      }),
    ),
  }),
});

export const exchangeSchema = z.object({
  provisional_document_exchange: z.object({
    transmittals: z.array(
      z.object({
        id: text,
        ref: text,
        from_company: text,
        to_companies: z.array(text),
        purpose: z.enum(['for_information', 'for_approval', 'for_construction', 'for_record']),
        items: z.array(z.object({ record: text, revision: text })),
        issued_day: day,
        issued_by: maybe,
        receipts: z.array(z.object({ company: text, received_by: maybe, received_day: noDay })),
      }),
    ),
  }),
});

export const calendarSchema = z.object({
  provisional_calendar: z.object({
    meetings: z.array(meetingSchema.partial({ title_ar: true })),
    open_tenders: z.array(
      z.object({
        id: text,
        title: text,
        employer_company: text,
        clarification_deadline_day: day,
        bid_deadline_day: day,
      }),
    ),
  }),
});
