/** Beside the sheet: every layer of notes that may be seen, with its words, and deleting. */
import type { DrawingNoteLayer, MarkupAnnotation } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, Dialog, ErrorState, Heading } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { useCan } from '../../../shell/permissions';
import { WaitingNote } from '../../submittals/markup/notes';
import { COLOUR } from '../../submittals/markup/shapes';
import { useNotesOfSheet, type Notes } from './notes-provider';

export const NOTE_PERMISSION = 'drawing_note:create';

const wordsOf = (marks: readonly MarkupAnnotation[]): readonly string[] =>
  marks.flatMap((mark) => ('text' in mark && mark.text ? [mark.text] : []));

export function NoteList({ notes }: { readonly notes: Notes }) {
  return (
    <>
      <WaitingNote typed={notes.host.note} />
      <Layers notes={notes} />
    </>
  );
}

function Layers({ notes }: { readonly notes: Notes }) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const [doomed, setDoomed] = useState<DrawingNoteLayer>();
  const layers = notes.data?.data ?? [];
  const close = () => {
    setDoomed(undefined);
  };
  if (layers.length === 0 && (notes.mine?.draft?.annotations.length ?? 0) === 0) {
    return <p className="text-text-muted">{t(notes.isEditable ? 'notes.empty' : 'notes.none')}</p>;
  }
  const liveId = notes.mine?.store?.layer();
  const live = notes.mine?.store ? (notes.mine.draft?.annotations ?? []) : [];
  const own = layers.find((layer) => layer.layerId === liveId);

  return (
    <>
      <ul className="flex flex-col divide-y divide-divider">
        {live.length > 0 && (
          <Layer
            name={t('notes.mine')}
            colour={notes.mine?.colour ?? 'markup-1'}
            marks={live}
            isShared={false}
            shownKey="mine"
            notes={notes}
            onDelete={
              own && can(NOTE_PERMISSION)
                ? () => {
                    setDoomed(own);
                  }
                : undefined
            }
          />
        )}
        {layers
          .filter((layer) => layer.layerId !== liveId)
          .map((layer) => (
            <LayerOfCompany
              key={layer.layerId}
              layer={layer}
              notes={notes}
              onDelete={
                layer.state === 'draft' && can(NOTE_PERMISSION)
                  ? () => {
                      setDoomed(layer);
                    }
                  : undefined
              }
            />
          ))}
      </ul>
      {notes.remove.error && (
        <ErrorState title={t('notes.deleteFailed')} error={notes.remove.error} headingLevel={3} />
      )}
      <Dialog
        isOpen={doomed !== undefined}
        onClose={close}
        title={t('notes.deleteTitle')}
        description={t(doomed?.mine ? 'notes.deleteBody' : 'notes.deleteColleagueBody')}
        footer={
          <>
            <Button variant="secondary" data-autofocus onClick={close}>
              {t('notes.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (doomed) notes.remove.mutate(doomed);
                close();
              }}
            >
              {t('notes.deleteConfirm')}
            </Button>
          </>
        }
      />
    </>
  );
}

function LayerOfCompany({
  layer,
  notes,
  onDelete,
}: {
  readonly layer: DrawingNoteLayer;
  readonly notes: Notes;
  readonly onDelete: (() => void) | undefined;
}) {
  const { i18n } = useTranslation();
  const name =
    i18n.language.startsWith('ar') && layer.organisationNameAr
      ? layer.organisationNameAr
      : layer.organisationName;
  return (
    <Layer
      name={name}
      colour={layer.colour}
      marks={layer.document.annotations}
      isShared={layer.state === 'sealed'}
      savedAt={layer.savedAt}
      shownKey={layer.layerId}
      notes={notes}
      onDelete={onDelete}
    />
  );
}

function Layer({
  name,
  colour,
  marks,
  isShared,
  savedAt,
  shownKey,
  notes,
  onDelete,
}: {
  readonly name: string;
  readonly colour: DrawingNoteLayer['colour'];
  readonly marks: readonly MarkupAnnotation[];
  readonly isShared: boolean;
  readonly savedAt?: string;
  readonly shownKey: string;
  readonly notes: Notes;
  readonly onDelete: (() => void) | undefined;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const words = wordsOf(marks);
  return (
    <li className="flex flex-col gap-1 py-2">
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5"
          checked={!notes.host.hidden.has(shownKey)}
          onChange={() => {
            notes.host.toggle(shownKey);
          }}
        />
        <span
          aria-hidden="true"
          className="size-3 shrink-0 rounded-full"
          style={{ backgroundColor: COLOUR[colour] }}
        />
        <bdi className="min-w-0 font-medium break-words">{name}</bdi>
      </label>
      <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
        <Badge tone={isShared ? 'success' : 'neutral'}>
          {t(isShared ? 'notes.shared' : 'notes.private')}
        </Badge>
        <span>{t('markup.markCount', { count: marks.length })}</span>
        {savedAt !== undefined && <span>{format.date(new Date(savedAt))}</span>}
      </p>
      {words.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {words.map((text, index) => (
            <li key={index} className="break-words" dir="auto">
              {text}
            </li>
          ))}
        </ul>
      )}
      {onDelete && (
        <Button size="sm" variant="ghost" className="self-start" onClick={onDelete}>
          {shownKey === 'mine' ? t('notes.deleteOwn') : t('notes.delete', { name })}
        </Button>
      )}
    </li>
  );
}

export function NotesCard() {
  const notes = useNotesOfSheet();
  const { t } = useTranslation('document-control');
  const headingId = useId();
  if (!notes) return null;
  const hasNothing = notes.data?.data.length === 0 && !notes.isEditable;
  // No PDF to draw on, or nothing to read for a person who may write nothing.
  if (notes.data && (notes.fileId === undefined || (hasNothing && !notes.mine?.store))) return null;
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('notes.title')}
      </Heading>
      <Card>
        {notes.data ? (
          // A question about one revision's layer is not asked over another's.
          <NoteList key={notes.revisionId} notes={notes} />
        ) : notes.error ? (
          <ErrorState
            title={t('notes.loadFailed')}
            error={notes.error}
            onRetry={notes.retry}
            headingLevel={3}
          />
        ) : null}
      </Card>
    </section>
  );
}
