import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  TextField,
} from '../../components/ui';
import { useMediaQuery } from '../../components/ui/use-media-query';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { SearchField } from '../document-control/search-field';
import { FormDialog } from './form-dialog';
import { JobFields, type Job, isComplete } from './job-fields';
import { NamesError, ShowMore, Stack } from './parts';
import { PeopleList } from './people-list';
import { PERSON_PATH } from './paths';
import { useAddPerson, useCompany, usePeople } from './queries';
import { usePaperWords } from './words';

/** Below this a table of people is too narrow to read. */
const NARROW_QUERY = '(max-width: 599px)';

export function PeoplePage() {
  const { may } = useCompany();
  return may('worker:view') ? <People /> : <NotFoundPage />;
}

function People() {
  const { t } = useTranslation('company-papers');
  useDocumentTitle(t('people.title'));
  const { may } = useCompany();
  const [search, setSearch] = useState('');
  const people = usePeople(search);
  const isSearching = search.trim().length >= 2;
  const nobody = (
    <EmptyState
      headingLevel={2}
      title={t(isSearching ? 'people.noneFound' : 'people.empty')}
      description={t(isSearching ? 'people.noneFoundBody' : 'people.emptyBody')}
    />
  );
  const words = usePaperWords();
  const [isAdding, setAdding] = useState(false);
  const isNarrow = useMediaQuery(NARROW_QUERY);
  return (
    <Stack>
      <PageHeader
        isMain
        title={t('people.title')}
        description={t('people.description')}
        actions={
          may('worker:create') && (
            <Button
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('people.add')}
            </Button>
          )
        }
      />
      <NamesError />
      <SearchField label={t('people.search')} applied={search} onApply={setSearch} />
      {people.isPending ? (
        <Skeleton />
      ) : people.data === undefined ? (
        <ErrorState
          title={t('loadFailed')}
          error={people.error}
          onRetry={() => void people.refetch()}
        />
      ) : isNarrow && people.rows.length === 0 ? (
        nobody
      ) : isNarrow ? (
        <>
          <PeopleList label={t('people.title')} people={people.rows} />
          {people.hasNextPage && <ShowMore list={people} />}
        </>
      ) : (
        <DataTable
          caption={t('people.title')}
          isCaptionHidden
          rows={people.rows}
          getRowId={(person) => person.id}
          emptyState={nobody}
          columns={[
            {
              key: 'name',
              header: t('people.name'),
              cell: (person) => (
                <Link
                  to={PERSON_PATH}
                  params={{ personId: person.id }}
                  className="font-medium underline"
                >
                  <bdi>{person.fullName}</bdi>
                </Link>
              ),
            },
            {
              key: 'company',
              header: t('people.company'),
              cell: (person) => <bdi>{words.companyName(person.employerOrganisationId)}</bdi>,
            },
            {
              key: 'job',
              header: t('people.job'),
              cell: (person) =>
                person.staffRoleId === null
                  ? t('people.noJob')
                  : words.roleName(person.staffRoleId),
            },
            {
              key: 'papers',
              header: t('people.papers'),
              cell: (person) => {
                const { onFile, expired, expiringSoon } = person.papers ?? {
                  onFile: 0,
                  expired: 0,
                  expiringSoon: 0,
                };
                if (onFile === 0) return t('count.none');
                return (
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{t('count.onFile', { count: onFile })}</span>
                    {expired > 0 && (
                      <Badge tone="danger">{t('count.expired', { count: expired })}</Badge>
                    )}
                    {expiringSoon > 0 && (
                      <Badge tone="warning">{t('count.soon', { count: expiringSoon })}</Badge>
                    )}
                  </span>
                );
              },
            },
          ]}
          footer={people.hasNextPage && <ShowMore list={people} />}
        />
      )}
      {isAdding && (
        <AddPerson
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Stack>
  );
}

function AddPerson({ onClose }: { readonly onClose: () => void }) {
  const { t } = useTranslation('company-papers');
  const { organisationId } = useCompany();
  const add = useAddPerson();
  const [name, setName] = useState('');
  const [employer, setEmployer] = useState(organisationId);
  const [job, setJob] = useState<Job>({
    staffRoleId: '',
    emirateProfile: '',
    residencyRegime: '',
  });
  const [isMissing, setMissing] = useState(false);
  return (
    <FormDialog
      title={t('people.add')}
      submitLabel={t('paper.saveDraft')}
      isSaving={add.isPending}
      error={add.error}
      onClose={onClose}
      onSubmit={() => {
        if (name.trim() === '' || !isComplete(job)) {
          setMissing(true);
          return;
        }
        add.mutate(
          {
            fullName: name.trim(),
            ...(employer === organisationId ? {} : { employerOrganisationId: employer }),
            ...job,
          },
          { onSuccess: onClose },
        );
      }}
    >
      <TextField
        label={t('people.name')}
        required
        dir="auto"
        value={name}
        error={isMissing && name.trim() === '' ? t('required') : undefined}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <JobFields
        job={job}
        onChange={setJob}
        isMissing={isMissing}
        employer={{ value: employer, onChange: setEmployer }}
      />
    </FormDialog>
  );
}
