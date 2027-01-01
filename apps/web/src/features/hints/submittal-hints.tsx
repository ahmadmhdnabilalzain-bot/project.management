import type { SubmittalDetail } from '@pm/contracts';
import { withNamespace } from '../../i18n/lazy-namespace';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { useCan } from '../../shell/permissions';
import { HintsCard } from './hints-card';
import { hintsStrings } from './namespace';

const Card = withNamespace('hints', hintsStrings, HintsCard);

/** The hints beside a submittal, where the installation has them and the reader may see them. */
export function SubmittalHints(props: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const isEnabled = useIsModuleEnabled();
  const can = useCan();
  return isEnabled('hints') && can('ai_hint:view') ? <Card {...props} /> : null;
}
