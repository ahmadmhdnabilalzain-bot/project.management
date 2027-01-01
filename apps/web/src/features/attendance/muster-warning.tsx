import type { Muster } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';

/**
 * Why the emergency list may miss people. A silent gate is named with the time it was last heard;
 * with every gate heard, the list was cut at the most swipes one answer reads.
 */
export function MusterWarning({ gates }: { readonly gates: Muster['gates'] }) {
  const { t } = useTranslation('attendance');
  const format = useFormatters();
  const silent = gates.filter((gate) => gate.silent);

  return (
    <div role="alert" className="mb-3">
      <p className="font-medium">
        {t(silent.length > 0 ? 'muster.silentGates' : 'incompleteList')}
      </p>
      {silent.length > 0 && (
        <ul className="mt-1 text-sm">
          {silent.map((gate) => (
            <li key={gate.deviceId} className="flex flex-wrap gap-x-3">
              <bdi className="font-medium">{gate.name}</bdi>
              <span>
                {gate.lastReceivedAt === null
                  ? t('muster.neverHeard')
                  : t('muster.lastHeard', {
                      time: format.dateTime(new Date(gate.lastReceivedAt)),
                    })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
