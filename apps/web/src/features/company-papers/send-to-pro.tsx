import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';
import { FormDialog } from './form-dialog';
import { CASE_PATH } from './paths';
import { useShareWithPro } from './pro-case-queries';
import { useCompany, type Paper, type PaperOwner } from './queries';

/** What the company may ask for besides renewing the paper it sends. */
const INSTEAD_OF_RENEWING = ['cancel_document', 'correct_document', 'other'] as const;

/** "Send to PRO": from then on the PRO reads this paper, until the case is closed. */
export function SendToProDialog({
  owner,
  paper,
  typeName,
  onSent,
  onClose,
}: {
  readonly owner: PaperOwner;
  readonly paper: Paper;
  readonly typeName: string;
  /** Said on the page for those who cannot open the case. */
  readonly onSent: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const { may } = useCompany();
  const navigate = useNavigate();
  const share = useShareWithPro(owner);
  const [targetDate, setTargetDate] = useState('');
  const [note, setNote] = useState('');
  const [action, setAction] = useState('');
  return (
    <FormDialog
      title={t('cases.sendTitle', { type: typeName })}
      description={t('cases.sendBody')}
      submitLabel={t('paper.send')}
      isSaving={share.isPending}
      error={share.error}
      onClose={onClose}
      onSubmit={() => {
        const requestedAction = INSTEAD_OF_RENEWING.find((each) => each === action);
        const body = {
          ...(requestedAction === undefined ? {} : { requestedAction }),
          ...(targetDate === '' ? {} : { targetDate }),
          ...(note.trim() === '' ? {} : { note: note.trim() }),
        };
        share.mutate(
          { paper, body },
          {
            onSuccess: (found) => {
              if (may('pro_case:view')) {
                void navigate({ to: CASE_PATH, params: { caseId: found.id } });
              } else {
                onSent();
                onClose();
              }
            },
          },
        );
      }}
    >
      <Select
        label={t('cases.action')}
        placeholder={t('cases.byType')}
        value={action}
        options={INSTEAD_OF_RENEWING.map((each) => ({
          value: each,
          label: t(`cases.actions.${each}`),
        }))}
        onChange={(event) => {
          setAction(event.target.value);
        }}
      />
      <TextField
        label={t('cases.target')}
        type="date"
        hint={t('cases.targetHint')}
        value={targetDate}
        onChange={(event) => {
          setTargetDate(event.target.value);
        }}
      />
      <TextArea
        label={t('cases.note')}
        hint={t('cases.noteHint')}
        maxLength={1000}
        required={action === 'other'}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}
