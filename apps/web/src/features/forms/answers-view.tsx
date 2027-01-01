import type { FormSubmissionDetail } from '@pm/contracts';
import type { FormField, FormSection } from '@pm/forms';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useFormFiles } from './file-queries';
import { definitionOf, fieldKey, resolve, rowsOf, type Row, type Values } from './model';
import { plain, useWords } from './words';

/** What was submitted, as text: nothing here can be changed. */
export function AnswersView({
  projectId,
  submission,
}: {
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
}) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const user = useSignedInUser();
  const files = useFormFiles(user, projectId, submission.id);
  const format = useFormatters();
  const { visible } = resolve(submission.versionId, submission.document, submission.values);
  const fileNames = (ids: readonly string[]) =>
    ids.map((id) => files.data?.find((file) => file.id === id)?.filename ?? t('files.unnamed'));

  const answerOf = (field: FormField, answer: unknown): string => {
    if (answer === undefined) return t('view.none');
    switch (field.type) {
      case 'check': {
        const { value, note, photos } = answer as {
          readonly value: 'yes' | 'no' | 'na';
          readonly note?: string;
          readonly photos?: readonly string[];
        };
        return [t(`check.${value}`), note, ...fileNames(photos ?? [])].filter(Boolean).join(' · ');
      }
      case 'choice':
        return [answer]
          .flat()
          .map((key) => {
            const option = field.options.find((known) => known.key === key);
            return option ? words(option.label) : plain(key);
          })
          .join(', ');
      case 'location': {
        const { lbsNodeId } = answer as { readonly lbsNodeId: string };
        const place = submission.places.find((known) => known.id === lbsNodeId);
        return place ? words.place(place) : t('view.unknownPlace');
      }
      case 'attachment':
        return fileNames(answer as string[]).join(', ');
      case 'date':
        return format.date(new Date(answer as string));
      case 'datetime':
        return format.dateTime(new Date(answer as string));
      default:
        return plain(answer);
    }
  };

  const lines = (section: FormSection, from: Values, row?: Row) =>
    section.fields
      .filter((field) => field.type !== 'info' && field.type !== 'signature')
      .filter((field) => visible.has(fieldKey(section, field, row)))
      .map((field) => (
        <div key={fieldKey(section, field, row)} className="flex flex-col py-2">
          <dt className="text-sm text-text-muted">{words(field.label)}</dt>
          <dd className="break-words whitespace-pre-line">
            <bdi>{answerOf(field, from[field.key])}</bdi>
          </dd>
        </div>
      ));

  return definitionOf(submission.document).sections.map((section) => {
    const content =
      section.repeat === undefined
        ? lines(section, submission.values)
        : rowsOf(submission.values, section).flatMap((row) => lines(section, row, row));
    return content.length === 0 ? null : (
      <Card key={section.key} title={words(section.title)}>
        <dl className="flex flex-col divide-y divide-divider">{content}</dl>
      </Card>
    );
  });
}
