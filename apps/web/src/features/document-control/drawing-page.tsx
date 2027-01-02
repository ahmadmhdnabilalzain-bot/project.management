import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { Fragment } from 'react';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, Button, buttonStyles, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawing, useDrawingFile, useRefusedFile } from './drawing-queries';
import { Details, Revisions } from './drawing-side';
import { PrintAction } from './print-action';
import { ConversionPanel } from './conversion-panel';
import { DrawingActions } from './drawing-actions';
import { LateCompanies } from './late-companies';
import { useConversion } from './use-conversion';
import { useDrawingText } from './drawing-text';
import { combineLayers } from './combine-layers';
import { NotesCard } from './notes/notes-card';
import { NotesProvider } from './notes/notes-provider';
import { NotedSheet } from './noted-sheet';
import { PinsCard } from './pins/pins-card';
import { usePins } from './pins/use-pins';
import { StampsCard } from './stamps/stamps-card';
import { useStamps } from './stamps/use-stamps';
import { revisionState, revisionTone } from './revision-state';
import { DOWNLOAD_PERMISSION, isRefusal, refusalKey, saveFile } from './file-access';
import { Statement } from './sheet-statement';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';
/** The strip that says not to build from what is on screen. */
const WARNING =
  'flex flex-wrap items-center justify-between gap-3 rounded-card border border-critical-line bg-critical-tint p-4 font-medium text-critical';

/** One drawing: whether what you see is current, and its revisions. */
export function DrawingPage() {
  const projectId = useProjectId() ?? '';
  const { drawingId = '' }: { drawingId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useDrawing(user, projectId, drawingId);
  const { t } = useTranslation('document-control');

  if (data) return <Drawing projectId={projectId} drawing={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('drawing.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

/** The one the address asks for, else the published one, else the newest. */
function shownRevision(drawing: DrawingDetail, asked: unknown): DrawingRevision | undefined {
  const byId = (id: unknown) => drawing.revisions.find((revision) => revision.id === id);
  return byId(asked) ?? byId(drawing.currentRevision?.id) ?? drawing.revisions[0];
}

function Drawing({
  projectId,
  drawing,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
}) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const text = useDrawingText();
  const search: { rev?: unknown } = useSearch({ strict: false });
  const revision = shownRevision(drawing, search.rev);
  const user = useSignedInUser();
  const { conversion, confirm, refetch } = useConversion(user, projectId, drawing.id, revision?.id);
  const refused = useRefusedFile(user, projectId, drawing, revision);
  // A refused upload with no checked file under it: nothing here can be shown or handed out.
  const lacksFile = refused !== undefined && refused.fileLeft !== 'ready';
  // Until the PDF exists there is no sheet to show: the file is still the drawing itself.
  const isUnmade = conversion !== null && conversion.status !== 'ready';
  const pins = usePins({
    scope: user,
    projectId,
    drawing,
    revision: isUnmade ? undefined : revision,
  });
  const stamps = useStamps({
    scope: user,
    projectId,
    drawingId: drawing.id,
    revision: isUnmade ? undefined : revision,
  });
  // The register is open to the whole project; a revision is open only to those it was granted to.
  const current = drawing.currentRevision;
  const isListed = (id: unknown) => drawing.revisions.some((entry) => entry.id === id);
  const canOpenCurrent = current !== null && isListed(current.id);
  const askedIsClosed = search.rev !== undefined && !isListed(search.rev);
  // One message, and what to do about it.
  const originator = drawing.originatorName;
  const closedMessage = askedIsClosed
    ? t('drawing.askedNotOpen', { originator })
    : drawing.publishedRevisionWithheld
      ? t('drawing.publishedWithheld')
      : current && !canOpenCurrent
        ? t('drawing.currentNotOpen', { code: current.code, originator })
        : drawing.revisions.length === 0
          ? t('drawing.noRevisions', { originator })
          : undefined;
  const title = text.title(drawing);
  useDocumentTitle(title);
  const isVoid = drawing.status === 'void';

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('register.title'), to: `/projects/${projectId}/document-control` },
        ]}
        subtitle={
          <p className="flex flex-wrap items-center gap-3">
            <bdi className="text-lg font-semibold">{drawing.ref}</bdi>
            {revision?.sheetNumber && (
              <span className="text-text-muted">
                {t('register.onSheet')} <bdi dir="ltr">{revision.sheetNumber}</bdi>
              </span>
            )}
            {/* With a revision withheld and none to show, "not published" would be untrue. */}
            {isVoid ? (
              <Badge>{t('register.void')}</Badge>
            ) : (
              (revision !== undefined || !drawing.publishedRevisionWithheld) && (
                <StateBadge
                  revision={revision}
                  currentCode={current?.code}
                  contractPending={drawing.contractRevisionPending}
                />
              )
            )}
          </p>
        }
        {...(revision === undefined || lacksFile
          ? {}
          : {
              actions: (
                // What one revision's download said is not said of another.
                <Fragment key={revision.id}>
                  <Download projectId={projectId} drawingId={drawing.id} revision={revision} />
                  {can(DOWNLOAD_PERMISSION) && (
                    <PrintAction projectId={projectId} drawingId={drawing.id} revision={revision} />
                  )}
                </Fragment>
              ),
            })}
      />
      {closedMessage && revision && <Note>{closedMessage}</Note>}
      {isVoid && (
        <div role="alert" className={`mb-4 ${WARNING}`}>
          <p>{t('drawing.void')}</p>
        </div>
      )}
      {!isVoid && drawing.contractRevisionPending && (
        <div role="alert" className={`mb-4 ${WARNING}`}>
          <p>{t('construction.pending')}</p>
        </div>
      )}
      {!isVoid && revision?.container === 'archived' && (
        <NotCurrentWarning
          projectId={projectId}
          drawing={drawing}
          revision={revision}
          canOpenCurrent={canOpenCurrent}
        />
      )}
      <LateCompanies projectId={projectId} drawing={drawing} />
      <DrawingActions
        key={revision?.id ?? 'none'}
        projectId={projectId}
        drawing={drawing}
        revision={revision}
      />
      {/* The PDF beside what is said of it, so the two are compared in one look. On a narrow
          screen what is said comes first: it is not to be missed below the sheet. */}
      {/* Not keyed by the revision: that would remount the list the person chooses from and lose
          their place. The provider starts its own state again when the revision changes. */}
      <NotesProvider
        projectId={projectId}
        drawingId={drawing.id}
        revisionId={revision?.id ?? ''}
        isOffered={revision !== undefined && !isUnmade && revision.container !== 'wip'}
      >
        <div
          className={`grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start ${conversion ? 'lg:grid-rows-[auto_1fr]' : ''}`}
        >
          {conversion && (
            <div className="min-w-0 lg:col-start-2 lg:row-start-1">
              <ConversionPanel
                conversion={conversion}
                confirm={confirm}
                onCheckAgain={() => void refetch()}
              />
            </div>
          )}
          <div
            className={`min-w-0 ${conversion ? 'lg:col-start-1 lg:row-span-2 lg:row-start-1' : ''}`}
          >
            {revision && !isUnmade && !lacksFile ? (
              <NotedSheet
                // A revision superseded while open starts afresh: its unmarked sheet must go.
                key={`${revision.id}:${revision.container}`}
                projectId={projectId}
                drawing={drawing}
                revision={revision}
                layer={combineLayers(stamps.layer, pins.layer)}
              />
            ) : (
              // One message, with who to ask, where the sheet would be.
              <Statement>
                {isUnmade
                  ? t('conversion.noSheet')
                  : lacksFile
                    ? t(refused.fileLeft === 'none' ? 'refused.noFile' : 'refused.waiting')
                    : (closedMessage ?? t('viewer.nothing'))}
              </Statement>
            )}
          </div>
          <div className="flex flex-col gap-4">
            {drawing.revisions.length > 0 && (
              <Revisions projectId={projectId} drawing={drawing} shownId={revision?.id} />
            )}
            <NotesCard />
            <StampsCard stamps={stamps} isBusy={pins.isPlacing} />
            <PinsCard pins={stamps.isPlacing ? { ...pins, mayAdd: false } : pins} />
            <Details drawing={drawing} />
          </div>
        </div>
      </NotesProvider>
    </>
  );
}

