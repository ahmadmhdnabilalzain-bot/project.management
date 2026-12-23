/** Who is who on the project: each company's seats, each under the seat it reports to. */
import { Skeleton } from '../../../components/ui/skeleton';
import { sideOf } from '../party';
import type { PartyType } from '@pm/contracts';
import { ShowcaseHeader } from '../ui';
import { Section } from './parts';
import { usePeople } from './use-people';
import type { Seat } from './views';
import { useWords } from './words';

const SIDES = ['client', 'consultant', 'contractor', 'other'] as const;

function Branch({ seats, parent }: { readonly seats: readonly Seat[]; readonly parent: string }) {
  const { pick } = useWords();
  const own = new Set(seats.map((seat) => seat.id));
  const children = seats.filter((seat) =>
    parent === '' ? !own.has(seat.reportsTo) : seat.reportsTo === parent,
  );
  if (children.length === 0) return null;
  return (
    <ul
      className={
        parent === ''
          ? 'flex flex-col gap-2'
          : 'mt-2 flex flex-col gap-2 border-s border-divider-strong ps-4'
      }
    >
      {children.map((seat) => (
        <li key={seat.id}>
          <p className="font-medium">{pick(seat.name, seat.nameAr)}</p>
          <p className="text-sm text-text-muted">{pick(seat.title, seat.titleAr)}</p>
          <Branch seats={seats} parent={seat.id} />
        </li>
      ))}
    </ul>
  );
}

export function OrganisationPage() {
  const { t } = useWords();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const companies = people.facts.companies.filter((company) =>
    people.chart.some((seat) => seat.companyId === company.id),
  );
  return (
    <div className="flex flex-col gap-6">
      <ShowcaseHeader title={t('organisation.title')} description={t('organisation.about')} />
      {SIDES.map((side) => {
        const here = companies.filter((company) => sideOf(company.partyType as PartyType) === side);
        if (here.length === 0) return null;
        return (
          <Section key={side} title={t(`side.${side}`)}>
            <div className="grid items-start gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
              {here.map((company) => (
                <div
                  key={company.id}
                  className="flex flex-col gap-2 border-t border-divider-strong pt-2"
                >
                  <h3 className="font-semibold">{company.name}</h3>
                  <p className="text-sm text-text-muted">{t(`party.${company.partyType}`)}</p>
                  <Branch
                    seats={people.chart.filter((seat) => seat.companyId === company.id)}
                    parent=""
                  />
                </div>
              ))}
            </div>
          </Section>
        );
      })}
    </div>
  );
}
