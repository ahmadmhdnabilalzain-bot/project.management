import type { MeetingActionResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { textOf } from './item-text';
import { useLanguage } from '../../i18n/use-language';
import { useCompanyName } from './meeting-text';
import { ACTION_PATH } from './paths';

const TONES: Readonly<Record<MeetingActionResponse['status'], BadgeTone>> = {
  open: 'neutral',
  reported_done: 'info',
  accepted: 'success',
  sent_back: 'warning',
  cancelled: 'neutral',
};

/** The state of an action as a word, with late and flagged said beside it. */
export function ActionState({ action }: { readonly action: MeetingActionResponse }) {
  const { t } = useTranslation('meetings');
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={TONES[action.status]}>{t(`actionStatus.${action.status}`)}</Badge>
      {action.overdue && <Badge tone="danger">{t('actions.overdue')}</Badge>}
      {action.flagged && <Badge tone="danger">{t('actions.flagged')}</Badge>}
    </span>
  );
}

/** Who has to do it, by when, and who checks it. */
export function ActionFacts({ action }: { readonly action: MeetingActionResponse }) {
  const { t } = useTranslation('meetings');
  const format = useFormatters();
  const companyName = useCompanyName();
  const company = companyName(action.organisationName);
  const who = action.forOrganisationName
    ? t('actions.forCompany', { company, other: companyName(action.forOrganisationName) })
    : [company, action.personName].filter(Boolean).join(' · ');
  return (
    <p className="text-sm text-text-muted">
      <bdi>{who}</bdi>
      {' · '}
      {t('actions.due', { date: format.date(new Date(action.dueOn)) })}
      {' · '}
      {t('actions.checkedBy', {
        company: companyName(action.checkOrganisationName),
        date: format.date(new Date(action.checkOn)),
      })}
    </p>
  );
}

export function ActionRow({
  projectId,
  action,
}: {
  readonly projectId: string;
  readonly action: MeetingActionResponse;
}) {
  const language = useLanguage();
  return (
    <li className="flex flex-col gap-1 border-b border-divider py-3 last:border-b-0">
      <Link
        to={ACTION_PATH}
        params={{ projectId, actionId: action.id }}
        className="inline-flex min-h-11 flex-wrap items-center gap-2 font-medium text-accent-text underline-offset-4 hover:underline"
      >
        <bdi>{textOf(action, language)}</bdi>
        <span className="text-sm text-text-muted">
          <bdi>{action.ref}</bdi>
        </span>
      </Link>
      <ActionFacts action={action} />
      <ActionState action={action} />
    </li>
  );
}
