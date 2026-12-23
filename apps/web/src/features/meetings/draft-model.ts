/** The draft as the editor holds it, and as the server takes it. */
import type { MeetingMinutesResponse, MinuteItemInput } from '@pm/contracts';
import { asText, textOf } from './item-text';

export type Draft = NonNullable<MeetingMinutesResponse['draft']>;
export type ItemKind = MinuteItemInput['kind'];
export type Side = NonNullable<MinuteItemInput['decidedByPartyClass']>;

/** One item while it is written: every field as its control holds it. */
export interface ItemForm {
  readonly key: string;
  readonly kind: ItemKind;
  readonly text: string;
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
}

export const blankItem = (kind: ItemKind, key: string): ItemForm => ({
  key,
  kind,
  text: '',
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
});

export const formOf = (item: MinuteItemInput): ItemForm => ({
  ...blankItem(item.kind, item.itemKey),
  text: textOf(item),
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
});

export type Missing = 'text' | 'side' | 'company' | 'dueOn';

/** What an item still needs before the server can keep it. */
export function missingOf(form: ItemForm): readonly Missing[] {
  return [
    ...(form.text.trim() === '' ? (['text'] as const) : []),
    ...(form.kind === 'decision' && form.side === '' ? (['side'] as const) : []),
    ...(form.kind === 'action' && form.company === '' ? (['company'] as const) : []),
    ...(form.kind === 'action' && form.dueOn === '' ? (['dueOn'] as const) : []),
  ];
}

export const inputOf = (form: ItemForm): MinuteItemInput => ({
  itemKey: form.key,
  kind: form.kind,
  ...asText(form.text.trim()),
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
          checkOn: form.checkOn === '' ? null : form.checkOn,
        }
      : null,
});
