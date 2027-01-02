/** The sheet of one drawing revision with what the caller's company measured on it. */
import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, PageHeader, Skeleton } from '../../../components/ui';
import { NotFoundPage } from '../../../routes/not-found-page';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useProjectId } from '../../../shell/use-project-id';
import { useSignedInUser } from '../../auth/session-context';
import { useDrawing } from '../../document-control/drawing-queries';
import { SheetPanel } from '../../document-control/sheet-panel';
import { REGISTER_PATH } from '../paths';
import { MeasurementDialog } from './measurement-dialog';
import { MeasureList } from './measure-list';
import { useSheetMeasures } from './measure-queries';
import { ScaleDialog } from './scale-dialog';
import { useMeasure } from './use-measure';

export function MeasurePage() {
  const projectId = useProjectId() ?? '';
  const { drawingId = '', revisionId = '' }: { drawingId?: string; revisionId?: string } =
    useParams({ strict: false });
  const user = useSignedInUser();
  const drawing = useDrawing(user, projectId, drawingId);
  const revision = drawing.data?.revisions.find((each) => each.id === revisionId);
  const { t } = useTranslation('boq');

  if (drawing.data && revision) {
    return (
      <Sheet key={revision.id} projectId={projectId} drawing={drawing.data} revision={revision} />
    );
  }
  // A revision the company does not hold is not there.
  if (drawing.data) return <NotFoundPage />;
  if (drawing.error) {
    return (
      <ErrorState
        title={t('measure.failed')}
        error={drawing.error}
        onRetry={() => void drawing.refetch()}
      />
    );
  }
  return <Skeleton />;
}

function Sheet({
  projectId,
  drawing,
  revision,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly revision: DrawingRevision;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const title = t('measure.title', { ref: drawing.ref, code: revision.code });
  useDocumentTitle(title);
  const [page, setPage] = useState(1);
  const sheet = { scope: user, projectId, drawingId: drawing.id, revisionId: revision.id };
  const query = useSheetMeasures(sheet, page);
  const measure = useMeasure(sheet, page, query.data, setPage);

  return (
    <>
      <Link
        to={REGISTER_PATH}
        params={{ projectId }}
        className="inline-flex min-h-6 items-center text-sm text-accent-text underline max-md:min-h-11"
      >
        {t('title')}
      </Link>
      <PageHeader title={title} />
      {query.error && (
        <ErrorState
          title={t('measure.failed')}
          error={query.error}
          onRetry={() => void query.refetch()}
          className="mb-4"
        />
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0">
          <SheetPanel
            projectId={projectId}
            drawing={drawing}
            revision={revision}
            layer={measure.layer}
          />
        </div>
        <MeasureList measure={measure} />
      </div>
      {measure.asking?.kind === 'scale' && <ScaleDialog measure={measure} />}
      {measure.asking?.kind === 'save' && measure.draft && measure.draft.tool !== 'scale' && (
        <MeasurementDialog measure={measure} kind={measure.draft.tool} />
      )}
      {measure.asking?.kind === 'edit' && (
        <MeasurementDialog
          key={measure.asking.measurement.id}
          measure={measure}
          kind={measure.asking.measurement.kind}
          measurement={measure.asking.measurement}
        />
      )}
    </>
  );
}
