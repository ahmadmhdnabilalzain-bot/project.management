/** The specified systems, offers and reviews of `31-provisional-systems.yaml`, typed. */
import partiesSeed from 'demo-seed:02-parties.yaml';
import documentsSeed from 'demo-seed:03-documents-submittals-rfis.yaml';
import systemsSeed from 'demo-seed:31-provisional-systems.yaml';
import type { Offer, OfferedValue, Requirement, Specification } from '@pm/spec-compare';
import { z } from 'zod';
import { useSeed } from '../seed';

const day = z.number().int();
const clauseFields = { clause: z.string(), en: z.string(), ar: z.string(), mandatory: z.boolean() };

const requirementSchema = z.discriminatedUnion('kind', [
  z.object({
    ...clauseFields,
    kind: z.enum(['at_least', 'at_most', 'equal']),
    value: z.number(),
    unit: z.string(),
  }),
  z.object({
    ...clauseFields,
    kind: z.literal('between'),
    min: z.number(),
    max: z.number(),
    unit: z.string(),
  }),
  z.object({ ...clauseFields, kind: z.literal('one_of'), options: z.array(z.string()) }),
  z.object({ ...clauseFields, kind: z.literal('yes_no'), expected: z.boolean() }),
  z.object({
    ...clauseFields,
    kind: z.literal('standard'),
    standards: z.array(z.string()),
    match: z.enum(['all', 'any']),
  }),
  z.object({ ...clauseFields, kind: z.literal('judged') }),
]);

const valueSchema = z.object({
  clause: z.string(),
  number: z.number().optional(),
  unit: z.string().optional(),
  text: z.string().optional(),
  answer: z.boolean().optional(),
  standards: z.array(z.string()).optional(),
  page: z.number().optional(),
});

const revisionSchema = z.object({
  revision: z.number(),
  status: z.enum([
    'submitted',
    'returned_incomplete',
    'in_review',
    'review_a',
    'review_b',
    'developer_approval',
    'review_c',
    'review_d',
    'closed_approved',
  ]),
  review_code: z.enum(['A', 'B', 'C', 'D']).nullable(),
  submitted_day: day,
  submitted_date: z.string(),
  review_due_day: day,
  review_due_date: z.string(),
  reviewed_day: day.nullable(),
  reviewed_date: z.string().optional(),
  stamped_day: day.nullable(),
  stamped_date: z.string().optional(),
  resubmission_due_day: day.nullable(),
  resubmission_due_date: z.string().optional(),
  maker: z.string(),
  model: z.string(),
  origin: z.string(),
  values: z.array(valueSchema),
  comments: z.array(z.object({ clause: z.string(), en: z.string(), ar: z.string() })),
  deviation: z
    .object({
      number: z.string(),
      status: z.enum(['with_developer', 'accepted', 'refused']),
      raised_date: z.string(),
      en: z.string(),
      ar: z.string(),
    })
    .nullable(),
});

const submissionSchema = z.object({
  register_id: z.string(),
  number: z.string(),
  title: z.string(),
  title_ar: z.string(),
  required_on_site_day: day,
  required_on_site_date: z.string(),
  subcontractor_company: z.string().nullable(),
  revisions: z.array(revisionSchema).min(1),
});

const systemSchema = z.object({
  id: z.string(),
  section: z.string(),
  title: z.string(),
  title_ar: z.string(),
  discipline: z.enum([
    'fire',
    'electrical',
    'elv',
    'mechanical',
    'plumbing',
    'architecture',
    'facade',
    'vertical',
  ]),
  engineer: z.string(),
  contractor_company: z.string(),
  subcontractor_company: z.string().nullable(),
  reviewer_company: z.string(),
  needed_by_day: day.nullable(),
  needed_by_date: z.string().optional(),
  vendor_list: z.object({ makers: z.array(z.string()), or_equal: z.boolean() }),
  links: z.object({
    drawings: z.array(z.string()),
    documents: z.array(z.string()),
    samples: z.array(z.string()),
    deliveries: z.array(z.string()),
    inspections: z.array(z.string()),
    rfis: z.array(z.string()),
    submittals: z.array(z.string()),
  }),
  requirements: z.array(requirementSchema),
  submissions: z.array(submissionSchema),
});

export type SpecifiedSystem = z.infer<typeof systemSchema>;
export type Submission = z.infer<typeof submissionSchema>;
export type Revision = z.infer<typeof revisionSchema>;

const fileSchema = z.object({ provisional_systems: z.array(systemSchema) });

const partiesSchema = z.object({
  companies: z.array(z.object({ id: z.string(), name: z.string() })),
  personas: z.array(z.object({ id: z.string(), name: z.string() })),
});

const documentsSchema = z.object({
  documents: z.array(z.object({ number: z.string(), title: z.string() })),
});

const parseSystems = (value: unknown) => fileSchema.parse(value);
const parseParties = (value: unknown) => partiesSchema.parse(value);
const parseDocuments = (value: unknown) => documentsSchema.parse(value);

export function useSystemsData() {
  const file = useSeed(systemsSeed, parseSystems);
  const parties = useSeed(partiesSeed, parseParties);
  const documents = useSeed(documentsSeed, parseDocuments);
  const nameOf = (id: string): string =>
    [...parties.companies, ...parties.personas].find((p) => p.id === id)?.name ?? id;
  return {
    systems: file.provisional_systems,
    documents: documents.documents,
    nameOf,
  };
}

function toRequirement(row: SpecifiedSystem['requirements'][number]): Requirement {
  const { en, ar, ...rule } = row;
  return { ...rule, text: { en, ar } };
}

export function specificationOf(system: SpecifiedSystem): Specification {
  return {
    requirements: system.requirements.map(toRequirement),
    vendorList: {
      makers: system.vendor_list.makers,
      orEqual: system.vendor_list.or_equal,
    },
  };
}

export function offerOf(revision: Revision): Offer {
  const values = revision.values.map(({ clause, answer, number, unit, text, standards, page }) => {
    const value: OfferedValue = {
      ...(answer === undefined ? {} : { yes: answer }),
      ...(number === undefined ? {} : { number }),
      ...(unit === undefined ? {} : { unit }),
      ...(text === undefined ? {} : { text }),
      ...(standards === undefined ? {} : { standards }),
      ...(page === undefined ? {} : { page }),
    };
    return [clause, value] as const;
  });
  return {
    maker: revision.maker,
    model: revision.model,
    origin: revision.origin,
    values: Object.fromEntries(values),
  };
}
