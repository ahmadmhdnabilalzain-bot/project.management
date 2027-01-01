import type { PersonRecordResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { FormDialog } from './form-dialog';
import { JobFields, type Job, isComplete } from './job-fields';
import { useChangePerson } from './queries';
import { usePaperWords } from './words';

const FIELDS = ['staffRoleId', 'emirateProfile', 'residencyRegime'] as const;

const jobOf = (record: PersonRecordResponse): Job => ({
  staffRoleId: record.staffRoleId ?? '',
  emirateProfile: record.emirateProfile ?? '',
  residencyRegime: record.residencyRegime ?? '',
});

/**
 * The job details of one person. The version saved against is the one the dialog was opened on,
 * so a change made elsewhere meanwhile is shown and never overwritten without a word.
 */
export function EditJob({
  record,
  onClose,
}: {
  readonly record: PersonRecordResponse;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  const change = useChangePerson(record.id);
  const [opened, setOpened] = useState(record);
  const [job, setJob] = useState<Job>(() => jobOf(record));
  const [isMissing, setMissing] = useState(false);
  // Our own save also moves the version, just before the dialog closes.
  const isOutdated =
    record.rowVersion !== opened.rowVersion && !change.isPending && !change.isSuccess;
  const theirs = jobOf(record);

  const named: Record<keyof Job, { label: string; value: (job: Job) => string }> = {
    staffRoleId: { label: t('people.job'), value: (of) => words.roleName(of.staffRoleId) },
    emirateProfile: {
      label: t('person.profile'),
      value: (of) => (of.emirateProfile === '' ? '—' : t(`person.profiles.${of.emirateProfile}`)),
    },
    residencyRegime: {
      label: t('person.regime'),
      value: (of) => (of.residencyRegime === '' ? '—' : t(`person.regimes.${of.residencyRegime}`)),
    },
  };
  const changedThere = FIELDS.filter((field) => theirs[field] !== jobOf(opened)[field]);

  const save = (body: Job, rowVersion: number) => {
    if (!isComplete(body)) {
      setMissing(true);
      return;
    }
    change.mutate({ body, rowVersion }, { onSuccess: onClose });
  };
  /** What was changed here, on top of what is there now. */
  const saveMine = () => {
    const before = jobOf(opened);
    const merged = { ...theirs };
    for (const field of FIELDS) {
      if (job[field] !== before[field]) Object.assign(merged, { [field]: job[field] });
    }
    setJob(merged);
    setOpened(record);
    save(merged, record.rowVersion);
  };

  return (
    <FormDialog
      title={t(record.staffRoleId === null ? 'person.complete' : 'person.change')}
      submitLabel={t('paper.saveDraft')}
      isSaving={change.isPending}
      isBlocked={isOutdated}
      error={isOutdated ? null : change.error}
      onClose={onClose}
      onSubmit={() => {
        save(job, opened.rowVersion);
      }}
    >
      <JobFields job={job} onChange={setJob} isMissing={isMissing} />
      {isOutdated && (
        <div role="alert" className="flex flex-col items-start gap-2 border-s-4 border-now ps-3">
          <p className="font-medium">{t('person.outdated')}</p>
          <ul className="text-sm">
            {changedThere.map((field) => (
              <li key={field}>
                {t('person.nowIs', {
                  field: named[field].label,
                  value: named[field].value(theirs),
                })}
              </li>
            ))}
          </ul>
          <Button variant="secondary" onClick={saveMine}>
            {t('person.saveMine')}
          </Button>
        </div>
      )}
    </FormDialog>
  );
}
