import type { AuthorityChoices, AuthorityRequirement } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useAuthorityCommand, type Command } from './commands';
import { Fact } from './fact';
import { FormDialog } from './form-dialog';
import { STATE_TONE, useAuthorityNames, offeredCompanies } from './names';
import { useChoices, useRequirement } from './queries';
import { DocumentEntry, documentFields, Source } from './requirement-documents';
import { UploadNote } from './upload-note';
import { useFileUpload } from './use-file-upload';

type Asking = 'file' | 'waive' | 'applies' | 'notApplies' | 'assign';

/** One requirement: what is asked, who obtains it, and what proves it. */
export function RequirementPage() {
  const { t } = useTranslation('authority');
  const projectId = useProjectId() ?? '';
  const { requirementId = '' }: { requirementId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const query = useRequirement(user, projectId, requirementId);
  const choices = useChoices(user, projectId);
  useDocumentTitle(query.data?.ref ?? t('title'));

  if (query.isPending) return <Skeleton />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
        headingLevel={1}
      />
    );
  }
  return (
    <Record key={query.data.id} row={query.data} projectId={projectId} choices={choices.data} />
  );
}

function Record({
  row,
  projectId,
  choices,
}: {
  readonly row: AuthorityRequirement;
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t, i18n } = useTranslation('authority');
  const user = useSignedInUser();
  const { company, authority, name } = useAuthorityNames(choices);
  const command = useAuthorityCommand(user, projectId);
  const upload = useFileUpload(projectId);
  const [asking, setAsking] = useState<Asking>();
  const title = (i18n.resolvedLanguage === 'ar' ? row.title.ar : null) ?? row.title.en;
  const at = { requirementId: row.id, version: row.rowVersion };

  const ask = (next: Asking) => {
    command.reset();
    upload.reset();
    setAsking(next);
  };
  const run = (next: Command) => {
    command.mutate(next, {
      onSuccess: () => {
        setAsking(undefined);
      },
    });
  };

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: `/projects/${projectId}/authorities` },
          { label: row.ref },
        ]}
        subtitle={<Badge tone={STATE_TONE[row.state]}>{t(`state.${row.state}`)}</Badge>}
        actions={
          <>
            {row.may.assignObtainer && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('assign');
                }}
              >
                {t('assign')}
              </Button>
            )}
            {row.may.answerApplicability && (
              <>
                {row.applicability !== 'applies' && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      ask('applies');
                    }}
                  >
                    {t('applies')}
                  </Button>
                )}
                {row.applicability !== 'not_applicable' && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      ask('notApplies');
                    }}
                  >
                    {t('notApplies')}
                  </Button>
                )}
              </>
            )}
            {row.may.requestWaiver && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('waive');
                }}
              >
                {t('askWaiver')}
              </Button>
            )}
            {row.may.upload && (
              <Button
                onClick={() => {
                  ask('file');
                }}
              >
                {t('fileDocument')}
              </Button>
            )}
          </>
        }
      />
      {asking === undefined && <CommandError error={command.error} />}
      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('authority')}>
          <bdi>{authority(row.authorityKey)}</bdi>
        </Fact>
        <Fact label={t('obtainedBy')}>
          <bdi>{row.obtainedByOrgId ? company(row.obtainedByOrgId) : t('unassigned')}</bdi>
        </Fact>
        <Fact label={t('rule')}>
          <Source source={row.source} />
        </Fact>
        {row.applicabilityReason && (
          <Fact label={t('applicabilityReason')}>
            <bdi>{row.applicabilityReason}</bdi>
          </Fact>
        )}
        {row.waiverReason && (
          <Fact label={t('waiverReason')}>
            <bdi>{row.waiverReason}</bdi>
          </Fact>
        )}
      </dl>
      {row.waiverPending && <p className="mb-3">{t('waiverPending')}</p>}
      {row.waiverStep && (
        <div className="mb-6 flex flex-wrap gap-2">
          {(['approved', 'rejected'] as const).map((outcome) => (
            <Button
              key={outcome}
              variant={outcome === 'approved' ? 'primary' : 'secondary'}
              disabled={command.isPending}
              onClick={() => {
                if (row.waiverStep === null) return;
                const { stepId, rowVersion } = row.waiverStep;
                run({ kind: 'decide', stepId, version: rowVersion, outcome });
              }}
            >
              {t(outcome === 'approved' ? 'approveWaiver' : 'rejectWaiver')}
            </Button>
          ))}
        </div>
      )}
      <Card title={t('documents')}>
        {row.currentDocument === null && <p className="text-text-muted">{t('noDocument')}</p>}
        {row.documentInForce && row.documentInForce.id !== row.currentDocument?.id && (
          <DocumentEntry label={t('inForce')} document={row.documentInForce} />
        )}
        {row.currentDocument && (
          <DocumentEntry
            label={t(row.documentInForce?.id === row.currentDocument.id ? 'inForce' : 'latest')}
            document={row.currentDocument}
          />
        )}
        {row.may.accept && (
          <Button
            className="mt-3"
            disabled={command.isPending}
            onClick={() => {
              run({ kind: 'accept', ...at });
            }}
          >
            {t('accept')}
          </Button>
        )}
      </Card>

      {asking === 'file' && (
        <FormDialog
          title={t('fileDocument')}
          fields={documentFields(t, row)}
          isBusy={command.isPending || upload.isUploading}
          error={upload.error ?? command.error}
          note={<UploadNote upload={upload} />}
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={(values, files) => {
            const file = files['file'];
            if (!file) return;
            void upload.upload('authority_requirement', row.id, file).then((attachmentId) => {
              if (attachmentId === undefined) return;
              const { referenceNo = '', issueDate = '', expiryDate, noExpiryReason } = values;
              run({
                kind: 'file',
                ...at,
                body: {
                  referenceNo,
                  issueDate,
                  attachmentId,
                  ...(expiryDate ? { expiryDate } : { noExpiryReason: noExpiryReason ?? '' }),
                  ...(values['correctionReason']
                    ? { correctionReason: values['correctionReason'] }
                    : {}),
                },
              });
            });
          }}
        />
      )}
      {(asking === 'waive' || asking === 'applies' || asking === 'notApplies') && (
        <FormDialog
          title={t(asking === 'waive' ? 'askWaiver' : asking)}
          fields={[
            {
              name: 'reason',
              label: t('reason'),
              type: 'area',
              isOptional: asking === 'applies',
            },
          ]}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={({ reason = '' }) => {
            if (asking === 'waive') run({ kind: 'waive', ...at, reason });
            else if (asking === 'notApplies') {
              const body = {
                applicability: 'not_applicable' as const,
                applicabilityReason: reason,
              };
              run({ kind: 'patch', ...at, body });
            } else {
              const body = {
                applicability: 'applies' as const,
                ...(reason ? { applicabilityReason: reason } : {}),
              };
              run({ kind: 'patch', ...at, body });
            }
          }}
        />
      )}
      {asking === 'assign' && choices && (
        <FormDialog
          title={t('assign')}
          fields={[
            {
              name: 'obtainedByOrgId',
              label: t('company'),
              type: 'select',
              options: offeredCompanies(choices).map((one) => ({
                value: one.id,
                label: name(one),
              })),
              initial: row.obtainedByOrgId ?? '',
            },
            { name: 'obtainedByReason', label: t('reason'), type: 'area' },
          ]}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={({ obtainedByOrgId = '', obtainedByReason = '' }) => {
            run({ kind: 'patch', ...at, body: { obtainedByOrgId, obtainedByReason } });
          }}
        />
      )}
    </>
  );
}
