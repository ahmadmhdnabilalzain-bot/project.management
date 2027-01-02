import {
  drawingStatusWidgetSchema,
  inspectionStatusWidgetSchema,
  ncrStatusWidgetSchema,
  rfiStatusWidgetSchema,
  submittalStatusWidgetSchema,
  type DashboardWidget,
  type RegisterWidget,
  type RegisterWidgetId,
} from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { cx } from '../../components/ui/class-names';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { useOpensScreen } from '../notifications/opens-screen';
import { emptyFrame, unreadFrame, useCardData } from './widget-state';

type Words = ParseKeys<'dashboard'>;

/** What differs between the registers. */
const REGISTERS = {
  W05: {
    schema: rfiStatusWidgetSchema,
    register: 'document-control/rfis',
    headline: 'register.open',
    empty: 'register.noRfis',
  },
  W06: {
    schema: submittalStatusWidgetSchema,
    register: 'document-control/submittals',
    headline: 'register.inReview',
    empty: 'register.noSubmittals',
  },
  W07: {
    schema: inspectionStatusWidgetSchema,
    register: 'quality',
    headline: 'register.awaitingInspection',
    empty: 'register.noInspections',
  },
  W08: {
    schema: ncrStatusWidgetSchema,
    register: 'quality/ncrs',
    headline: 'register.openNcrs',
    empty: 'register.noNcrs',
  },
  W27: {
    schema: drawingStatusWidgetSchema,
    register: 'document-control/drawings',
    headline: 'register.drawings',
    empty: 'register.noDrawings',
  },
} as const satisfies Record<
  RegisterWidgetId,
  { headline: Words; empty: Words; schema: unknown; register: string }
>;

const FIGURES: Readonly<Record<string, Words>> = {
  awaitingAnswer: 'register.awaitingAnswer',
  clarification: 'register.clarification',
  answered: 'register.answered',
  overdue: 'register.overdue',
  toBook: 'register.toBook',
  booked: 'register.booked',
  rejected: 'register.rejected',
  sentBack: 'register.sentBack',
  approved: 'register.approved',
  reviewLate: 'register.reviewLate',
  toAnswer: 'register.toAnswer',
  answerLate: 'register.answerLate',
  toAccept: 'register.toAccept',
  toRectify: 'register.toRectify',
  toClose: 'register.toClose',
  critical: 'register.critical',
  published: 'register.published',
  inProgress: 'register.inProgress',
};

/** These are late: said in the colour of lateness, beside their own words. */
const LATE = new Set(['overdue', 'reviewLate', 'answerLate', 'critical']);

export const isRegisterWidget = (id: string): id is RegisterWidgetId =>
  Object.hasOwn(REGISTERS, id);

export interface RegisterWidgetCardProps {
  readonly widget: DashboardWidget & { readonly id: RegisterWidgetId };
  readonly projectId: string;
}

/** Where one register stands: a figure it is judged by, then a few under it. */
export function RegisterWidgetCard({ widget, projectId }: RegisterWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const opensScreen = useOpensScreen();
  const { schema, register, headline, empty } = REGISTERS[widget.id];
  const card = useCardData<RegisterWidget>(widget, projectId, schema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.value === 0 && data.figures.every((figure) => figure.value === 0)) {
    return <WidgetFrame {...emptyFrame(card, t(empty))} />;
  }

  const link = `/projects/${projectId}/${register}`;
  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <dl>
        <div className="flex flex-wrap items-baseline gap-x-3 pb-3">
          <dt className="order-2 font-medium text-ink">{t(headline)}</dt>
          <dd className="text-4xl font-medium text-ink tabular-nums">
            {format.number(data.value)}
          </dd>
        </div>
        {data.figures.map(({ key, value }) => {
          const isLate = LATE.has(key) && value > 0;
          const words = FIGURES[key];
          return (
            <div
              key={key}
              className="flex items-baseline justify-between gap-3 border-t border-divider py-2"
            >
              <dt className={cx(isLate && 'font-medium text-critical')}>
                {words === undefined ? key : t(words)}
              </dt>
              <dd
                className={cx(
                  'text-xl font-medium tabular-nums',
                  isLate ? 'text-critical' : 'text-ink',
                )}
              >
                {format.number(value)}
              </dd>
            </div>
          );
        })}
      </dl>
      {opensScreen(link) && (
        <p className="mt-2 text-sm">
          <Link
            to={link}
            aria-label={t('register.openOf', { title })}
            className="text-accent-text underline underline-offset-4 max-md:inline-block max-md:py-2.5"
          >
            {t('register.openRegister')}
          </Link>
        </p>
      )}
    </WidgetFrame>
  );
}
