/** Above the sheet, beside what it speaks of: the pin being placed, or the one chosen. */
import type { Pin } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, buttonStyles, Dialog, ErrorState } from '../../../components/ui';
import { useCan } from '../../../shell/permissions';
import { RECORD_PATH } from '../../blockers/paths';
import { usePinTitle } from './use-pin-title';
import type { PinsView } from './use-pins';

const STRIP = 'flex flex-wrap items-center gap-2 border-b border-divider bg-surface-2 p-3';

export function PinBar({ pins }: { readonly pins: PinsView }) {
  const { mode, chosen, failure, isPlacing } = pins;
  if (!isPlacing && !chosen && !failure) return null;
  return (
    <>
      {isPlacing ? (
        <Placing
          pins={pins}
          reference={mode.kind === 'adding' ? mode.reference : (chosen?.record.reference ?? '')}
        />
      ) : (
        chosen && <Chosen pins={pins} pin={chosen} />
      )}
      {failure && <SaveFailed error={failure} />}
    </>
  );
}

function SaveFailed({ error }: { readonly error: Error }) {
  const { t } = useTranslation('document-control');
  return <ErrorState title={t('pins.saveFailed')} description="" error={error} headingLevel={3} />;
}

function Placing({ pins, reference }: { readonly pins: PinsView; readonly reference: string }) {
  const { t } = useTranslation('document-control');
  return (
    <div className={STRIP}>
      <p role="status" className="min-w-0 flex-1 basis-60">
        {pins.blocked ? t(`pins.${pins.blocked}`) : t('pins.placing', { ref: reference })}
      </p>
      {!pins.blocked && (
        <Button size="sm" disabled={!pins.at} isLoading={pins.change.isPending} onClick={pins.save}>
          {t('pins.save')}
        </Button>
      )}
      <Button variant="secondary" size="sm" onClick={pins.cancel}>
        {t('pins.cancel')}
      </Button>
    </div>
  );
}

function Chosen({ pins, pin }: { readonly pins: PinsView; readonly pin: Pin }) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const titleOf = usePinTitle();
  const [isAsking, setAsking] = useState(false);
  const { reference, closed, type, id } = pin.record;
  const mayChange = pins.mayChange(pin);
  const needsReview = !closed && pin.status === 'needs_review';

  return (
    <div role="group" aria-label={t('pins.selected')} className={STRIP}>
      <p className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-2">
        <bdi className="font-semibold">{reference}</bdi>
        <bdi className="break-words">{titleOf(pin.record)}</bdi>
        {closed && <Badge>{t('pins.closed')}</Badge>}
        {needsReview && <Badge tone="warning">{t('pins.needsReview')}</Badge>}
      </p>
      {type === 'blocker' && can('blocker:view') && (
        <Link
          to={RECORD_PATH}
          params={{ projectId: pins.projectId, blockerId: id }}
          className={buttonStyles('secondary', 'sm')}
        >
          {t('pins.openBlocker')}
        </Link>
      )}
      {mayChange && (
        <>
          {needsReview && (
            <Button
              size="sm"
              isLoading={pins.change.isPending}
              onClick={() => {
                pins.confirmPlace(pin);
              }}
            >
              {t('pins.confirmPlace')}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              pins.startMoving(pin);
            }}
          >
            {t('pins.move')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAsking(true);
            }}
          >
            {t('pins.remove')}
          </Button>
        </>
      )}
      <Button variant="secondary" size="sm" onClick={pins.deselect}>
        {t('pins.deselect')}
      </Button>
      <Dialog
        isOpen={isAsking}
        onClose={() => {
          setAsking(false);
        }}
        title={t('pins.removeTitle')}
        description={t('pins.removeBody')}
        footer={
          <>
            <Button
              variant="secondary"
              data-autofocus
              onClick={() => {
                setAsking(false);
              }}
            >
              {t('pins.cancel')}
            </Button>
            <Button
              onClick={() => {
                setAsking(false);
                pins.remove(pin);
              }}
            >
              {t('pins.removeConfirm')}
            </Button>
          </>
        }
      />
    </div>
  );
}
