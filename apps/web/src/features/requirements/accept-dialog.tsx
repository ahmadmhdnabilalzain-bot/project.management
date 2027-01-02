import {
  type BookLineResponse,
  type BookQuery,
  REQUIRED_SUBMITTAL_KINDS,
  type RequiredSubmittalKind,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from '../submittals/command-error';
import { ltr } from './ltr';
import { useAcceptLine } from './queries';

const TITLE_LENGTH = 200;

/** What the person decides about one line. Clause and page come from the file and are not asked. */
export function AcceptDialog({
  projectId,
  book,
  line,
  onClose,
}: {
  readonly projectId: string;
  readonly book: BookQuery;
  readonly line: BookLineResponse;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const form = useId();
  const accept = useAcceptLine(useSignedInUser(), projectId);
  const [titleEn, setTitleEn] = useState(line.title);
  const [titleAr, setTitleAr] = useState('');
  // Empty where the book does not say: the person chooses, and nothing is guessed for them.
  const [kind, setKind] = useState<RequiredSubmittalKind | ''>(line.kind ?? '');
  const [disciplineCode, setDiscipline] = useState('');
  const [isTried, setTried] = useState(false);
  const missing = (value: string) =>
    isTried && value.trim() === '' ? t('required.needed') : undefined;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (kind === '' || titleEn.trim() === '' || disciplineCode === '') return;
    accept.mutate(
      {
        ...book,
        key: line.key,
        kind,
        titleEn: titleEn.trim(),
        ...(titleAr.trim() === '' ? {} : { titleAr: titleAr.trim() }),
        disciplineCode,
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('required.acceptTitle', { clause: ltr(line.clause) })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={accept.isPending}>
            {t('required.accept')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {accept.error && <CommandError error={accept.error} />}
        <blockquote className="border-s-4 border-border ps-3 text-sm text-text-muted">
          <bdi lang="en">{line.excerpt}</bdi>
        </blockquote>
        <TextField
          label={t('required.titleEn')}
          required
          dir="auto"
          maxLength={TITLE_LENGTH}
          hint={t('required.noMoney')}
          value={titleEn}
          error={missing(titleEn)}
          onChange={(event) => {
            setTitleEn(event.target.value);
          }}
        />
        <TextField
          label={t('required.titleAr')}
          dir="auto"
          maxLength={TITLE_LENGTH}
          value={titleAr}
          onChange={(event) => {
            setTitleAr(event.target.value);
          }}
        />
        <Select
          label={t('required.kind')}
          required
          placeholder={t('rfi.field.choose')}
          options={REQUIRED_SUBMITTAL_KINDS.map((value) => ({
            value,
            label: t(`submittals.kind.${value}`),
          }))}
          value={kind}
          error={missing(kind)}
          onChange={(event) => {
            setKind(event.target.value as RequiredSubmittalKind | '');
          }}
        />
        <Select
          label={t('rfi.field.discipline')}
          required
          placeholder={t('rfi.field.choose')}
          options={DISCIPLINES.map((key) => ({
            value: (DISCIPLINE_CODES[key][2] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
            label: t(`discipline.${key}`),
          }))}
          value={disciplineCode}
          error={missing(disciplineCode)}
          onChange={(event) => {
            setDiscipline(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
