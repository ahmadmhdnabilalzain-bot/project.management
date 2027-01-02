/** The draft as the editor holds it, and as the server takes it. */
import type { MeetingMinutesResponse, MinuteItemInput } from '@pm/contracts';
import { asText } from './item-text';

export type Draft = NonNullable<MeetingMinutesResponse['draft']>;
export type ItemKind = MinuteItemInput['kind'];
export type Side = NonNullable<MinuteItemInput['decidedByPartyClass']>;

/** One item while it is written: every field as its control holds it. */
export interface ItemForm {
  readonly key: string;
  readonly kind: ItemKind;
  readonly text: string;
  /** The Arabic beside an English text, where an item was written in both; null where not. */
  readonly arabic: string | null;
  readonly side: Side | '';
  readonly contractual: boolean;
  readonly restricted: boolean;
  readonly tagged: readonly string[];
  readonly hasCost: boolean;
  readonly company: string;
  readonly person: string;
  readonly dueOn: string;
  readonly checker: string;
  readonly checkOn: string;
  /**
   * The person named to check, which this editor does not offer: kept while the checking company
   * stays the one they were named for, so that saving the draft does not drop them.
   */
  readonly namedChecker: { readonly company: string; readonly userId: string } | null;
}

export const blankItem = (kind: ItemKind, key: string): ItemForm => ({
  key,
  kind,
  text: '',
  arabic: null,
  side: '',
  contractual: false,
  restricted: false,
  tagged: [],
  hasCost: false,
  company: '',
  person: '',
  dueOn: '',
  checker: '',
  checkOn: '',
  namedChecker: null,
});

export const formOf = (item: MinuteItemInput): ItemForm => ({
  ...blankItem(item.kind, item.itemKey),
  text: item.textEn ?? item.textAr ?? '',
  arabic: item.textEn !== null && item.textAr !== null ? item.textAr : null,
  side: item.decidedByPartyClass ?? '',
  contractual: item.contractualFlag,
  restricted: item.visibility === 'restricted',
  tagged: item.taggedOrganisationIds,
  hasCost: item.hasCost,
  company: item.action?.organisationId ?? '',
  person: item.action?.userId ?? '',
  dueOn: item.action?.dueOn ?? '',
  checker: item.action?.checkOrganisationId ?? '',
  checkOn: item.action?.checkOn ?? '',
  namedChecker: item.action?.checkerUserId
    ? { company: item.action.checkOrganisationId ?? '', userId: item.action.checkerUserId }
    : null,
});

export type Missing = 'text' | 'side' | 'company' | 'dueOn';

/** What an item still needs before the server can keep it. */
export function missingOf(form: ItemForm): readonly Missing[] {
  return [
    ...(form.text.trim() === '' && (form.arabic?.trim() ?? '') === '' ? (['text'] as const) : []),
    ...(form.kind === 'decision' && form.side === '' ? (['side'] as const) : []),
    ...(form.kind === 'action' && form.company === '' ? (['company'] as const) : []),
    ...(form.kind === 'action' && form.dueOn === '' ? (['dueOn'] as const) : []),
  ];
}

const textsOf = ({ text, arabic }: ItemForm) =>
  arabic === null
    ? asText(text.trim())
    : { textEn: text.trim() || null, textAr: arabic.trim() || null };

export const inputOf = (form: ItemForm): MinuteItemInput => ({
  itemKey: form.key,
  kind: form.kind,
  ...textsOf(form),
  decidedByPartyClass: form.kind === 'decision' && form.side !== '' ? form.side : null,
  contractualFlag: form.kind === 'decision' && form.contractual,
  visibility: form.restricted ? 'restricted' : 'attendees_and_tagged',
  taggedOrganisationIds: [...form.tagged],
  hasCost: form.hasCost,
  action:
    form.kind === 'action'
      ? {
          organisationId: form.company,
          userId: form.person === '' ? null : form.person,
          dueOn: form.dueOn,
          checkOrganisationId: form.checker === '' ? null : form.checker,
          checkerUserId:
            form.namedChecker?.company === form.checker ? form.namedChecker.userId : null,
          checkOn: form.checkOn === '' ? null : form.checkOn,
        }
      : null,
});
