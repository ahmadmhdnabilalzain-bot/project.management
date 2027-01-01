import type { HandoverBlocking, HandoverMeter } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Card, EmptyState, PageHeader } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { Attestations } from './attestations';
import { PageState } from './page-state';
import { ITEM_PATH } from './paths';
import { useMeter } from './queries';
import { HandoverTabs } from './tabs';
import { useCompanyName, useDay, useLocalTitle } from './text';

const COMPONENTS = ['authority', 'package', 'quality'] as const;

/** How ready the project is, and what blocks it: each thing by name, with who has to move. */
export function MeterPage() {
  const { t } = useTranslation('handover');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const meter = useMeter(useSignedInUser(), projectId);
  return (
    <>
      <PageHeader title={t('title')} />
      <HandoverTabs projectId={projectId} current="readiness" />
      <PageState title={t('title')} query={meter}>
        {meter.data && (
          <div className="flex flex-col gap-5">
            <Reading projectId={projectId} meter={meter.data} />
            <Attestations projectId={projectId} />
          </div>
        )}
      </PageState>
    </>
  );
}

function Reading({
  projectId,
  meter,
}: {
  readonly projectId: string;
  readonly meter: HandoverMeter;
}) {
  const { t } = useTranslation('handover');
  const format = useFormatters();
  const percent = format.number(meter.readinessBp / 10_000, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  return (
    <div className="flex flex-col gap-5">
      <Card title={t('readiness')}>
        <p className="text-4xl font-semibold">{percent}</p>
        <p className="text-text-muted">
          {t(`meterState.${meter.state}`)} · {t('blockingCount', { count: meter.blockingCount })}
        </p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-3">
          {COMPONENTS.map((name) => {
            const part = meter.components[name];
            return (
              <div key={name}>
                <dt className="text-sm text-text-muted">{t(`component.${name}`)}</dt>
                <dd className="font-medium">
                  {part.applicable
                    ? t('metOfTotal', {
                        met: format.number(part.met),
                        total: format.number(part.total),
                      })
                    : t('notCounted')}
                </dd>
              </div>
            );
          })}
        </dl>
        {meter.warnings.length > 0 && (
          <ul className="mt-3 list-disc ps-5 text-sm">
            {meter.warnings.map((warning) => (
              <li key={warning}>{t(`warning.${warning}`)}</li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t('whatBlocks')}>
        {meter.blocking.length === 0 ? (
          <EmptyState headingLevel={3} title={t('nothingBlocks')} description="" />
        ) : (
          byHolder(meter.blocking).map((group) => (
            <Holder key={group.key} projectId={projectId} rows={group.rows} />
          ))
        )}
        {meter.truncated && <p className="mt-2 text-sm text-text-muted">{t('listCut')}</p>}
      </Card>
    </div>
  );
}

/** The list in the order the server gives it, gathered under whoever has to move. */
function byHolder(rows: readonly HandoverBlocking[]) {
  const groups = new Map<string, HandoverBlocking[]>();
  for (const row of rows) {
    const key = `${row.heldByRole}:${row.heldBy?.organisationId ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, held]) => ({ key, rows: held }));
}

function Holder({
  projectId,
  rows,
}: {
  readonly projectId: string;
  readonly rows: readonly HandoverBlocking[];
}) {
  const { t } = useTranslation('handover');
  const companyName = useCompanyName();
  const [first] = rows;
  if (!first) return null;
  return (
    <section className="mt-2">
      <h3 className="font-semibold">
        {t(`heldBy.${first.heldByRole}`)}
        {first.heldBy !== null && (
          <>
            : <bdi>{companyName(first.heldBy)}</bdi>
          </>
        )}
      </h3>
      <ul className="divide-y divide-divider">
        {rows.map((row, index) => (
          <Blocking
            key={`${row.recordId ?? row.attestation ?? ''}-${String(index)}`}
            projectId={projectId}
            row={row}
          />
        ))}
      </ul>
    </section>
  );
}

function Blocking({
  projectId,
  row,
}: {
  readonly projectId: string;
  readonly row: HandoverBlocking;
}) {
  const { t } = useTranslation('handover');
  const titleOf = useLocalTitle();
  const day = useDay();
  const name =
    row.attestation === null
      ? (titleOf(row) ?? row.ref ?? t('untitled'))
      : t(`attestation.${row.attestation}`);
  return (
    <li className="flex flex-col gap-1 py-3">
      <span className="font-medium">
        {row.kind === 'closeout_item' && row.recordId !== null ? (
          <Link to={ITEM_PATH} params={{ projectId, itemId: row.recordId }} className="underline">
            <bdi>{name}</bdi>
          </Link>
        ) : (
          <bdi>{name}</bdi>
        )}
      </span>
      <span className="flex flex-wrap gap-x-3 text-sm text-text-muted">
        {row.ref !== null && <bdi dir="ltr">{row.ref}</bdi>}
        <span>{t(`component.${row.component}`)}</span>
        {row.dueOn !== null && <span>{t('due', { day: day(row.dueOn) })}</span>}
      </span>
    </li>
  );
}
