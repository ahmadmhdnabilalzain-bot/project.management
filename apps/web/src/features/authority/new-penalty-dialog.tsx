import {
  AUTHORITY_PENALTY_KINDS,
  type AuthorityChoices,
  type AuthorityPenaltyCreate,
  type AuthorityVisitDetail,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import type { AuthorityMutation } from './commands';
import { FormDialog } from './form-dialog';
import { useAuthorityNames, offeredCompanies } from './names';
import { UploadNote } from './upload-note';
import { useFileUpload } from './use-file-upload';

export function NewPenaltyDialog({
  visit,
  command,
  projectId,
  choices,
  onClose,
}: {
  readonly visit: AuthorityVisitDetail;
  readonly command: AuthorityMutation;
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('authority');
  const { name } = useAuthorityNames(choices);
  const upload = useFileUpload(projectId);
  const companies = offeredCompanies(choices).map((one) => ({ value: one.id, label: name(one) }));
  return (
    <FormDialog
      title={t('penalties.new')}
      fields={[
        {
          name: 'kind',
          label: t('penalties.kind'),
          type: 'select',
          options: AUTHORITY_PENALTY_KINDS.map((value) => ({
            value,
            label: t(`penaltyKind.${value}`),
          })),
        },
        { name: 'issuedOn', label: t('penalties.issuedOn'), type: 'date' },
        {
          name: 'issuedToOrgId',
          label: t('penalties.issuedTo'),
          type: 'select',
          options: companies,
        },
        {
          name: 'responsibleOrgId',
          label: t('penalties.responsible'),
          type: 'select',
          options: companies,
        },
        { name: 'cause', label: t('penalties.cause'), type: 'area' },
        { name: 'notice', label: t('penalties.notice'), type: 'file' },
      ]}
      isBusy={command.isPending || upload.isUploading}
      error={upload.error ?? command.error}
      note={<UploadNote upload={upload} />}
      onClose={onClose}
      onSave={(values, files) => {
        const notice = files['notice'];
        if (!notice) return;
        // The server takes a notice only once it has passed the virus check.
        void upload
          .upload('authority_penalty_notice', visit.id, notice, { needsScan: true })
          .then((noticeAttachmentId) => {
            if (noticeAttachmentId === undefined) return;
            command.mutate(
              {
                kind: 'penalty',
                inspectionId: visit.id,
                body: {
                  kind: values['kind'] as AuthorityPenaltyCreate['kind'],
                  issuedOn: values['issuedOn'] ?? '',
                  issuedToOrgId: values['issuedToOrgId'] ?? '',
                  responsibleOrgId: values['responsibleOrgId'] ?? '',
                  cause: values['cause'] ?? '',
                  noticeAttachmentId,
                },
              },
              { onSuccess: onClose },
            );
          });
      }}
    />
  );
}
