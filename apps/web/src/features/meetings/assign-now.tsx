import type { AssignActionNowRequest, MeetingPageResponse } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, Dialog, ErrorState, Select, TextArea, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useAssignNow, useMeetingChoices, useMeetingMinutes } from './meeting-queries';
import { useCompanyName } from './meeting-text';
import { siteToday } from './site-time';

interface Props {
  readonly projectId: string;
  readonly meeting: MeetingPageResponse;
}

const isHidden = (error: unknown) =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/** What the chair has assigned in the running meeting. Shown only to who may assign. */
export function AssignedCard({ projectId, meeting }: Props) {
  const { t, i18n } = useTranslation('meetings');
  const format = useFormatters();
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const isBegun = meeting.status === 'in_progress' || meeting.status === 'held';
  const { data, error, refetch } = useMeetingMinutes(user, projectId, meeting.id, isBegun);
  const mayAssign = data?.actions.includes('assignNow') === true;
  const choices = useMeetingChoices(user, projectId, mayAssign);
  const [askedOn, setAskedOn] = useState<number>();

  if (error && !isHidden(error)) {
    return <ErrorState title={t('assign.failed')} error={error} onRetry={() => void refetch()} />;
  }
  if (!mayAssign) return null;

  const lines = (data.draft?.items ?? []).flatMap((item) =>
    item.action === null ? [] : [{ ...item, action: item.action }],
  );
  const companyOf = (organisationId: string) => {
    const found = choices.data?.companies.find((one) => one.organisationId === organisationId);
    return found ? companyName(found) : '';
  };
  const textOf = ({ textEn, textAr }: { textEn: string | null; textAr: string | null }) =>
    (i18n.resolvedLanguage === 'ar' ? (textAr ?? textEn) : (textEn ?? textAr)) ?? '';

  return (
    <Card title={t('assign.title')}>
      {lines.length === 0 ? (
        <p className="text-text-muted">{t('assign.empty')}</p>
      ) : (
        <ul className="flex flex-col">
          {lines.map((line) => (
            <li key={line.itemKey} className="border-b border-divider py-2 last:border-b-0">
              <p>
                <bdi>{textOf(line)}</bdi>
              </p>
              <p className="text-sm text-text-muted">
                <bdi>{companyOf(line.action.organisationId)}</bdi>
                {' · '}
                {t('assign.dueLine', { date: format.date(new Date(line.action.dueOn)) })}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Button
        className="mt-3"
        onClick={() => {
          setAskedOn(data.draft?.rowVersion ?? 0);
        }}
      >
        {t('assign.button')}
      </Button>
      {choices.error && <CommandError error={choices.error} />}
      {askedOn !== undefined && (
        <AssignDialog
          projectId={projectId}
          meeting={meeting}
          draftVersion={askedOn}
          onClose={() => {
            setAskedOn(undefined);
          }}
        />
      )}
    </Card>
  );
}

const EMPTY = { textEn: '', textAr: '', organisationId: '', userId: '', dueOn: '', checkOn: '' };

function AssignDialog({
  projectId,
  meeting,
  draftVersion,
  onClose,
}: Props & { readonly draftVersion: number; readonly onClose: () => void }) {
  const { t } = useTranslation('meetings');
  const form = useId();
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const choices = useMeetingChoices(user, projectId);
  const command = useAssignNow(user, projectId, meeting.id);
  const [typed, setTyped] = useState(EMPTY);
  const [isTried, setTried] = useState(false);
  const set = (field: keyof typeof EMPTY) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    // A person belongs to one company: choosing another forgets them.
    setTyped((now) => ({
      ...now,
      [field]: value,
      ...(field === 'organisationId' ? { userId: '' } : {}),
    }));
  };
  // Only people who came, and only those this company may name (its own).
  const people = meeting.attendees.flatMap((one) =>
    one.organisationId === typed.organisationId &&
    one.userId !== null &&
    one.personName !== null &&
    one.attendance !== null &&
    !one.attendance.startsWith('absent')
      ? [{ value: one.userId, label: one.personName }]
      : [],
  );
  const missing = {
    text: typed.textEn.trim() === '' && typed.textAr.trim() === '',
    company: typed.organisationId === '',
    due: typed.dueOn === '',
  };

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (missing.text || missing.company || missing.due) return;
    const body: AssignActionNowRequest = {
      textEn: typed.textEn.trim() || null,
      textAr: typed.textAr.trim() || null,
      action: {
        organisationId: typed.organisationId,
        userId: typed.userId || null,
        dueOn: typed.dueOn,
        checkOrganisationId: null,
        checkerUserId: null,
        checkOn: typed.checkOn || null,
      },
    };
    command.mutate({ body, draftVersion }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t('assign.button')}
      description={t('assign.explain')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('dismiss')}
          </Button>
          <Button type="submit" form={form} isLoading={command.isPending}>
            {t('assign.button')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        {command.error && <CommandError error={command.error} />}
        <TextArea
          label={t('assign.textEn')}
          dir="ltr"
          maxLength={2000}
          value={typed.textEn}
          error={isTried && missing.text ? t('assign.textNeeded') : undefined}
          onChange={set('textEn')}
        />
        <TextArea
          label={t('assign.textAr')}
          dir="rtl"
          maxLength={2000}
          value={typed.textAr}
          onChange={set('textAr')}
        />
        <Select
          label={t('assign.company')}
          required
          placeholder={t('assign.choose')}
          value={typed.organisationId}
          error={isTried && missing.company ? t('assign.companyNeeded') : undefined}
          onChange={set('organisationId')}
          options={(choices.data?.companies ?? []).map((one) => ({
            value: one.organisationId,
            label: companyName(one),
          }))}
        />
        {people.length > 0 && (
          <Select
            label={t('assign.person')}
            value={typed.userId}
            onChange={set('userId')}
            options={[{ value: '', label: t('assign.anyone') }, ...people]}
          />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            type="date"
            label={t('assign.due')}
            required
            min={siteToday()}
            value={typed.dueOn}
            error={isTried && missing.due ? t('assign.dueNeeded') : undefined}
            onChange={set('dueOn')}
          />
          <TextField
            type="date"
            label={t('assign.check')}
            hint={t('assign.checkHint')}
            min={typed.dueOn || siteToday()}
            value={typed.checkOn}
            onChange={set('checkOn')}
          />
        </div>
      </form>
    </Dialog>
  );
}
