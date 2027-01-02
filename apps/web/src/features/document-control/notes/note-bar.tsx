/** Above the sheet: whose colour, whether the server has the notes, and sharing them. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../../components/ui';
import { COLOUR } from '../../submittals/markup/shapes';
import { SaveState } from '../../submittals/markup/toolbar';
import { NotAllSavedError, type Notes } from './notes-provider';

export function NoteBar({ notes }: { readonly notes: Notes }) {
  const { t } = useTranslation('document-control');
  const [isAsking, setAsking] = useState(false);
  const { mine, host, share } = notes;
  if (!mine?.store) return null;
  const canDraw = host.canDraw(mine.fileId);
  const hasMarks = (mine.draft?.annotations.length ?? 0) > 0;
  const close = () => {
    setAsking(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-divider px-3 py-1">
      {canDraw && (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <span
            aria-hidden="true"
            className="size-3 rounded-full"
            style={{ backgroundColor: COLOUR[mine.colour] }}
          />
          {t('notes.yourColour')}
        </p>
      )}
      <SaveState file={mine} closedText={t('notes.closed')} />
      {canDraw && hasMarks && (
        <Button
          size="sm"
          variant="secondary"
          isLoading={share.isPending}
          onClick={() => {
            share.reset();
            setAsking(true);
          }}
        >
          {t('notes.share')}
        </Button>
      )}
      {share.isPending && (
        <p role="status" className="w-full text-sm font-medium text-attention">
          {t('notes.sharing')}
        </p>
      )}
      {host.isFull(mine.fileId, host.tool) && canDraw && (
        <p role="alert" className="w-full text-sm font-medium text-attention">
          {t('markup.full')}
        </p>
      )}
      {share.error &&
        (share.error instanceof NotAllSavedError ? (
          <p role="alert" className="w-full text-sm font-medium text-attention">
            {t('notes.saveFirst')}
          </p>
        ) : (
          <ErrorState title={t('notes.shareFailed')} error={share.error} headingLevel={3} />
        ))}
      <Dialog
        isOpen={isAsking}
        onClose={close}
        title={t('notes.shareTitle')}
        description={t('notes.shareBody')}
        footer={
          <>
            <Button variant="secondary" data-autofocus onClick={close}>
              {t('notes.cancel')}
            </Button>
            <Button
              onClick={() => {
                close();
                share.mutate(undefined);
              }}
            >
              {t('notes.shareConfirm')}
            </Button>
          </>
        }
      />
    </div>
  );
}