/** A refusal is how the project works, not a failure: it is stated, not alarmed. */
function Note({ children }: { readonly children: string }) {
  return (
    <p role="status" className="mb-4 rounded-card border border-info-line bg-info-tint p-4">
      {children}
    </p>
  );
}

/** The one format for a revision and its state, as on the register. */
function StateBadge({
  revision,
  currentCode,
  contractPending,
}: {
  readonly revision: DrawingRevision | undefined;
  readonly currentCode: string | undefined;
  readonly contractPending: boolean;
}) {
  const { t } = useTranslation('document-control');
  const code = revision?.code ?? currentCode;
  if (code === undefined) return <Badge>{t('register.notPublished')}</Badge>;
  // With no revision to show, the code is the current one's.
  const withheld = contractPending ? 'preliminary' : 'current';
  const state = revision ? revisionState(revision, contractPending) : withheld;
  const withheldTone = contractPending ? 'warning' : 'success';
  const tone = revision ? revisionTone(revision, contractPending) : withheldTone;
  return (
    <Badge tone={tone}>
      {/* One text node with one separator: the badge spaces its children apart. */}
      <span>
        <bdi>{code}</bdi> · {t(`state.${state}`)}
      </span>
    </Badge>
  );
}

function NotCurrentWarning({
  projectId,
  drawing,
  revision,
  canOpenCurrent,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly revision: DrawingRevision;
  readonly canOpenCurrent: boolean;
}) {
  const { t } = useTranslation('document-control');
  const current = drawing.currentRevision;
  return (
    <div role="alert" className={`mb-4 ${WARNING}`}>
      <p>
        {current && revision.archiveReason === 'superseded'
          ? t('drawing.superseded', { code: current.code })
          : t('drawing.notCurrent')}
      </p>
      {current && canOpenCurrent && (
        <Link
          to={DRAWING_PATH}
          params={{ projectId, drawingId: drawing.id }}
          className={buttonStyles('secondary', 'sm')}
        >
          {t('drawing.openCurrent', { code: current.code })}
        </Link>
      )}
    </div>
  );
}

function Download({
  projectId,
  drawingId,
  revision,
}: {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revision: DrawingRevision;
}) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const file = useDrawingFile(projectId, drawingId);
  if (!can(DOWNLOAD_PERMISSION)) return null;
  const isRefused = isRefusal(file.error);

  const download = () => {
    file.mutate(revision.id, {
      onSuccess: saveFile,
    });
  };

  return (
    <>
      <Button variant="secondary" isLoading={file.isPending} onClick={download}>
        {revision.container === 'archived'
          ? t('drawing.downloadMarked')
          : t('drawing.download', { code: revision.code })}
      </Button>
      {isRefused && <Note>{t(refusalKey(revision))}</Note>}
      {file.error && !isRefused && (
        <ErrorState title={t('drawing.downloadFailed')} error={file.error} />
      )}
    </>
  );
}
