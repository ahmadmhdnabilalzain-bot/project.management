import type { BlockerResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { promiseState } from './names';

/** Said in words as well as colour: the promise has passed, or comes too late. */
export function PromiseBadge({ blocker }: { readonly blocker: BlockerResponse }) {
  const { t } = useTranslation('blockers');
  const state = promiseState(blocker);
  if (state === undefined) return null;
  return <Badge tone={state === 'passed' ? 'danger' : 'warning'}>{t(`promise.${state}`)}</Badge>;
}
