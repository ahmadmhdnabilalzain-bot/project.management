import type { DrawingDetail } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Card, Heading } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDrawingText } from './drawing-text';
import { revisionState, revisionTone } from './revision-state';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';

/** The current revision leads; the rest keep the server's order, newest first. */
function currentFirst(drawing: DrawingDetail) {
  const rank = (id: string) => (id === drawing.currentRevision?.id ? 0 : 1);
  return [...drawing.revisions].sort((a, b) => rank(a.id) - rank(b.id));
}

export function Revisions({
  projectId,
  drawing,
  shownId,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly shownId: string | undefined;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('drawing.revisions')}
      </Heading>
      {/* The same frame and inner margins as the details card below. */}
      <ol className="overflow-hidden rounded-card border border-card-line bg-surface shadow-elev-1">
        {currentFirst(drawing).map((revision) => {
          const date = revision.publishedAt ?? revision.issuedAt;
          return (
            <li key={revision.id} className="border-b border-divider last:border-b-0">
              {/* The router may set its own aria-current value, so the style takes any. */}
              <Link
                to={DRAWING_PATH}
                params={{ projectId, drawingId: drawing.id }}
                search={{ rev: revision.id }}
                aria-current={revision.id === shownId ? 'true' : undefined}
                className="flex flex-col gap-1 px-4 py-3 -outline-offset-2 md:px-6 hover:bg-surface-2 aria-[current]:bg-surface-2"
              >
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    <bdi>{revision.code}</bdi>
                  </span>
                  {drawing.status === 'void' ? (
                    <Badge>{t('register.void')}</Badge>
                  ) : (
                    <Badge tone={revisionTone(revision, drawing.contractRevisionPending)}>
                      {t(`state.${revisionState(revision, drawing.contractRevisionPending)}`)}
                    </Badge>
                  )}
                </span>
                {/* The reason says in words what the status code abbreviates. */}
                <span>
                  <bdi>{revision.reasonForIssue || revision.statusCode}</bdi>
                </span>
                {revision.statusCode === 'IFT' && (
                  <span className="text-sm text-text-muted">{t('drawing.forTender')}</span>
                )}
                {(revision.sheetNumber ?? revision.sheetRevision) !== null && (
                  <span className="text-sm text-text-muted">
                    {t('register.onSheet')}{' '}
                    <bdi dir="ltr">
                      {[revision.sheetNumber, revision.sheetRevision].filter(Boolean).join(' · ')}
                    </bdi>
                  </span>
                )}
                {(revision.container === 'wip' || revision.container === 'shared') && (
                  <span className="text-sm text-text-muted">
                    {t(`drawing.${revision.container}`)}
                  </span>
                )}
                <span className="text-sm text-text-muted">
                  <bdi>{drawing.originatorName}</bdi>
                  {date !== null && (
                    <>
                      {' '}
                      {/* A separator stays with what follows it. */}
                      <span className="whitespace-nowrap">· {format.date(new Date(date))}</span>
                    </>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function Details({ drawing }: { readonly drawing: DrawingDetail }) {
  const { t } = useTranslation('document-control');
  const text = useDrawingText();
  const format = useFormatters();
  const headingId = useId();
  const rows: readonly (readonly [string, string])[] = [
    [t('column.discipline'), text.discipline(drawing.disciplineCode)],
    [t('column.type'), text.type(drawing.drawingType)],
    [t('column.originator'), drawing.originatorName],
    ...(drawing.phase === null ? [] : [[t('drawing.phase'), drawing.phase] as const]),
    ...(drawing.constructionIssue === null
      ? []
      : [
          [
            t('construction.history'),
            [format.date(new Date(drawing.constructionIssue.at)), drawing.constructionIssue.byName]
              .filter(Boolean)
              .join(' · '),
          ] as const,
        ]),
    [t('column.updated'), format.date(new Date(drawing.updatedAt))],
  ];
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('drawing.details')}
      </Heading>
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd>
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}
