import type { RiskStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';

/** From this score the register calls a risk high, and from the other medium (5 × 5 scale). */
const HIGH_FROM = 15;
const MEDIUM_FROM = 8;

type Level = 'high' | 'medium' | 'low';
const TONES: Record<Level, BadgeTone> = { high: 'danger', medium: 'warning', low: 'neutral' };

const levelOf = (score: number): Level =>
  score >= HIGH_FROM ? 'high' : score >= MEDIUM_FROM ? 'medium' : 'low';

export function ScoreBadge({ score }: { readonly score: number }) {
  const { t } = useTranslation('risks');
  const level = levelOf(score);
  return <Badge tone={TONES[level]}>{t(`level.${level}`, { score })}</Badge>;
}

export function StatusBadge({ status }: { readonly status: RiskStatus }) {
  const { t } = useTranslation('risks');
  return <Badge tone={status === 'open' ? 'info' : 'success'}>{t(`status.${status}`)}</Badge>;
}
