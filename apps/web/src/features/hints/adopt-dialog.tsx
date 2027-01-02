import { REVIEW_COMMENT_LIMITS, type AdoptHintRequest, type Hint } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextArea } from '../../components/ui';

/** The words are the reviewer's before they are anything else: edit, then save as a draft. */
export function AdoptDialog({
  hint,
  error,
  isPending,
  onSave,
  onClose,
}: {
  readonly hint: Hint;
  readonly error: unknown;
  readonly isPending: boolean;
  readonly onSave: (comment: AdoptHintRequest) => void;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useTranslation('hints');
  const formId = useId();
  const [body, setBody] = useState(hint.message);

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    const words = body.trim();
    if (words === '') return;
    // The language of the words, not of the screen: an unchanged hint is in the catalogue's.
    onSave({ body: words, lang: /\p{Script=Arabic}/u.test(words) ? 'ar' : 'en' });
  };

  return (
    <Dialog
      isOpen
      title={t('adopt.title')}
      description={t('adopt.body')}
      onClose={onClose}
      isDismissible={!isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isPending}>
            {t('adopt.cancel')}
          </Button>
          <Button type="submit" form={formId} isLoading={isPending}>
            {t('adopt.save')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={save} noValidate lang={i18n.language}>
        <TextArea
          label={t('adopt.text')}
          data-autofocus
          dir="auto"
          rows={5}
          maxLength={REVIEW_COMMENT_LIMITS.bodyLength}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
          }}
        />
      </form>
      {error !== null && <ErrorState title={t('failed')} error={error} headingLevel={3} />}
    </Dialog>
  );
}
