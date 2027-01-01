import { createTocRoute } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, PageHeader } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, useCommand } from './commands';
import { PageState } from './page-state';
import { CERTIFICATE_PATH } from './paths';
import { useCertificates } from './queries';
import { HandoverTabs } from './tabs';
import { CertificateStatusBadge, useCompanyName } from './text';

export function CertificatesPage() {
  const { t } = useTranslation('handover');
  useDocumentTitle(t('certificatesTitle'));
  const projectId = useProjectId() ?? '';
  const list = useCertificates(useSignedInUser(), projectId);
  const companyName = useCompanyName();
  const can = useCan();
  const command = useCommand(projectId);
  // One certificate is under way at a time; the server refuses a second.
  const mayDraft =
    can('toc:create') && list.data?.data.every(({ status }) => status === 'withdrawn') === true;
  const draft = () => {
    command.mutate(async (client, key) =>
      client.call(createTocRoute, {
        params: { projectId },
        body: {},
        idempotencyKey: key(['draft', list.data?.data.length]),
      }),
    );
  };
  return (
    <>
      <PageHeader
        title={t('certificatesTitle')}
        {...(mayDraft
          ? {
              actions: (
                <Button isLoading={command.isPending} onClick={draft}>
                  {t('draftCertificate')}
                </Button>
              ),
            }
          : {})}
      />
      <HandoverTabs projectId={projectId} current="certificates" />
      <CommandError error={command.error} />
      <PageState title={t('certificatesTitle')} query={list}>
        {list.data?.data.length === 0 && (
          <EmptyState
            headingLevel={2}
            title={t('noCertificatesTitle')}
            description={t('noCertificatesBody')}
          />
        )}
        <ul className="divide-y divide-divider">
          {list.data?.data.map((toc) => (
            <li key={toc.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="flex flex-col">
                <Link
                  to={CERTIFICATE_PATH}
                  params={{ projectId, tocId: toc.id }}
                  className="font-medium underline"
                >
                  <bdi dir="ltr">{toc.ref}</bdi>
                </Link>
                <bdi className="text-sm text-text-muted">{companyName(toc.requestedBy)}</bdi>
              </span>
              <CertificateStatusBadge status={toc.status} />
            </li>
          ))}
        </ul>
      </PageState>
    </>
  );
}
