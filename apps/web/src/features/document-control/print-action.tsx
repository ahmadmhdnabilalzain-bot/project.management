import type { DrawingRevision } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { paperOf } from './paper';
import { type PrintCopy, usePrint } from './use-print';

/** Prints a controlled copy, and says what to choose in the print window. */
export function PrintAction({
  projectId,
  drawingId,
  revision,
}: {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revision: DrawingRevision;
}) {
  const { t } = useTranslation('document-control');
  const print = usePrint(projectId, drawingId);
  // Only an issued revision has a controlled copy.
  if (revision.container !== 'published' && revision.container !== 'archived') return null;
  return (
    <>
      <Button
        variant="secondary"
        isLoading={print.isPending}
        onClick={() => {
          print.mutate(revision.id);
        }}
      >
        {t('drawing.print', { code: revision.code })}
      </Button>
      {print.data && <Instructions copy={print.data} />}
      {print.error && <ErrorState title={t('drawing.printFailed')} error={print.error} />}
    </>
  );
}

function Instructions({ copy }: { readonly copy: PrintCopy }) {
  const { t } = useTranslation('document-control');
  const paper = paperOf(copy.sheetMm);
  const size = paper
    ? `${paper.name} ${t(paper.landscape ? 'drawing.landscape' : 'drawing.portrait')}`
    : `${(copy.sheetMm ?? '').replace('x', ' × ')} ${t('drawing.millimetres')}`;
  return (
    <div role="status" className="rounded-card border border-info-line bg-info-tint p-4">
      <p>{t('drawing.printPaper', { paper: size })}</p>
      {copy.hasStrip && <p>{t('drawing.printStrip')}</p>}
      <a className="underline" href={copy.url} target="_blank" rel="noreferrer">
        {t('drawing.printOpen')}
      </a>
    </div>
  );
}
