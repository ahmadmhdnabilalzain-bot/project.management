import {
  AUTHORITY_ACTION_SEVERITIES,
  AUTHORITY_VISIT_LIMITS,
  AUTHORITY_VISIT_RESULTS,
  type AuthorityActionInput,
  type AuthorityChoices,
  type AuthorityVisitResult,
} from '@pm/contracts';
import { offeredCompanies } from './names';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNames } from '../quality/names';
import { FormDialog, type Field, type Values } from './form-dialog';
import { UploadNote } from './upload-note';
import { useFileUpload } from './use-file-upload';
import type { VisitDialogProps } from './visit-dialogs';

const WITH_COMMENTS = new Set(['passed_with_comments', 'failed', 'violation_recorded']);

/** The authority's answer, its report and each of its comments as an action for a company. */
export function ResultDialog({
  visit,
  command,
  projectId,
  choices,
  onClose,
}: VisitDialogProps & {
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t, i18n } = useTranslation('authority');
  const { name } = useNames();
  const upload = useFileUpload(projectId);
  const [comments, setComments] = useState(1);
  const companies = offeredCompanies(choices).map((one) => ({ value: one.id, label: name(one) }));
  const numbers = Array.from({ length: comments }, (_, index) => index + 1);
  const hasComments = (values: Values) => WITH_COMMENTS.has(values['result'] ?? '');
  const wasHeld = (values: Values) => values['result'] !== 'not_held';

  const fields: readonly Field[] = [
    {
      name: 'result',
      label: t('visit.result'),
      type: 'select',
      options: AUTHORITY_VISIT_RESULTS.map((value) => ({ value, label: t(`result.${value}`) })),
    },
    {
      name: 'reason',
      label: t('visit.notHeldReason'),
      type: 'area',
      isShown: (values) => values['result'] === 'not_held',
    },
    {
      name: 'authorityReference',
      label: t('visit.reference'),
      type: 'text',
      isOptional: true,
      isShown: wasHeld,
    },
    { name: 'report', label: t('visit.report'), type: 'file', isShown: wasHeld },
    ...numbers.flatMap((n): readonly Field[] => {
      const label = (words: string) => `${words} ${String(n)}`;
      const of = { isShown: hasComments, isOptional: false };
      return [
        { name: `text${n}`, label: label(t('actions.text')), type: 'area', ...of },
        {
          name: `severity${n}`,
          label: label(t('actions.severity')),
          type: 'select',
          options: AUTHORITY_ACTION_SEVERITIES.map((value) => ({
            value,
            label: t(`severity.${value}`),
          })),
          ...of,
        },
        {
          name: `company${n}`,
          label: label(t('actions.company')),
          type: 'select',
          options: companies,
          ...of,
        },
        { name: `due${n}`, label: label(t('actions.dueOn')), type: 'date', ...of },
      ];
    }),
  ];

  const actions = (values: Values): AuthorityActionInput[] =>
    hasComments(values)
      ? numbers.map((n) => ({
          text: values[`text${n}`] ?? '',
          language: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
          severity: values[`severity${n}`] as AuthorityActionInput['severity'],
          assignedOrgId: values[`company${n}`] ?? '',
          dueOn: values[`due${n}`] ?? '',
        }))
      : [];

  return (
    <FormDialog
      title={t('visit.recordResult')}
      fields={fields}
      isBusy={command.isPending || upload.isUploading}
      error={upload.error ?? command.error}
      note={
        <>
          {comments < AUTHORITY_VISIT_LIMITS.actions && (
            <button
              type="button"
              className="mt-2 inline-flex min-h-11 items-center text-accent-text underline"
              onClick={() => {
                setComments((now) => now + 1);
              }}
            >
              {t('actions.add')}
            </button>
          )}
          <UploadNote upload={upload} />
        </>
      }
      onClose={onClose}
      onSave={(values, files) => {
        const send = (reportAttachmentId?: string) => {
          command.mutate(
            {
              kind: 'result',
              inspectionId: visit.id,
              version: visit.rowVersion,
              body: {
                result: values['result'] as AuthorityVisitResult,
                actions: actions(values),
                ...(values['reason'] ? { reason: values['reason'] } : {}),
                ...(values['authorityReference']
                  ? { authorityReference: values['authorityReference'] }
                  : {}),
                ...(reportAttachmentId ? { reportAttachmentId } : {}),
              },
            },
            { onSuccess: onClose },
          );
        };
        const report = files['report'];
        if (!report) {
          send();
          return;
        }
        void upload.upload('authority_inspection', visit.id, report).then((id) => {
          if (id !== undefined) send(id);
        });
      }}
    />
  );
}
