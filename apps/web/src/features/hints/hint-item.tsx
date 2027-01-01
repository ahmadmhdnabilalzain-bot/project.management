import { HINT_REASON_CODES, type Hint, type HintReasonCode } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Select } from '../../components/ui';
import type { HintAct } from './queries';

export interface HintItemProps {
  readonly hint: Hint;
  readonly fileName: string | undefined;
  readonly mayAdopt: boolean;
  readonly mayJudge: boolean;
  readonly isBusy: boolean;
  readonly onAct: (act: HintAct) => void;
  readonly onAdopt: (hint: Hint) => void;
}

const isReason = (value: string): value is HintReasonCode =>
  (HINT_REASON_CODES as readonly string[]).includes(value);

/** One hint with the clause it rests on, and what the reader may do with it. */
export function HintItem({
  hint,
  fileName,
  mayAdopt,
  mayJudge,
  isBusy,
  onAct,
  onAdopt,
}: HintItemProps) {
  const { t } = useTranslation('hints');
  const [isSayingWhy, setSayingWhy] = useState(false);
  const [reason, setReason] = useState('');
  const isOpen = hint.status === 'shown';

  return (
    <li className="flex flex-col gap-2 border-t border-divider pt-3 first:border-t-0 first:pt-0">
      <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
        <Badge tone="info">{t('label')}</Badge>
        <span>{t(`confidence.${hint.confidence}`)}</span>
        {hint.sheetRef !== null && <span>{t('sheet', { sheet: hint.sheetRef })}</span>}
        {hint.status !== 'shown' && <Badge tone="neutral">{t(`status.${hint.status}`)}</Badge>}
      </p>
      <p dir="auto">{hint.message}</p>
      {fileName !== undefined && (
        <p className="text-sm break-all text-text-muted">
          <bdi>{fileName}</bdi>
        </p>
      )}
      {hint.clauses.map((clause) => (
        <blockquote key={clause.clauseId} className="border-s-2 border-divider ps-3 text-sm">
          <p className="text-text-muted">
            <bdi>
              {t('clause', {
                code: clause.codeId,
                edition: clause.edition,
                number: clause.number,
              })}
            </bdi>
          </p>
          <p dir="auto">{clause.excerpt}</p>
        </blockquote>
      ))}
      <div className="flex flex-wrap gap-2">
        {isOpen && mayAdopt && hint.audience === 'reviewer' && (
          <Button
            size="sm"
            disabled={isBusy}
            onClick={() => {
              onAdopt(hint);
            }}
          >
            {t('actions.adopt')}
          </Button>
        )}
        {isOpen && hint.audience === 'uploader' && (
          <Button
            size="sm"
            variant="secondary"
            disabled={isBusy}
            onClick={() => {
              onAct({ kind: 'address', hint });
            }}
          >
            {t('actions.address')}
          </Button>
        )}
        {isOpen && (
          <Button
            size="sm"
            variant="secondary"
            disabled={isBusy}
            onClick={() => {
              onAct({ kind: 'dismiss', hint });
            }}
          >
            {t('actions.dismiss')}
          </Button>
        )}
        {mayJudge && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={isBusy}
              aria-pressed={hint.myVerdict === 'useful'}
              onClick={() => {
                setSayingWhy(false);
                onAct({ kind: 'feedback', hint, answer: { verdict: 'useful' } });
              }}
            >
              {t('actions.useful')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={isBusy}
              aria-pressed={hint.myVerdict === 'wrong'}
              aria-expanded={isSayingWhy}
              onClick={() => {
                setSayingWhy((open) => !open);
              }}
            >
              {t('actions.wrong')}
            </Button>
          </>
        )}
      </div>
      {isSayingWhy && (
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label={t('reason.label')}
            placeholder={t('reason.choose')}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            options={HINT_REASON_CODES.map((code) => ({
              value: code,
              label: t(`reason.${code}`),
            }))}
          />
          <Button
            size="sm"
            disabled={isBusy}
            onClick={() => {
              setSayingWhy(false);
              onAct({
                kind: 'feedback',
                hint,
                answer: { verdict: 'wrong', ...(isReason(reason) ? { reasonCode: reason } : {}) },
              });
            }}
          >
            {t('reason.send')}
          </Button>
        </div>
      )}
      {hint.myVerdict !== null && (
        <p role="status" className="text-sm text-text-muted">
          {t('thanks')}
        </p>
      )}
    </li>
  );
}
