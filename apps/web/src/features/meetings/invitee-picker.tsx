import type { MeetingChoicesResponse } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from './checkbox';
import { useCompanyName } from './meeting-text';

const toggled = (set: ReadonlySet<string>, id: string, isIn: boolean): ReadonlySet<string> => {
  const next = new Set(set);
  if (isIn) next.add(id);
  else next.delete(id);
  return next;
};

/** Companies of the project, and by name only the people of the caller's own company. */
export function InviteePicker({
  choices,
  companies,
  people,
  error,
  onChange,
}: {
  readonly choices: MeetingChoicesResponse;
  readonly companies: ReadonlySet<string>;
  readonly people: ReadonlySet<string>;
  readonly error: string | undefined;
  readonly onChange: (changes: {
    companies?: ReadonlySet<string>;
    people?: ReadonlySet<string>;
  }) => void;
}) {
  const { t } = useTranslation('meetings');
  const companyName = useCompanyName();
  const errorId = useId();
  const group = (legend: string, rows: React.ReactNode) => (
    <fieldset className="rounded-control border border-divider px-3 py-2">
      <legend className="px-1 text-sm font-medium">{legend}</legend>
      {rows}
    </fieldset>
  );
  return (
    <div className="flex flex-col gap-3" aria-describedby={error ? errorId : undefined}>
      <h3 className="font-semibold">{t('field.invite')}</h3>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
      {group(
        t('field.companies'),
        choices.companies.map((company) => (
          <Checkbox
            key={company.organisationId}
            isChecked={companies.has(company.organisationId)}
            label={
              <>
                <bdi>{companyName(company)}</bdi>
                {company.isOwn && (
                  <span className="text-sm text-text-muted"> ({t('field.ownCompany')})</span>
                )}
              </>
            }
            onChange={(isIn) => {
              onChange({ companies: toggled(companies, company.organisationId, isIn) });
            }}
          />
        )),
      )}
      {choices.people.length > 0 &&
        group(
          t('field.ownPeople'),
          choices.people.map((person) => (
            <Checkbox
              key={person.userId}
              isChecked={people.has(person.userId)}
              label={<bdi>{person.name}</bdi>}
              onChange={(isIn) => {
                onChange({ people: toggled(people, person.userId, isIn) });
              }}
            />
          )),
        )}
    </div>
  );
}
