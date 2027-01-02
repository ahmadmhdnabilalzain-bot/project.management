/** What a record's page says about it, in the reader's words. */
import type { CorrespondenceDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useDrawingText } from '../document-control/drawing-text';
import { dayMoment, dueOf } from './text';

export interface Line {
  readonly text: string;
  readonly isLate?: boolean;
}

export function useRecordFacts(record: CorrespondenceDetail) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const { discipline } = useDrawingText();
  const date = (iso: string) => format.date(new Date(iso));
  const due = dueOf(record);

  const standing: Line[] = [
    ...(due === null
      ? []
      : [
          {
            text: t(`correspondence.due.${due.what}`, { date: format.date(dayMoment(due.day)) }),
            isLate: due.isLate,
          },
        ]),
    ...(record.firstViewedAt !== null && record.state === 'sent'
      ? [{ text: t('correspondence.seenOn', { date: date(record.firstViewedAt) }) }]
      : []),
    ...(record.acknowledgedAt !== null
      ? [
          {
            text: t('correspondence.confirmedBy', {
              name: record.acknowledgedByName ?? '–',
              date: date(record.acknowledgedAt),
            }),
          },
        ]
      : []),
  ];

  const effect =
    record.timeEffect === null || record.costEffect === null
      ? null
      : record.timeEffect && record.costEffect
        ? t('correspondence.effectBoth')
        : record.timeEffect
          ? t('correspondence.effectTime')
          : record.costEffect
            ? t('correspondence.effectCost')
            : t('correspondence.effectNone');

  const rows: readonly (readonly [string, string | null])[] = [
    [t('correspondence.field.reference'), record.reference],
    [t('correspondence.field.from'), record.fromOrganisationName],
    [t('correspondence.field.to'), record.toOrganisationName],
    [t('correspondence.field.copyTo'), record.copyTo.map((c) => c.name).join(', ') || null],
    [
      t('correspondence.field.discipline'),
      record.disciplineCode === null ? null : discipline(record.disciplineCode),
    ],
    [t('correspondence.field.yourReference'), record.yourReference],
    [t('correspondence.field.noticeClause'), record.noticeClause],
    [t('correspondence.field.replyBy'), record.replyBy && format.date(dayMoment(record.replyBy))],
    [t('correspondence.field.sentOn'), record.sentAt && date(record.sentAt)],
  ];
  const details = rows.filter((row): row is readonly [string, string] => row[1] !== null);

  return { standing, effect, details };
}
