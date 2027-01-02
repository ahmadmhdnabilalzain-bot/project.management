import { BOQ_COMMENT_MAX, type BoqBillDetail, type BoqComment, type BoqItem } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Select, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { FormDialog } from './form-dialog';
import { useAnswerComment, useComments, useJudgeAnswer, useRaiseComment } from './review-queries';

const TONES = { open: 'warning', answered: 'info', closed: 'success' } as const;

interface Props {
  readonly projectId: string;
  readonly bill: BoqBillDetail;
  readonly items: readonly BoqItem[];
}

/** The comments of the review and their answers. Nothing is drawn while there is none to show. */
export function CommentsSection({ projectId, bill, items }: Props) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const { data, error, refetch } = useComments(user, projectId, bill.id);
  const judge = useJudgeAnswer(user, projectId, bill.id);
  const [open, setOpen] = useState<'raise' | BoqComment>();
  const close = () => {
    setOpen(undefined);
  };
  const mayRaise = bill.actions.includes('comment');

  if (error) {
    return (
      <ErrorState title={t('comments.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  const comments = data?.comments ?? [];
  if (comments.length === 0 && !mayRaise) return null;

  return (
    <Card
      className="mt-6"
      title={t('comments.title')}
      actions={
        mayRaise && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen('raise');
            }}
          >
            {t('comments.add')}
          </Button>
        )
      }
    >
      {judge.error !== null && <CommandError error={judge.error} />}
      {comments.length === 0 ? (
        <p className="text-sm text-text-muted">{t('comments.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-card-line">
          {comments.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-2 py-3">
              <p className="flex flex-wrap items-center gap-x-3 text-sm text-text-muted">
                <Badge tone={TONES[comment.status]}>{t(`comments.status.${comment.status}`)}</Badge>
                <span>{t('comments.revision', { number: comment.revisionNo })}</span>
                {comment.itemNo !== null && (
                  <span>
                    {t('item.no')} <bdi>{comment.itemNo}</bdi>
                  </span>
                )}
                {comment.onPrice && <span>{t('comments.onPrice')}</span>}
              </p>
              <p dir="auto" className="whitespace-pre-line">
                {comment.body}
              </p>
              {comment.answer !== null && (
                <p dir="auto" className="border-s-2 border-card-line ps-3 whitespace-pre-line">
                  {comment.answer}
                </p>
              )}
              <span className="flex flex-wrap gap-2">
                {comment.actions.includes('answer') && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOpen(comment);
                    }}
                  >
                    {t('comments.answer')}
                  </Button>
                )}
                {comment.actions.includes('decide') && (
                  <>
                    <Button
                      variant="secondary"
                      disabled={judge.isPending}
                      onClick={() => {
                        judge.mutate({ comment, accepted: true });
                      }}
                    >
                      {t('comments.accept')}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={judge.isPending}
                      onClick={() => {
                        judge.mutate({ comment, accepted: false });
                      }}
                    >
                      {t('comments.sendBack')}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open === 'raise' && (
        <RaiseDialog projectId={projectId} bill={bill} items={items} onClose={close} />
      )}
      {open !== undefined && open !== 'raise' && (
        <AnswerDialog projectId={projectId} billId={bill.id} comment={open} onClose={close} />
      )}
    </Card>
  );
}

function RaiseDialog({
  projectId,
  bill,
  items,
  onClose,
}: Props & { readonly onClose: () => void }) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const raise = useRaiseComment(user, projectId, bill.id);
  const [itemId, setItemId] = useState('');
  const [onPrice, setOnPrice] = useState(false);
  const [body, setBody] = useState('');
  const [isWrong, setWrong] = useState(false);

  return (
    <FormDialog
      title={t('comments.add')}
      submitLabel={t('comments.add')}
      onClose={onClose}
      isSaving={raise.isPending}
      error={raise.error}
      onSubmit={() => {
        const text = body.trim();
        setWrong(text === '');
        if (text === '') return;
        raise.mutate(
          { itemId: itemId === '' ? null : itemId, onPrice, body: text },
          { onSuccess: onClose },
        );
      }}
    >
      <Select
        label={t('comments.about')}
        value={itemId}
        placeholder={t('comments.wholeBill')}
        options={items.map((item) => ({ value: item.id, label: item.itemNo }))}
        onChange={(event) => {
          setItemId(event.target.value);
        }}
      />
      {bill.actions.includes('view_price') && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onPrice}
            onChange={(event) => {
              setOnPrice(event.target.checked);
            }}
          />
          {t('comments.onPriceChoice')}
        </label>
      )}
      <TextArea
        label={t('comments.text')}
        required
        maxLength={BOQ_COMMENT_MAX}
        value={body}
        error={isWrong ? t('form.required') : undefined}
        onChange={(event) => {
          setBody(event.target.value);
        }}
      />
    </FormDialog>
  );
}

function AnswerDialog({
  projectId,
  billId,
  comment,
  onClose,
}: {
  readonly projectId: string;
  readonly billId: string;
  readonly comment: BoqComment;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const save = useAnswerComment(user, projectId, billId);
  const [answer, setAnswer] = useState('');
  const [isWrong, setWrong] = useState(false);

  return (
    <FormDialog
      title={t('comments.answer')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => {
        const text = answer.trim();
        setWrong(text === '');
        if (text === '') return;
        save.mutate({ comment, answer: text }, { onSuccess: onClose });
      }}
    >
      <p dir="auto" className="text-sm whitespace-pre-line text-text-muted">
        {comment.body}
      </p>
      <TextArea
        label={t('comments.yourAnswer')}
        hint={comment.onPrice ? undefined : t('comments.noAmounts')}
        required
        maxLength={BOQ_COMMENT_MAX}
        value={answer}
        error={isWrong ? t('form.required') : undefined}
        onChange={(event) => {
          setAnswer(event.target.value);
        }}
      />
    </FormDialog>
  );
}
