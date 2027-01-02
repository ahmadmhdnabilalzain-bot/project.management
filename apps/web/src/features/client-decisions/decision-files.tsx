import { type AttachmentResponse, type DecisionDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Heading, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import { CommandError } from '../submittals/command-error';
import { useRevisionFiles, useWatchChecks } from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';
import { useBilingual } from './decision-text';
import { DECISION_RECORD_TYPE, useDecisionPart } from './queries';
import { Attach, Upload } from './decision-upload';

const isStillComing = (file: Pick<AttachmentResponse, 'status'>) =>
  file.status === 'pending_upload' || file.status === 'quarantined';

/** The pictures, data sheets and other files of a decision. */
export function DecisionFiles({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const pick = useBilingual();
  const files = useRevisionFiles(user, projectId, decision.id, DECISION_RECORD_TYPE);
  useWatchChecks(user, projectId, decision.id, DECISION_RECORD_TYPE);
  const part = useDecisionPart(user, projectId, decision);
  const [shown, setShown] = useState<AttachmentResponse>();
  const canEdit = decision.actions.includes('edit');
  const placed = new Map(decision.files.map((file) => [file.attachmentId, file]));
  // A file nobody gave a role is not part of the decision; only its uploader is told of it.
  const list = (files.data ?? []).filter((file) => canEdit || placed.has(file.id));
  const optionName = (optionId: string | null) => {
    const option = decision.options.find((candidate) => candidate.id === optionId);
    return option === undefined ? null : pick(option.labelEn, option.labelAr);
  };

  return (
    <Card className="flex flex-col items-start gap-3">
      <Heading level={2} className="text-lg">
        {t('files')}
      </Heading>
      {part.error && <CommandError error={part.error} />}
      {files.error && !files.data ? (
        isRefusal(files.error) ? (
          <p className="text-text-muted">{t('noFiles')}</p>
        ) : (
          <ErrorState
            title={t('errorTitle')}
            error={files.error}
            onRetry={() => void files.refetch()}
            headingLevel={3}
          />
        )
      ) : !files.data ? (
        <Skeleton />
      ) : list.length === 0 ? (
        <p className="text-text-muted">{t('noFiles')}</p>
      ) : (
        <ul className="flex w-full flex-col divide-y divide-divider">
          {list.map((file) => {
            const role = placed.get(file.id);
            const option = role === undefined ? null : optionName(role.optionId);
            return (
              <li key={file.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                <p className="text-sm break-all">
                  <bdi>{file.filename}</bdi>
                </p>
                <p className="text-sm text-text-muted">
                  {role === undefined ? t('notOnDecision') : t(`role.${role.role}`)}
                  {option !== null && (
                    <>
                      {' · '}
                      <bdi>{option}</bdi>
                    </>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {file.status === 'clean' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-pressed={shown?.id === file.id}
                      aria-label={t('openNamed', { name: file.filename })}
                      onClick={() => {
                        setShown(shown?.id === file.id ? undefined : file);
                      }}
                    >
                      {t('open')}
                    </Button>
                  ) : (
                    <Badge tone={isStillComing(file) ? 'info' : 'danger'}>
                      {t(isStillComing(file) ? 'checking' : 'refusedFile')}
                    </Badge>
                  )}
                  {canEdit && role !== undefined && (
                    <Button
                      variant="secondary"
                      size="sm"
                      isLoading={part.isPending}
                      aria-label={t('removeFileNamed', { name: file.filename })}
                      onClick={() => {
                        part.mutate({ change: 'removeFile', fileId: role.id });
                      }}
                    >
                      {t('remove')}
                    </Button>
                  )}
                </div>
                {canEdit && role === undefined && (
                  <Attach
                    filename={file.filename}
                    isPending={part.isPending}
                    onAttach={() => {
                      part.mutate({
                        change: 'addFile',
                        body: {
                          attachmentId: file.id,
                          role: 'decision_support',
                          containsPrices: false,
                        },
                      });
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {shown && <FileView projectId={projectId} file={shown} />}
      {canEdit && <Upload projectId={projectId} decision={decision} />}
    </Card>
  );
}
