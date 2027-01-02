/** Where the words of a note or a comment are typed, beside the place they belong to. */
import { MARKUP_LIMITS, MARKUP_UNIT, REVIEW_COMMENT_LIMITS } from '@pm/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextArea } from '../../../components/ui';
import { CommandError } from '../command-error';
import { useMarkHost } from './host';

export function OnSheetForm({
  label,
  at,
  page: isOnThisPage,
}: {
  readonly label: string;
  /** Fractions of the page in millionths. */
  readonly at: readonly [number, number];
  readonly page: boolean;
}) {
  const markup = useMarkHost();
  const { t, i18n } = useTranslation('document-control');
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector('textarea')?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [isOnThisPage]);

  const hold = markup?.note.hold;
  useEffect(() => (isOnThisPage ? hold?.() : undefined), [isOnThisPage, hold]);

  if (!markup?.note.writing || !isOnThisPage) return null;
  const { commands } = markup;
  const { writing, write, finish, discard: close, isSending } = markup.note;
  const isComment = writing.kind === 'comment';
  const error = commands?.add.error ?? commands?.change.error;
  const percent = (value: number) => `${String((value / MARKUP_UNIT) * 100)}%`;
  // Near the right or bottom edge the form opens to the other side, so that it stays on the sheet.
  const shift = `translate(${at[0] > MARKUP_UNIT * 0.6 ? '-100%' : '0'}, ${
    at[1] > MARKUP_UNIT * 0.7 ? '-100%' : '0.5rem'
  })`;

  return (
    <form
      ref={form}
      data-sheet-form=""
      dir={i18n.dir()}
      className="absolute z-20 flex w-72 flex-col gap-2 rounded-card border border-card-line bg-raised p-3 text-text shadow-elev-3 select-text"
      style={{ left: percent(at[0]), top: percent(at[1]), transform: shift }} // physical-direction-ok: anchored to a place on the paper, which never mirrors
      onSubmit={(event) => {
        event.preventDefault();
        finish();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          finish();
        }
      }}
    >
      <TextArea
        label={label}
        rows={3}
        dir="auto"
        maxLength={isComment ? REVIEW_COMMENT_LIMITS.bodyLength : MARKUP_LIMITS.textLength}
        value={writing.value}
        // What was sent cannot change while it is on its way.
        readOnly={isComment && isSending}
        onChange={(event) => {
          write({ ...writing, value: event.target.value });
        }}
      />
      {error && <CommandError error={error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={close}>
          {t('markup.writing.cancel')}
        </Button>
        <Button
          type="submit"
          size="sm"
          isLoading={isSending}
          disabled={
            writing.value.trim() === '' && !(writing.kind === 'text' && writing.index !== undefined)
          }
        >
          {t(isComment ? 'markup.writing.saveComment' : 'markup.writing.place')}
        </Button>
      </div>
    </form>
  );
}
