/** What the draft form holds, what it cannot send, and the request it makes. */
import {
  type CorrespondenceDetail,
  type CorrespondenceKind,
  type CreateCorrespondenceRequest,
  isInstruction,
  type UpdateCorrespondenceRequest,
} from '@pm/contracts';
import { languageOf } from './text';

export interface Values {
  readonly kind: CorrespondenceKind | '';
  readonly to: string;
  readonly copyTo: readonly string[];
  readonly disciplineCode: string;
  readonly subject: string;
  readonly body: string;
  readonly yourReference: string;
  readonly replyBy: string;
  readonly isNotice: boolean;
  readonly noticeClause: string;
  readonly repliesToId: string | null;
}

/** A draft starts empty, from the record being changed, or from the record being answered. */
export function valuesOf(
  record: CorrespondenceDetail | undefined,
  answers: CorrespondenceDetail | undefined,
): Values {
  if (record !== undefined) {
    return {
      kind: record.kind,
      to: record.toOrganisationId,
      copyTo: record.copyTo.map((company) => company.organisationId),
      disciplineCode: record.disciplineCode ?? '',
      subject: record.subject,
      body: record.body,
      yourReference: record.yourReference ?? '',
      replyBy: record.replyBy ?? '',
      isNotice: record.contractualNotice,
      noticeClause: record.noticeClause ?? '',
      repliesToId: record.repliesToId,
    };
  }
  return {
    kind: answers === undefined ? '' : 'letter',
    to: answers?.fromOrganisationId ?? '',
    copyTo: [],
    disciplineCode: answers?.disciplineCode ?? '',
    subject: answers?.subject ?? '',
    body: '',
    yourReference: answers?.reference ?? '',
    replyBy: '',
    isNotice: false,
    noticeClause: '',
    repliesToId: answers?.id ?? null,
  };
}

export type Errors = Partial<Record<keyof Values, 'required'>>;

export function errorsOf(values: Values): Errors {
  const needed: (keyof Values)[] = ['kind', 'to', 'subject', 'body'];
  if (values.kind !== '' && isInstruction(values.kind)) needed.push('disciplineCode');
  return Object.fromEntries(
    needed.filter((field) => String(values[field]).trim() === '').map((f) => [f, 'required']),
  );
}

const optional = (text: string) => (text.trim() === '' ? null : text.trim());

/** The fields of a change: everything but the kind, which is fixed once the draft exists. */
export function changeOf(values: Values): UpdateCorrespondenceRequest {
  return {
    toOrganisationId: values.to,
    copyToOrganisationIds: values.copyTo.filter((id) => id !== values.to),
    disciplineCode: optional(values.disciplineCode),
    subject: values.subject.trim(),
    body: values.body.trim(),
    lang: languageOf(values.body),
    yourReference: optional(values.yourReference),
    replyBy: optional(values.replyBy),
    contractualNotice: values.isNotice,
    noticeClause: values.isNotice ? optional(values.noticeClause) : null,
    repliesToId: values.repliesToId,
  };
}

/** Only called once `errorsOf` found nothing, so the kind is chosen. */
export const createOf = (values: Values, kind: CorrespondenceKind): CreateCorrespondenceRequest =>
  ({ ...changeOf(values), kind }) as CreateCorrespondenceRequest;
