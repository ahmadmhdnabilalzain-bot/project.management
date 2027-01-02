import type { MeetingsWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { BriefRow, useEitherLanguage } from './brief-row';

/** One action of a meeting: what is to be done, by which company, by when. */
export function ActionRow({ action }: { readonly action: MeetingsWidget['actions'][number] }) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const words = useEitherLanguage();
  const due = format.date(new Date(action.dueOn));
  return (
    <BriefRow
      name={words(action.textEn, action.textAr)}
      link={action.link}
      late={action.overdue}
      details={
        <>
          <bdi>{action.reference}</bdi>
          {' · '}
          <bdi>{words(action.companyName, action.companyNameAr)}</bdi>
        </>
      }
      note={
        action.overdue ? (
          <Badge tone="danger">{t('work.overdue', { date: due })}</Badge>
        ) : (
          t('updates.due', { date: due })
        )
      }
    />
  );
}
