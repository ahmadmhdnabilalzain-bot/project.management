import type { PersonRecordResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { PERSON_PATH } from './paths';
import { paperState, STATE_TONE } from './paper-state';
import { usePaperWords } from './words';

/** The people on a phone: one row each, the whole of it opening the person. */
export function PeopleList({
  label,
  people,
}: {
  readonly label: string;
  readonly people: readonly PersonRecordResponse[];
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();

  const nextPaper = ({ papers }: PersonRecordResponse) => {
    if (!papers?.next) {
      return (
        <span className="text-text-muted">
          {papers?.onFile ? t('count.onFile', { count: papers.onFile }) : t('count.none')}
        </span>
      );
    }
    const { documentTypeId, expiryDate } = papers.next;
    const state = paperState({ state: 'submitted', expiryDate });
    return (
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span>
          {words.typeName(documentTypeId)} · {words.day(expiryDate)}
        </span>
        <Badge tone={STATE_TONE[state]}>{t(`paper.states.${state}`)}</Badge>
      </span>
    );
  };

  return (
    <ul aria-label={label} className="border-b border-divider-strong">
      {people.map((person) => (
        <li key={person.id} className="border-t border-divider first:border-t-0">
          <Link
            to={PERSON_PATH}
            params={{ personId: person.id }}
            className="flex min-h-11 flex-col gap-1 py-3 text-sm hover:bg-surface"
          >
            {/* Wrapped, so that the name sits on the side its row reads from, whatever script it is in. */}
            <span className="text-base font-medium">
              <bdi>{person.fullName}</bdi>
            </span>
            <span className="text-text-muted">
              {person.staffRoleId === null ? t('people.noJob') : words.roleName(person.staffRoleId)}
            </span>
            {nextPaper(person)}
          </Link>
        </li>
      ))}
    </ul>
  );
}
