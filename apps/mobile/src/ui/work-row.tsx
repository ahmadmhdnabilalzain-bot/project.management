import type { WorkItemResponse } from '@pm/contracts';
import { useWords } from '../state/language';
import { Row } from './kit';

export function WorkRow({ item }: { readonly item: WorkItemResponse }) {
  const { t, language } = useWords();
  const due =
    item.dueAt === null
      ? undefined
      : new Date(item.dueAt).toLocaleDateString(language === 'ar' ? 'ar-AE' : 'en-AE', {
          day: 'numeric',
          month: 'short',
        });
  return (
    <Row
      title={`${t(item.kind)} · ${item.record.reference}`}
      note={`${item.record.title} — ${item.record.projectName}`}
      mark={item.overdue ? 'critical' : 'now'}
      trailing={item.overdue ? t('overdue') : due}
    />
  );
}
