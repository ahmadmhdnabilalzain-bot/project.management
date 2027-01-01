/** The form that asks for a visit, or records one that came unannounced. */
import {
  AUTHORITY_VISIT_KINDS,
  type AuthorityChoices,
  type AuthorityVisitCreate,
} from '@pm/contracts';
import type { useTranslation } from 'react-i18next';
import { atSite } from '../quality/names';
import type { Field, Values } from './form-dialog';
import { readable, VISIT_TYPES } from './names';

export function requestFields(
  t: ReturnType<typeof useTranslation<'authority'>>['t'],
  choices: AuthorityChoices,
): readonly Field[] {
  const path = (node: AuthorityChoices['locations'][number]) =>
    [...node.parents, node].map((part) => `${part.code} · ${part.nameEn}`).join(' / ');
  return [
    {
      name: 'authorityKey',
      label: t('authority'),
      type: 'select',
      options: choices.authorityKeys.map((key) => ({
        value: key,
        label: t(`authorityName.${key.replaceAll('.', '_')}` as 'authorityName.demo_municipality', {
          defaultValue: readable(key),
        }),
      })),
    },
    {
      name: 'authorityKind',
      label: t('visit.kind'),
      type: 'select',
      options: AUTHORITY_VISIT_KINDS.map((value) => ({ value, label: t(`kind.${value}`) })),
    },
    {
      name: 'inspectionType',
      label: t('visit.type'),
      type: 'select',
      options: VISIT_TYPES.map((value) => ({ value, label: t(`visitType.${value}`) })),
    },
    {
      name: 'inspectionTypeNote',
      label: t('visit.typeNote'),
      type: 'text',
      isShown: (values) => values['inspectionType'] === 'other',
    },
    {
      name: 'locationNodeId',
      label: t('visit.place'),
      type: 'select',
      options: choices.locations.map((node) => ({ value: node.id, label: path(node) })),
    },
    {
      name: 'initiator',
      label: t('visit.initiator'),
      type: 'select',
      initial: 'requested',
      options: [
        { value: 'requested', label: t('visit.requested') },
        { value: 'unannounced', label: t('visit.unannounced') },
      ],
    },
    {
      name: 'day',
      label: t('visit.day'),
      type: 'date',
      isShown: (values) => values['initiator'] === 'unannounced',
    },
    {
      name: 'time',
      label: t('visit.time'),
      type: 'time',
      isShown: (values) => values['initiator'] === 'unannounced',
    },
  ];
}

export function requestBody({
  day,
  time,
  inspectionTypeNote,
  ...values
}: Values): AuthorityVisitCreate {
  return {
    authorityKey: values['authorityKey'] ?? '',
    authorityKind: values['authorityKind'] as (typeof AUTHORITY_VISIT_KINDS)[number],
    inspectionType: values['inspectionType'] ?? '',
    locationNodeId: values['locationNodeId'] ?? '',
    initiator:
      values['initiator'] === 'unannounced' ? ('unannounced' as const) : ('requested' as const),
    ...(inspectionTypeNote ? { inspectionTypeNote } : {}),
    ...(day && time ? { scheduledStart: atSite(day, time) } : {}),
  };
}
