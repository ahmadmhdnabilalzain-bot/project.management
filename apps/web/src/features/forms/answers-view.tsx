import type { FormSubmissionDetail } from '@pm/contracts';
import type { FormField, FormSection } from '@pm/forms';
import { useTranslation } from 'react-i18next';
import { Badge, Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useFormFiles } from './file-queries';
import { definitionOf, fieldKey, resolve, rowsOf, type Row, type Values } from './model';
import { SubmittedFile } from './submitted-file';
import { plain, useWords } from './words';

interface CheckAnswer {
  readonly value: 'yes' | 'no' | 'na';
  readonly note?: string;
  readonly photos?: readonly string[];
}

interface Line {
  readonly key: string;
  readonly field: FormField;
  readonly answer: unknown;
  readonly isFailed: boolean;
}

const isFailed = (field: FormField, answer: unknown): boolean => {
  if (field.type !== 'check' || answer === undefined) return false;
  const { value } = answer as CheckAnswer;
  return value !== 'na' && value !== (field.passValue ?? 'yes');
};

/** The answered and unanswered fields of one part, as they showed; what failed comes first. */
function linesOf(section: FormSection, values: Values, visible: ReadonlySet<string>): Line[] {
  const of = (from: Values, row?: Row) =>
    section.fields
      .filter((field) => field.type !== 'info' && field.type !== 'signature')
      .filter((field) => visible.has(fieldKey(section, field, row)))
      .map((field) => ({
        key: fieldKey(section, field, row),
        field,
        answer: from[field.key],
        isFailed: isFailed(field, from[field.key]),
      }));
  const lines =
    section.repeat === undefined
      ? of(values)
      : rowsOf(values, section).flatMap((row) => of(row, row));
  return lines.sort((a, b) => Number(b.isFailed) - Number(a.isFailed));
}

/** What was submitted: nothing here can be changed, and what did not pass is seen first. */
export function AnswersView({
  projectId,
  submission,
}: {
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
}) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const { visible } = resolve(submission.versionId, submission.document, submission.values);
  const parts = definitionOf(submission.document)
    .sections.map((section) => ({
      section,
      lines: linesOf(section, submission.values, visible),
    }))
    .filter(({ lines }) => lines.length > 0);
  const checks = parts.flatMap(({ lines }) => lines.filter((line) => line.field.type === 'check'));
  const failed = checks.filter((line) => line.isFailed).length;

  return (
    <>
      {checks.length > 0 && (
        <p className="font-medium">
          <Badge tone={failed > 0 ? 'danger' : 'success'}>
            {failed > 0 ? t('view.failed', { count: failed }) : t('view.allPassed')}
          </Badge>
        </p>
      )}
      {parts.map(({ section, lines }) => (
        <Card key={section.key} title={words(section.title)}>
          <dl className="flex flex-col divide-y divide-divider">
            {lines.map((line) => (
              <Answer key={line.key} line={line} projectId={projectId} submission={submission} />
            ))}
          </dl>
        </Card>
      ))}
    </>
  );
}

const filesNamed = ({ field, answer }: Line): readonly string[] => {
  if (field.type === 'attachment') return (answer ?? []) as string[];
  if (field.type === 'check') return (answer as CheckAnswer | undefined)?.photos ?? [];
  return [];
};

function Answer({
  line,
  projectId,
  submission,
}: {
  readonly line: Line;
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
}) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const user = useSignedInUser();
  const format = useFormatters();
  const files = useFormFiles(user, projectId, submission.id);
  const { field, answer } = line;
  const named = filesNamed(line);

  const said = () => {
    if (answer === undefined) return t('view.none');
    switch (field.type) {
      case 'check':
        return (
          <Badge tone={line.isFailed ? 'danger' : 'success'}>
            {t(`check.${(answer as CheckAnswer).value}`)}
          </Badge>
        );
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
        return null;
      case 'date':
        return format.date(new Date(answer as string));
      case 'datetime':
        return format.dateTime(new Date(answer as string));
      default:
        return plain(answer);
    }
  };
  const note = field.type === 'check' ? (answer as CheckAnswer | undefined)?.note : undefined;

  return (
    <div className="flex flex-col gap-1 py-3">
      <dt className="text-sm text-text-muted">{words(field.label)}</dt>
      <dd className="flex flex-col items-start gap-2 break-words whitespace-pre-line">
        <bdi>{said()}</bdi>
        {note && <p dir="auto">{note}</p>}
        {named.length > 0 && (
          <ul className="flex flex-wrap gap-4">
            {named.map((id) => {
              const file = files.data?.find((found) => found.id === id);
              return file ? (
                <SubmittedFile key={id} projectId={projectId} file={file} />
              ) : (
                <li key={id}>{t('files.unnamed')}</li>
              );
            })}
          </ul>
        )}
      </dd>
    </div>
  );
}
