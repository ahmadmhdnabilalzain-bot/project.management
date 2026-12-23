import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';

/** Said aloud, and given the focus that the button it replaces had. */
export function DecisionRecorded({ decision }: { readonly decision: string }) {
  const { t } = useTranslation('document-control');
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => {
    said.current?.focus();
  }, []);
  return (
    <Card className="border-t-4 border-t-positive-line">
      <div ref={said} role="status" tabIndex={-1} className="font-medium">
        {t('submittals.decision.recorded', { decision })}
      </div>
    </Card>
  );
}
