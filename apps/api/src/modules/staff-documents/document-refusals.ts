import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';
import {
  proCaseStateInvalid,
  referenceInvalid,
  typeNotApplicable,
} from './staff-documents.errors.js';

const HTTP_UNPROCESSABLE = 422;

const rule = (code: ProblemCode, message: string) => (cause: unknown) =>
  new DomainError(code, HTTP_UNPROCESSABLE, message, { cause });

export const stateInvalid = rule(
  PROBLEM_CODES.documentStateInvalid,
  'The state of this document does not allow that.',
);
const superseded = rule(
  PROBLEM_CODES.documentAlreadySuperseded,
  'This document is not the current one, or its renewal is already open.',
);
export const datesInvalid = rule(
  PROBLEM_CODES.documentDatesInvalid,
  'The dates do not fit this document: check the issue and expiry dates.',
);
export const lastDayNotAllowed = rule(
  PROBLEM_CODES.personLastDayNotAllowed,
  'The last day of service is not one that can be recorded.',
);
const offboarded = rule(PROBLEM_CODES.personOffboarded, 'This person has been offboarded.');

/** What the database refuses, by constraint name (the triggers and checks of M11-2a). */
const REFUSALS: Readonly<Record<string, (cause: unknown) => DomainError>> = {
  pro_case_stays_closed: proCaseStateInvalid,
  pro_case_item_live: proCaseStateInvalid,
  pro_case_item_subject: () => referenceInvalid('documentId'),
  company_document_holder_rule: () => referenceInvalid('companyOrganisationId'),
  company_document_company_fk: () => referenceInvalid('companyOrganisationId'),
  company_document_project: () => referenceInvalid('projectId'),
  company_document_project_fk: () => referenceInvalid('projectId'),
  company_document_type: () => typeNotApplicable('This document type does not apply here.'),
  company_document_state: stateInvalid,
  company_document_not_current: superseded,
  company_document_one_renewal: superseded,
  company_document_expiry_required: datesInvalid,
  company_document_dates_ordered: datesInvalid,
  company_document_licence_has_no_date: datesInvalid,
  person_document_type: () => typeNotApplicable('This document type does not apply here.'),
  person_document_number_not_taken: () => typeNotApplicable('This type of document has no number.'),
  person_document_state: stateInvalid,
  person_document_not_current: superseded,
  person_document_one_renewal: superseded,
  person_document_one_current: rule(
    PROBLEM_CODES.documentAlreadyCurrent,
    'This person already has a current document of this type. Renew that one.',
  ),
  person_document_expiry_required: datesInvalid,
  person_document_dates_ordered: datesInvalid,
  person_document_number_required: rule(
    PROBLEM_CODES.documentNumberRequired,
    'This type of document needs its number before it is submitted.',
  ),
  person_document_offboarded: offboarded,
  person_record_state: offboarded,
  person_record_role_fk: () => referenceInvalid('staffRoleId'),
  worker_holder_rule: () => referenceInvalid('employerOrganisationId'),
  worker_employer_fk: () => referenceInvalid('employerOrganisationId'),
};

/** Runs `work` and turns a refusal of the database into the answer of the API. */
export async function answeringRefusals<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
    const { constraint } = (cause ?? {}) as { constraint?: unknown };
    const answer = typeof constraint === 'string' ? REFUSALS[constraint] : undefined;
    if (answer === undefined) throw error;
    throw answer(error);
  }
}
