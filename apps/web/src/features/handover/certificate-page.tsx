import type { TocDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Card, PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useFormatters } from '../../i18n/use-formatters';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CertificateActions } from './certificate-actions';
import { Facts } from './facts';
import { PageState } from './page-state';
import { CERTIFICATES_PATH, inProject, ITEM_PATH } from './paths';
import { useCertificate } from './queries';
import { CertificateStatusBadge, ItemStatusBadge, useCompanyName, useDay } from './text';

export function CertificatePage() {
  const { t } = useTranslation('handover');
  const projectId = useProjectId() ?? '';
  const { tocId = '' }: { tocId?: string } = useParams({ strict: false });
  const toc = useCertificate(useSignedInUser(), projectId, tocId);
  const title = toc.data?.ref ?? t('certificate');
  useDocumentTitle(title);
  return (
    <PageState title={t('certificate')} query={toc}>
      {toc.data && (
        <>
          <PageHeader
            title={title}
            breadcrumbs={[
              { label: t('certificatesTitle'), to: inProject(CERTIFICATES_PATH, projectId) },
              { label: title },
            ]}
            subtitle={<CertificateStatusBadge status={toc.data.status} />}
          />
          <div className="mb-5 flex flex-col gap-5">
            <CertificateActions projectId={projectId} toc={toc.data} />
          </div>
          <Record projectId={projectId} toc={toc.data} />
        </>
      )}
    </PageState>
  );
}

function Record({ projectId, toc }: { readonly projectId: string; readonly toc: TocDetail }) {
  const { t } = useTranslation('handover');
  const companyName = useCompanyName();
  const day = useDay();
  const format = useFormatters();
  const dated = toc.completionDate === null ? t('noDate') : day(toc.completionDate);
  const completion =
    toc.completionCorrectedAt === null
      ? dated
      : `${dated} · ${t('correctedOn', { day: format.date(new Date(toc.completionCorrectedAt)) })}`;
  return (
    <div className="flex flex-col gap-5">
      <Facts
        rows={[
          [t('field.requestedBy'), companyName(toc.requestedBy)],
          [t('field.issuer'), toc.issuer === null ? t('notYetKnown') : companyName(toc.issuer)],
          [t('field.completionDate'), completion],
          [
            t('field.certifiedBy'),
            toc.certifiedBy === null ? t('notCertified') : companyName(toc.certifiedBy),
          ],
        ]}
      />
      {toc.conditions !== null && (
        <Card title={t('conditions')}>
          <p>
            <bdi>{toc.conditions}</bdi>
          </p>
        </Card>
      )}
      <Card title={t('outstanding')}>
        {toc.outstanding.length === 0 ? (
          <p className="text-text-muted">{t('nothingOutstanding')}</p>
        ) : (
          <ul className="divide-y divide-divider">
            {toc.outstanding.map((one) => (
              <li
                key={one.recordId}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <Link
                  to={ITEM_PATH}
                  params={{ projectId, itemId: one.recordId }}
                  className="underline"
                >
                  <bdi dir="ltr">{one.ref}</bdi>
                </Link>
                <bdi className="text-sm text-text-muted">{companyName(one.owner)}</bdi>
                <ItemStatusBadge status={one.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
