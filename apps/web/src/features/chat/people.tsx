import type { ChatPerson } from '@pm/contracts';
import { useLanguage } from '../../i18n/use-language';

/** The company in the reader's language, where it has a name in it. */
export function useCompanyName(): (
  person: Pick<ChatPerson, 'organisationName' | 'organisationNameAr'>,
) => string {
  const language = useLanguage();
  return (person) =>
    (language === 'ar' ? person.organisationNameAr : null) ?? person.organisationName;
}

/** A person's name with their company, as every list of people shows them. */
export function PersonLines({
  person,
  mark,
}: {
  readonly person: ChatPerson;
  readonly mark?: string | undefined;
}) {
  const company = useCompanyName();
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-medium">
        <bdi>{person.name}</bdi>
        {mark !== undefined && <span className="ms-2 text-xs text-text-muted">{mark}</span>}
      </span>
      <span className="truncate text-sm text-text-muted">
        <bdi>{company(person)}</bdi>
      </span>
    </span>
  );
}

/** Whether a person or their company matches what was typed. */
export function matchesPerson(person: ChatPerson, typed: string): boolean {
  const wanted = typed.trim().toLocaleLowerCase();
  return [person.name, person.organisationName, person.organisationNameAr ?? ''].some((text) =>
    text.toLocaleLowerCase().includes(wanted),
  );
}
